param(
  [string]$ProjectName = ""
)

if ($PSVersionTable.PSVersion.Major -lt 7) {
  throw "Blank-install acceptance requires PowerShell 7 or later. Start it with 'pwsh' and rerun this script."
}

# Docker and npm may write ordinary progress or expected probe failures to stderr.
# Treat explicit native exit-code checks as authoritative while keeping PowerShell
# cmdlet/assertion exceptions terminating.
$ErrorActionPreference = "Continue"
$repoRoot = Split-Path -Parent $PSScriptRoot
$expectedMigrationCount = @(Get-ChildItem -LiteralPath (Join-Path $repoRoot "backend/prisma/migrations") -Directory).Count
$nodeVersion = (& node --version).Trim()
if ($LASTEXITCODE -ne 0 -or $nodeVersion -ne "v24.22.3") {
  throw "Blank-install acceptance requires Node.js 24.22.3 from .nvmrc. Found '$nodeVersion'."
}

if (-not $ProjectName) {
  $ProjectName = "sysops-v1-blank-acceptance-$([guid]::NewGuid().ToString('N').Substring(0, 10))"
}
if ($ProjectName -notmatch '^sysops-v1-blank-acceptance-[a-f0-9]{10}$') {
  throw "ProjectName must be a unique sysops-v1-blank-acceptance-<10 hex chars> name."
}

$runDirectory = Join-Path $repoRoot ".scratch/$ProjectName"
if (Test-Path -LiteralPath $runDirectory) {
  throw "Acceptance evidence directory already exists; choose a new ProjectName."
}
$null = & docker info 2>$null
if ($LASTEXITCODE -ne 0) { throw "Docker must be running before blank-install acceptance can start." }
$existingVolumes = @(& docker volume ls --format '{{.Name}}')
if ($LASTEXITCODE -ne 0) { throw "Unable to inspect Docker volumes before blank-install acceptance." }
if ($existingVolumes -contains "${ProjectName}_postgres_data") { throw "The isolated PostgreSQL volume already exists; refusing to reuse non-blank data." }
New-Item -ItemType Directory -Path $runDirectory | Out-Null
$envFile = Join-Path $runDirectory "runtime.env"
$summaryPath = Join-Path $runDirectory "blank-install-summary.txt"
$postgresUser = "sysops_blank_acceptance"
$postgresDatabase = "sysops_blank_acceptance"

function New-RandomHex {
  param([int]$ByteCount)
  $bytes = New-Object byte[] $ByteCount
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($bytes) }
  finally { $generator.Dispose() }
  return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

$postgresPassword = New-RandomHex 32
$jwtSecret = New-RandomHex 32
$credentialKey = New-RandomHex 32
$bootstrapSecret = New-RandomHex 32
$firstAdminPassword = "Aa1!$(New-RandomHex 16)"

$environment = @(
  "POSTGRES_USER=$postgresUser",
  "POSTGRES_PASSWORD=$postgresPassword",
  "POSTGRES_DB=$postgresDatabase",
  "JWT_SECRET=$jwtSecret",
  "CREDENTIAL_ENCRYPTION_KEY=$credentialKey",
  "BOOTSTRAP_SECRET=$bootstrapSecret",
  "APP_HOST=127.0.0.1",
  "APP_BIND_ADDRESS=127.0.0.1",
  "FRONTEND_URL=https://127.0.0.1",
  "NEXT_PUBLIC_API_URL=/api",
  "VCENTER_ALLOWED_HOSTS=vcenter.example.internal"
)
Set-Content -LiteralPath $envFile -Value $environment -Encoding ascii

function Invoke-Compose {
  & docker compose --project-name $ProjectName --env-file $envFile @args
  if ($LASTEXITCODE -ne 0) {
    $operation = if ($args.Count -gt 0) { [string]$args[0] } else { "command" }
    throw "docker compose $operation failed with exit code $LASTEXITCODE. Arguments are omitted to keep generated credentials out of diagnostics."
  }
}

function Assert-Condition {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) { throw $Message }
}

$success = $false
try {
  $startedAt = Get-Date
  Write-Host "Building the production profile against a fresh, isolated PostgreSQL volume..." -ForegroundColor Cyan
  Invoke-Compose up -d --build --wait postgres uploads-permissions backend frontend gateway

  $readiness = Invoke-WebRequest -Uri "https://127.0.0.1/api/health/ready" -SkipCertificateCheck -SkipHttpErrorCheck -TimeoutSec 20
  Assert-Condition ($readiness.StatusCode -eq 200) "Readiness did not return HTTP 200."
  $liveRedirectStatus = (& curl.exe --noproxy "*" -sS -o NUL -w "%{http_code}" "http://127.0.0.1/api/health/live").Trim()
  Assert-Condition ($LASTEXITCODE -eq 0 -and $liveRedirectStatus -eq "308") "HTTP liveness returned '$liveRedirectStatus' instead of redirecting to HTTPS with HTTP 308."

  $initialUserCount = Invoke-Compose exec -T postgres psql -U $postgresUser -d $postgresDatabase -Atc 'SELECT count(*) FROM "User"'
  Assert-Condition (($initialUserCount | Select-Object -Last 1).Trim() -eq "0") "The production database was not empty before bootstrap."

  $migrationCount = Invoke-Compose exec -T postgres psql -U $postgresUser -d $postgresDatabase -Atc 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'
  $migrationCountText = ($migrationCount | Select-Object -Last 1).Trim()
  Assert-Condition ($migrationCountText -eq "$expectedMigrationCount") "Expected $expectedMigrationCount completed Prisma migrations; found '$migrationCountText'."

  Write-Host "Checking Prisma schema drift on the blank production database..." -ForegroundColor Cyan
  Invoke-Compose --profile acceptance run --rm --build acceptance-tool node scripts/verify-schema-drift.cjs | Out-Host

  $bootstrapBody = @{
    username = "acceptance_admin"
    displayName = "Acceptance Administrator"
    password = $firstAdminPassword
  } | ConvertTo-Json -Compress
  $bootstrapHeaders = @{ "x-bootstrap-key" = $bootstrapSecret }
  $firstBootstrap = Invoke-WebRequest -Uri "https://127.0.0.1/api/auth/bootstrap" -Method Post -Headers $bootstrapHeaders -ContentType "application/json" -Body $bootstrapBody -SkipCertificateCheck -SkipHttpErrorCheck -TimeoutSec 20
  Assert-Condition ($firstBootstrap.StatusCode -eq 201) "The first Administrator bootstrap returned HTTP $($firstBootstrap.StatusCode), expected 201."
  $cookieHeader = @($firstBootstrap.Headers["Set-Cookie"]) -join ";"
  $secureCookiePassed = $cookieHeader -match "(?i)HttpOnly" -and $cookieHeader -match "(?i)Secure" -and $cookieHeader -match "(?i)SameSite=Lax"
  Assert-Condition $secureCookiePassed "Bootstrap authentication cookie is missing HttpOnly, Secure, or SameSite=Lax."

  $secondBootstrap = Invoke-WebRequest -Uri "https://127.0.0.1/api/auth/bootstrap" -Method Post -Headers $bootstrapHeaders -ContentType "application/json" -Body $bootstrapBody -SkipCertificateCheck -SkipHttpErrorCheck -TimeoutSec 20
  Assert-Condition ($secondBootstrap.StatusCode -eq 409) "The second Administrator bootstrap returned HTTP $($secondBootstrap.StatusCode), expected 409."

  $loginBody = @{ username = "acceptance_admin"; password = $firstAdminPassword } | ConvertTo-Json -Compress
  $login = Invoke-WebRequest -Uri "https://127.0.0.1/api/auth/login" -Method Post -ContentType "application/json" -Body $loginBody -SkipCertificateCheck -SkipHttpErrorCheck -TimeoutSec 20
  Assert-Condition ($login.StatusCode -eq 200) "The bootstrapped Administrator could not sign in."
  $loginPayload = $login.Content | ConvertFrom-Json
  Assert-Condition ([bool]$loginPayload.user.mustChangePassword) "The initial Administrator was not required to change the bootstrap password."

  $userSummary = Invoke-Compose exec -T postgres psql -U $postgresUser -d $postgresDatabase -Atc 'SELECT count(*)::text || ''|'' || count(*) FILTER (WHERE role::text = ''ADMIN'')::text || ''|'' || count(*) FILTER (WHERE "mustChangePassword")::text FROM "User"'
  $userSummaryText = ($userSummary | Select-Object -Last 1).Trim()
  Assert-Condition ($userSummaryText -eq "1|1|1") "Expected only one Admin and a required password change; found '$userSummaryText'."

  $duration = [math]::Round(((Get-Date) - $startedAt).TotalSeconds, 1)
  @"
Blank production-profile installation: PASS
PostgreSQL: 15, isolated new volume, empty before bootstrap
Completed migrations: $migrationCountText/$expectedMigrationCount
Prisma schema drift: PASS
Readiness HTTPS: $($readiness.StatusCode)
HTTP liveness redirect: $liveRedirectStatus
First Administrator bootstrap: $($firstBootstrap.StatusCode)
Second bootstrap rejection: $($secondBootstrap.StatusCode)
Initial Admin login: $($login.StatusCode); mustChangePassword=$([bool]$loginPayload.user.mustChangePassword)
Cookie flags: HttpOnly, Secure, SameSite=Lax
User summary (total|Admins|must-change): $userSummaryText
DurationSeconds: $duration
Scope: local synthetic production-profile acceptance only; team deployment host, client CA trust, and off-host recovery remain unverified
"@ | Set-Content -LiteralPath $summaryPath -Encoding UTF8
  $success = $true
  Get-Content -LiteralPath $summaryPath
}
finally {
  Invoke-Compose down --remove-orphans
  if (Test-Path -LiteralPath $envFile) {
    Remove-Item -LiteralPath $envFile -Force
  }
  if (-not $success) {
    Write-Host "Blank-install evidence directory retained for diagnostics: $runDirectory" -ForegroundColor Yellow
  }
}
