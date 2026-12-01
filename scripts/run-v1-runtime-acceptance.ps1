param(
  [string]$ProjectName = "",
  [string]$ReuseImagesFromProject = "",
  [string]$InternalIp = "",
  [string]$E2eGrep = "",
  [switch]$EnableVCenterMock,
  [switch]$AllowInsecureTlsFallback
)

# Native tools such as Docker and npm legitimately write warnings to stderr.
# Treat their numeric exit codes as authoritative instead of promoting stderr warnings
# to terminating PowerShell errors.
$ErrorActionPreference = "Continue"
$repoRoot = Split-Path -Parent $PSScriptRoot
$runId = [guid]::NewGuid().ToString('N').Substring(0, 10)
if (-not $ProjectName) { $ProjectName = "sysops-v1-acceptance-$runId" }
if ($ProjectName -notmatch '^sysops-v1-acceptance-[a-f0-9]{10}$') {
  throw "ProjectName must be a unique sysops-v1-acceptance-<10 hex chars> name."
}
if ($ReuseImagesFromProject -and $ReuseImagesFromProject -notmatch '^sysops-v1-acceptance-[a-f0-9]{10}$') {
  throw "ReuseImagesFromProject must be a sysops-v1-acceptance-<10 hex chars> project name."
}
if ($ReuseImagesFromProject -and $ReuseImagesFromProject -eq $ProjectName) {
  throw "ProjectName and ReuseImagesFromProject must be different isolated projects."
}
$runDirectory = Join-Path $repoRoot ".scratch/$ProjectName"
$envFile = Join-Path $runDirectory "runtime.env"
$evidenceDir = Join-Path $runDirectory "evidence"
$playwrightLog = Join-Path $evidenceDir "playwright-full.log"
$backendIntegrationLog = Join-Path $evidenceDir "backend-postgres-integration.log"
$playwrightOutputDir = Join-Path $evidenceDir "playwright-results"
$runtimeLog = Join-Path $evidenceDir "runtime-summary.txt"
$restoreSummaryPath = Join-Path $evidenceDir "restore-drill.txt"
$outageSummaryPath = Join-Path $evidenceDir "database-outage-recovery.txt"
$performanceEvidencePath = Join-Path $evidenceDir "api-load-results.json"
$performanceLog = Join-Path $evidenceDir "api-load.log"
$imageSourceManifestPath = Join-Path $evidenceDir "image-source.json"
$networkDiagnosticsLog = Join-Path $evidenceDir "curl-diagnostics.txt"
$loginBody = Join-Path $runDirectory "login-body.json"
$loginHeaders = Join-Path $runDirectory "login-headers.txt"
$restoreComposePath = Join-Path $runDirectory "restore.compose.yml"
$restoreCookieJar = Join-Path $runDirectory "restore-login-cookie.jar"
$restoreInventoryBody = Join-Path $runDirectory "restore-inventory-response.json"
$internalCaPath = Join-Path $evidenceDir "caddy-local-root.crt"
$vcenterMockComposePath = Join-Path $runDirectory "vcenter-mock.compose.yml"
$composeFiles = @("-f", "docker-compose.yml")
if ($EnableVCenterMock) { $composeFiles += @("-f", $vcenterMockComposePath) }

if (-not $InternalIp) { $InternalIp = "127.0.0.1" }
$BaseUrl = "https://$InternalIp"

$nodeVersion = (& node --version).Trim()
if ($LASTEXITCODE -ne 0 -or $nodeVersion -ne "v24.22.3") {
  throw "The host Playwright runner must use Node.js 24.22.3 from .nvmrc. Found '$nodeVersion'."
}

function Assert-Condition {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) { throw $Message }
}

function New-RandomHex {
  param([int]$Bytes)
  $buffer = New-Object byte[] $Bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
  return -join ($buffer | ForEach-Object { $_.ToString('x2') })
}

function Invoke-Compose {
  & docker compose --project-name $ProjectName --env-file $envFile @composeFiles @args
  if ($LASTEXITCODE -ne 0) {
    $operation = if ($args.Count -gt 0) { [string]$args[0] } else { "command" }
    throw "docker compose $operation failed with exit code $LASTEXITCODE. Arguments are omitted to keep generated credentials out of diagnostics."
  }
}

function Invoke-Docker {
  & docker @args
  if ($LASTEXITCODE -ne 0) { throw "docker $($args -join ' ') failed with exit code $LASTEXITCODE" }
}

function Get-PersistenceDigest {
  $sql = @'
SELECT concat_ws('|',
  (SELECT count(*)::text FROM "User"),
  (SELECT count(*)::text FROM "Application"),
  (SELECT count(*)::text FROM "Asset"),
  (SELECT count(*)::text FROM "VmInventory"),
  (SELECT count(*)::text FROM "DatabaseInventory"),
  (SELECT count(*)::text FROM "KnowledgeDocument"),
  (SELECT count(*)::text FROM "Credential" WHERE "encryptedPassword" <> ''),
  (SELECT count(*)::text FROM "VmGuestAccount" WHERE "encryptedPassword" <> ''),
  (SELECT count(*)::text FROM "DatabaseAccount" WHERE "encryptedPassword" <> ''),
  (SELECT count(*)::text FROM "ApplicationComponentAsset"),
  (SELECT count(*)::text FROM "ApplicationComponentVm")
);
'@
  $digest = $sql | & docker compose --project-name $ProjectName --env-file $envFile exec -T postgres sh -lc 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'
  if ($LASTEXITCODE -ne 0) { throw "Unable to read persistence digest." }
  return ($digest | Select-Object -Last 1).Trim()
}

function Get-UploadFileCount {
  $count = & docker compose --project-name $ProjectName --env-file $envFile exec -T backend sh -lc "find /app/uploads -type f 2>/dev/null | wc -l"
  if ($LASTEXITCODE -ne 0) { throw "Unable to inspect backend uploads volume." }
  return [int](($count | Select-Object -Last 1).Trim())
}

function Get-CurlTlsArguments {
  $tlsArguments = @()
  if (Test-Path -LiteralPath $internalCaPath) {
    $tlsArguments = @("--cacert", $internalCaPath)
  }
  elseif ($AllowInsecureTlsFallback) {
    $tlsArguments = @("-k")
  }
  else {
    throw "The Caddy internal CA was not extracted; HTTPS certificate validation is blocked. Re-run with -AllowInsecureTlsFallback only for an explicit local TLS fallback."
  }

  $curlVersion = [string]((& curl.exe -V | Select-Object -First 1))
  if ($curlVersion -match "Schannel") {
    # Caddy's private internal CA has no CRL endpoint. Keep certificate-chain
    # verification enabled while treating unavailable revocation metadata as
    # best-effort on Windows Schannel.
    $tlsArguments += "--ssl-revoke-best-effort"
  }
  return $tlsArguments
}

function Assert-HttpsRuntime {
  $tlsArguments = Get-CurlTlsArguments
  $live = "000"
  $curlExitCode = 0
  for ($attempt = 1; $attempt -le 30; $attempt++) {
    $live = & curl.exe --noproxy "*" @tlsArguments -s --connect-timeout 2 -o NUL -w "%{http_code}" "$BaseUrl/api/health/live"
    $curlExitCode = $LASTEXITCODE
    if ($live -eq "200") { break }
    Start-Sleep -Seconds 1
  }
  if ($live -ne "200") {
    $diagnostics = & curl.exe --noproxy "*" @tlsArguments --show-error --verbose --connect-timeout 2 -o NUL -w "%{http_code}" "$BaseUrl/api/health/live" 2>&1
    $diagnostics | Set-Content -LiteralPath $networkDiagnosticsLog -Encoding UTF8
    throw "HTTPS liveness returned HTTP $live instead of 200 after bounded startup retries (curl exit $curlExitCode). Diagnostics: $networkDiagnosticsLog`n$($diagnostics -join "`n")"
  }

  $ready = & curl.exe --noproxy "*" @tlsArguments -s --connect-timeout 2 -o NUL -w "%{http_code}" "$BaseUrl/api/health/ready"
  $curlExitCode = $LASTEXITCODE
  if ($ready -ne "200") {
    $diagnostics = & curl.exe --noproxy "*" @tlsArguments --show-error --verbose --connect-timeout 2 -o NUL -w "%{http_code}" "$BaseUrl/api/health/ready" 2>&1
    $diagnostics | Set-Content -LiteralPath $networkDiagnosticsLog -Encoding UTF8
    throw "HTTPS readiness returned HTTP $ready instead of 200 (curl exit $curlExitCode). Diagnostics: $networkDiagnosticsLog`n$($diagnostics -join "`n")"
  }

  $redirectHeaders = & curl.exe --noproxy "*" -sS --connect-timeout 2 -o NUL -D - --max-redirs 0 "http://$InternalIp/"
  if ($LASTEXITCODE -ne 0) { throw "HTTP to HTTPS redirect probe failed. curl output: $($redirectHeaders -join "`n")" }
  $redirectText = $redirectHeaders -join "`n"
  Assert-Condition ($redirectText -match "HTTP/1\.[01] (301|308)") "HTTP endpoint did not return a permanent redirect."
  $escapedIp = [regex]::Escape($InternalIp)
  Assert-Condition ($redirectText -match "(?im)^Location:\s*https://$escapedIp/") "HTTP redirect did not target HTTPS on the internal IP."
}

function Assert-SecureLoginCookie {
  param([string]$CookieJarPath = "")

  $tlsArguments = Get-CurlTlsArguments
  $payload = @{ username = 'admin'; password = $script:adminPassword } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($loginBody, $payload, (New-Object System.Text.UTF8Encoding($false)))
  $cookieArguments = @()
  if ($CookieJarPath) { $cookieArguments = @("-c", $CookieJarPath) }
  try {
    $status = & curl.exe --noproxy "*" @tlsArguments @cookieArguments -s -o NUL -D $loginHeaders -w "%{http_code}" -H "Content-Type: application/json" --data-binary "@$loginBody" "$BaseUrl/api/auth/login"
    if ($LASTEXITCODE -ne 0) { throw "Admin login request failed (curl exit $LASTEXITCODE)." }
    Assert-Condition ($status -eq "200") "Admin login over HTTPS returned HTTP $status."
    $headers = Get-Content $loginHeaders -Raw
    Assert-Condition ($headers -match "(?im)^Set-Cookie:\s*access_token=") "Login did not set the authentication cookie."
    Assert-Condition ($headers -match "(?im)^Set-Cookie:.*\bSecure\b") "Authentication cookie is missing Secure."
    Assert-Condition ($headers -match "(?im)^Set-Cookie:.*\bHttpOnly\b") "Authentication cookie is missing HttpOnly."
    Assert-Condition ($headers -match "(?im)^Set-Cookie:.*SameSite=Lax") "Authentication cookie is missing SameSite=Lax."
  }
  finally {
    Remove-Item $loginBody, $loginHeaders -Force -ErrorAction SilentlyContinue
  }
}

function Assert-RestoredApplication {
  param(
    [Parameter(Mandatory = $true)][string]$AssetId,
    [Parameter(Mandatory = $true)][int]$ExpectedUploadCount
  )

  try {
    Assert-SecureLoginCookie -CookieJarPath $restoreCookieJar
    $tlsArguments = Get-CurlTlsArguments
    $status = & curl.exe --noproxy "*" @tlsArguments -sS -o $restoreInventoryBody -b $restoreCookieJar -w "%{http_code}" -G --data-urlencode "q=$AssetId" --data-urlencode "page=1" --data-urlencode "limit=25" "$BaseUrl/api/assets"
    if ($LASTEXITCODE -ne 0) { throw "Restored Asset API query failed (curl exit $LASTEXITCODE)." }
    Assert-Condition ($status -eq "200") "Restored Asset API query returned HTTP $status."

    $inventory = Get-Content -LiteralPath $restoreInventoryBody -Raw | ConvertFrom-Json
    $matchingAssets = @($inventory.data | Where-Object { [string]$_.assetId -eq $AssetId })
    Assert-Condition ($matchingAssets.Count -eq 1) "The restored application did not return the expected persisted Asset."

    Invoke-Compose exec -T backend sh -lc "test -f /app/uploads/acceptance/persistence-marker.txt"
    $visibleUploadCount = Get-UploadFileCount
    Assert-Condition ($visibleUploadCount -eq $ExpectedUploadCount) "The restored application sees $visibleUploadCount upload files; expected $ExpectedUploadCount."

    return [pscustomobject]@{ ApiRead = "PASS"; UploadFilesVisibleToBackend = $visibleUploadCount }
  }
  finally {
    Remove-Item $restoreCookieJar, $restoreInventoryBody -Force -ErrorAction SilentlyContinue
  }
}

function Get-HttpsStatus {
  param([string]$Url, [string[]]$TlsArguments)
  $status = & curl.exe --noproxy "*" @TlsArguments -s --connect-timeout 3 -o NUL -w "%{http_code}" $Url
  if ($LASTEXITCODE -ne 0) {
    throw "HTTPS request failed while checking $Url (curl exit $LASTEXITCODE)."
  }
  return ([string]$status).Trim()
}

function Assert-DatabaseOutageRecovery {
  $tlsArguments = Get-CurlTlsArguments
  $outageStartedAt = Get-Date
  $livenessDuringOutage = "000"
  $readinessDuringOutage = "000"

  Invoke-Compose stop postgres
  try {
    $livenessDuringOutage = Get-HttpsStatus "$BaseUrl/api/health/live" $tlsArguments
    Assert-Condition ($livenessDuringOutage -eq "200") "Liveness failed during a database outage (HTTP $livenessDuringOutage)."

    for ($attempt = 1; $attempt -le 20; $attempt++) {
      $readinessDuringOutage = Get-HttpsStatus "$BaseUrl/api/health/ready" $tlsArguments
      if ($readinessDuringOutage -eq "503") { break }
      Start-Sleep -Milliseconds 500
    }
    Assert-Condition ($readinessDuringOutage -eq "503") "Readiness did not report HTTP 503 while PostgreSQL was stopped (HTTP $readinessDuringOutage)."
  }
  finally {
    Invoke-Compose start postgres
  }

  $readinessAfterRecovery = "000"
  for ($attempt = 1; $attempt -le 60; $attempt++) {
    $readinessAfterRecovery = Get-HttpsStatus "$BaseUrl/api/health/ready" $tlsArguments
    if ($readinessAfterRecovery -eq "200") { break }
    Start-Sleep -Seconds 1
  }
  Assert-Condition ($readinessAfterRecovery -eq "200") "Readiness did not recover to HTTP 200 after PostgreSQL restarted (HTTP $readinessAfterRecovery)."

  $durationSeconds = [math]::Round(((Get-Date) - $outageStartedAt).TotalSeconds, 1)
  @"
Database outage and recovery: PASS
PostgreSQL stopped in the isolated acceptance project.
Liveness during outage: HTTP $livenessDuringOutage
Readiness during outage: HTTP $readinessDuringOutage
Readiness after PostgreSQL restart: HTTP $readinessAfterRecovery
RecoveryDurationSeconds: $durationSeconds
"@ | Set-Content -LiteralPath $outageSummaryPath -Encoding UTF8
}

$existingContainers = @(& docker ps --all --quiet --filter "label=com.docker.compose.project=$ProjectName")
if ($LASTEXITCODE -ne 0) { throw "Unable to inspect Docker containers before acceptance." }
$existingVolumes = @(& docker volume ls --quiet --filter "name=${ProjectName}_")
if ($LASTEXITCODE -ne 0) { throw "Unable to inspect Docker volumes before acceptance." }
Assert-Condition ($existingContainers.Count -eq 0 -and $existingVolumes.Count -eq 0) "Refusing to reuse an existing Compose project or volume named $ProjectName."
Assert-Condition (-not (Test-Path -LiteralPath $runDirectory)) "Refusing to overwrite existing acceptance evidence at $runDirectory."

$reuseImageManifest = @()
if ($ReuseImagesFromProject) {
  foreach ($service in @("backend", "frontend", "acceptance-tool")) {
    $sourceImage = "${ReuseImagesFromProject}-${service}:latest"
    $imageId = & docker image inspect $sourceImage --format "{{.Id}}"
    if ($LASTEXITCODE -ne 0 -or -not $imageId) {
      throw "Required prebuilt image is missing from project $ReuseImagesFromProject for service $service."
    }
    $reuseImageManifest += [pscustomobject]@{
      service = $service
      sourceImage = $sourceImage
      targetImage = "${ProjectName}-${service}:latest"
      imageId = ([string]$imageId).Trim()
    }
  }
}

New-Item -ItemType Directory -Force -Path $runDirectory, $evidenceDir | Out-Null
$script:adminPassword = New-RandomHex 24
$editorPassword = New-RandomHex 24
$viewerPassword = New-RandomHex 24

$postgresPassword = New-RandomHex 24
$jwtSecret = New-RandomHex 48
$credentialKey = New-RandomHex 32
$bootstrapSecret = New-RandomHex 32

$envText = @"
POSTGRES_USER=infrapilot_acceptance
POSTGRES_PASSWORD=$postgresPassword
POSTGRES_DB=infrapilot_v1_acceptance
JWT_SECRET=$jwtSecret
CREDENTIAL_ENCRYPTION_KEY=$credentialKey
BOOTSTRAP_SECRET=$bootstrapSecret
APP_HOST=$InternalIp
APP_BIND_ADDRESS=$InternalIp
FRONTEND_URL=$BaseUrl
NEXT_PUBLIC_API_URL=/api
DEFAULT_ADMIN_PASSWORD=$script:adminPassword
DEFAULT_EDITOR_PASSWORD=$editorPassword
DEFAULT_VIEWER_PASSWORD=$viewerPassword
VCENTER_ALLOWED_HOSTS=vcenter.development.local,failed-vcenter.e2e.invalid,vcenter.mock,vcenter-new.mock
"@
[System.IO.File]::WriteAllText($envFile, $envText, (New-Object System.Text.UTF8Encoding($false)))
if ($EnableVCenterMock) {
  $vcenterMockCompose = @"
services:
  backend:
    environment:
      NODE_ENV: development
      VCENTER_MOCK_ENABLED: "true"
"@
  [System.IO.File]::WriteAllText(
    $vcenterMockComposePath,
    $vcenterMockCompose,
    (New-Object System.Text.UTF8Encoding($false))
  )
}

$oldEnv = @{
  DEFAULT_ADMIN_PASSWORD = $env:DEFAULT_ADMIN_PASSWORD
  DEFAULT_EDITOR_PASSWORD = $env:DEFAULT_EDITOR_PASSWORD
  DEFAULT_VIEWER_PASSWORD = $env:DEFAULT_VIEWER_PASSWORD
  PLAYWRIGHT_BASE_URL = $env:PLAYWRIGHT_BASE_URL
  PLAYWRIGHT_IGNORE_HTTPS_ERRORS = $env:PLAYWRIGHT_IGNORE_HTTPS_ERRORS
  API_LOAD_BASE_URL = $env:API_LOAD_BASE_URL
  API_LOAD_RESULT_FILE = $env:API_LOAD_RESULT_FILE
  API_LOAD_JWT_SECRET = $env:API_LOAD_JWT_SECRET
  NODE_EXTRA_CA_CERTS = $env:NODE_EXTRA_CA_CERTS
}

$env:DEFAULT_ADMIN_PASSWORD = $script:adminPassword
$env:DEFAULT_EDITOR_PASSWORD = $editorPassword
$env:DEFAULT_VIEWER_PASSWORD = $viewerPassword
$env:PLAYWRIGHT_BASE_URL = $BaseUrl
$env:PLAYWRIGHT_IGNORE_HTTPS_ERRORS = 'true'

$startedAt = Get-Date
$success = $false
$failure = $null
Push-Location $repoRoot
try {
  foreach ($port in 80, 443) {
    $listeners = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
    Assert-Condition (-not $listeners) "TCP port $port is already in use; isolated HTTPS acceptance cannot start safely."
  }

  if ($ReuseImagesFromProject) {
    Write-Host "[1/9] Reusing validated production images from $ReuseImagesFromProject; skipping image build..." -ForegroundColor Cyan
    foreach ($image in $reuseImageManifest) {
      Invoke-Docker image tag $image.sourceImage $image.targetImage
    }
    $reuseImageManifest | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $imageSourceManifestPath -Encoding UTF8
  }
  else {
    Write-Host "[1/9] Building isolated production images and fixture runner..." -ForegroundColor Cyan
    Invoke-Compose build backend frontend acceptance-tool
  }

  Write-Host "[2/9] Starting isolated PostgreSQL..." -ForegroundColor Cyan
  Invoke-Compose up -d --wait postgres

  Write-Host "[3/9] Applying migrations, seed, linked dense fixtures, and PostgreSQL integration tests..." -ForegroundColor Cyan
  Invoke-Compose run --rm backend npx prisma migrate deploy
  Invoke-Compose run --rm --no-deps acceptance-tool node scripts/verify-schema-drift.cjs
  Invoke-Compose run --rm --no-deps acceptance-tool node --experimental-vm-modules ./node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand *>&1 | Out-File -LiteralPath $backendIntegrationLog -Encoding UTF8
  Invoke-Compose run --rm --no-deps acceptance-tool npx ts-node --project prisma/tsconfig.seed.json prisma/seed.ts
  $databaseUrl = "postgresql://infrapilot_acceptance:$postgresPassword@postgres:5432/infrapilot_v1_acceptance?schema=public"
  Invoke-Compose run --rm --no-deps acceptance-tool npx ts-node --project prisma/tsconfig.seed.json prisma/generate-dense-fixture.ts --database-url $databaseUrl
  Invoke-Compose run --rm --no-deps acceptance-tool npx ts-node --project prisma/tsconfig.seed.json prisma/verify-dense-fixture.ts --database-url $databaseUrl

  Write-Host "[4/9] Starting Backend, Frontend, and HTTPS gateway..." -ForegroundColor Cyan
  Invoke-Compose up -d --wait backend frontend gateway
  Invoke-Compose cp gateway:/data/caddy/pki/authorities/local/root.crt $internalCaPath
  Assert-Condition (Test-Path -LiteralPath $internalCaPath) "Caddy internal CA extraction failed; HTTPS certificate validation cannot proceed."
  Assert-HttpsRuntime
  Assert-SecureLoginCookie

  Write-Host "[5/9] Simulating a PostgreSQL outage and verifying readiness recovery..." -ForegroundColor Cyan
  Assert-DatabaseOutageRecovery

  Write-Host "[6/9] Measuring 8 authenticated users on dense data, including concurrent export..." -ForegroundColor Cyan
  $env:API_LOAD_BASE_URL = $BaseUrl
  $env:API_LOAD_RESULT_FILE = $performanceEvidencePath
  $env:API_LOAD_JWT_SECRET = $jwtSecret
  $env:NODE_EXTRA_CA_CERTS = $internalCaPath
  & node (Join-Path $repoRoot "scripts/api-load-acceptance.mjs") *> $performanceLog
  if ($LASTEXITCODE -ne 0) {
    Get-Content $performanceLog | Select-Object -Last 60
    throw "API load acceptance failed. Evidence: $performanceLog"
  }
  $performanceResult = Get-Content -LiteralPath $performanceEvidencePath -Raw | ConvertFrom-Json
  Assert-Condition ($performanceResult.distinctUsers -eq 8) "API load acceptance did not use eight distinct temporary users."
  Assert-Condition ($performanceResult.baseline.p95Ms -le 1000 -and $performanceResult.duringExport.p95Ms -le 1000) "API load p95 exceeded the 1,000 ms acceptance limit."
  $env:NODE_EXTRA_CA_CERTS = $oldEnv.NODE_EXTRA_CA_CERTS

  Write-Host "[7/9] Running production-compatible Playwright flows serially..." -ForegroundColor Cyan
  Push-Location (Join-Path $repoRoot 'frontend')
  try {
    $playwrightArguments = @(
      "--workers=1",
      "--retries=0",
      "--trace=retain-on-failure",
      "--output=$playwrightOutputDir"
    )
    if (-not $EnableVCenterMock) {
      $playwrightArguments += "--grep-invert=vCenter.*source.*lifecycle.*PostgreSQL"
    }
    if ($E2eGrep) { $playwrightArguments += "--grep=$E2eGrep" }
    & npm run test:e2e -- @playwrightArguments *> $playwrightLog
    $playwrightExit = $LASTEXITCODE
  }
  finally { Pop-Location }
  $playwrightOutput = Get-Content -LiteralPath $playwrightLog -Raw
  if ($playwrightOutput -notmatch 'Running \d+ tests using 1 worker') {
    throw "Playwright did not run serially. The acceptance runner requires the --workers=1 argument to reach Playwright. Raw log: $playwrightLog"
  }
  if (-not (Test-Path -LiteralPath $playwrightOutputDir)) {
    throw "Playwright did not use the run-specific output directory. The --output argument did not reach Playwright: $playwrightOutputDir"
  }
  $ranVCenterIntegration = $playwrightOutput -match '(?m)^\[\d+/\d+\].*e2e[\\/]vm-sources\.spec\.ts:\d+:.*vCenter source lifecycle against PostgreSQL'
  if (-not $EnableVCenterMock -and $ranVCenterIntegration) {
    throw "The vCenter integration test ran without the isolated vCenter mock. The --grep-invert filter did not reach Playwright. Raw log: $playwrightLog"
  }
  if ($EnableVCenterMock -and -not $ranVCenterIntegration) {
    throw "The isolated vCenter mock was enabled but its PostgreSQL-backed integration test did not run. Raw log: $playwrightLog"
  }
  if ($playwrightExit -ne 0) {
    Write-Host "Playwright failed. Tail of raw evidence:" -ForegroundColor Red
    Get-Content $playwrightLog -Tail 120
    throw "Full Playwright suite failed with exit code $playwrightExit. Raw log: $playwrightLog"
  }

  Write-Host "[8/9] Quiescing writes, restoring PostgreSQL and uploads, then starting the app against the restored data..." -ForegroundColor Cyan
  Invoke-Compose exec -T backend sh -lc "mkdir -p /app/uploads/acceptance && printf 'v1-persistence' > /app/uploads/acceptance/persistence-marker.txt"
  $digestBefore = Get-PersistenceDigest
  $uploadsBefore = Get-UploadFileCount
  Assert-Condition ($uploadsBefore -ge 1) "Expected at least one persisted upload file before recreation."

  $restoreDatabaseName = "infrapilot_v1_acceptance_restore"
  $restoreDatabaseUrl = "postgresql://infrapilot_acceptance:${postgresPassword}@postgres:5432/${restoreDatabaseName}?schema=public"
  $databaseBackupName = "acceptance-restore.dump"
  $databaseBackupPath = Join-Path $evidenceDir $databaseBackupName
  $sourceUploadsVolume = "${ProjectName}_backend_uploads"
  $backupUploadsVolume = "${ProjectName}_uploads_backup"
  $restoreUploadsVolume = "${ProjectName}_uploads_restored"

  # Stop all write-capable application services so PostgreSQL and uploads are
  # captured at one quiesced point. Keep the PostgreSQL service up for pg_dump.
  Invoke-Compose stop gateway frontend backend
  Invoke-Compose exec -T postgres pg_dump -Fc -U infrapilot_acceptance -d infrapilot_v1_acceptance -f "/tmp/$databaseBackupName"
  Invoke-Compose cp "postgres:/tmp/$databaseBackupName" $databaseBackupPath
  Assert-Condition (Test-Path -LiteralPath $databaseBackupPath) "PostgreSQL custom-format backup was not copied to the evidence directory."

  Invoke-Docker volume create $backupUploadsVolume | Out-Null
  Invoke-Docker volume create $restoreUploadsVolume | Out-Null
  Invoke-Docker run --rm --mount "type=volume,src=$sourceUploadsVolume,dst=/source,readonly" --mount "type=volume,src=$backupUploadsVolume,dst=/backup" alpine:3.22 sh -lc "tar -czf /backup/uploads.tar.gz -C /source ."
  $restoreStartedAt = Get-Date
  Invoke-Compose exec -T postgres createdb -U infrapilot_acceptance $restoreDatabaseName
  Invoke-Compose exec -T postgres pg_restore --exit-on-error --no-owner --role=infrapilot_acceptance -U infrapilot_acceptance -d $restoreDatabaseName "/tmp/$databaseBackupName"
  Invoke-Docker run --rm --mount "type=volume,src=$backupUploadsVolume,dst=/backup,readonly" --mount "type=volume,src=$restoreUploadsVolume,dst=/restore" alpine:3.22 sh -lc "tar -xzf /backup/uploads.tar.gz -C /restore"
  $sourceUploadManifest = (Invoke-Docker run --rm --mount "type=volume,src=$sourceUploadsVolume,dst=/source,readonly" alpine:3.22 sh -lc "cd /source && find . -type f -print | sort | xargs sha256sum") -join "`n"
  $restoredUploadManifest = (Invoke-Docker run --rm --mount "type=volume,src=$restoreUploadsVolume,dst=/restore,readonly" alpine:3.22 sh -lc "cd /restore && find . -type f -print | sort | xargs sha256sum") -join "`n"
  Assert-Condition ($sourceUploadManifest -and $sourceUploadManifest -eq $restoredUploadManifest) "Restored uploads did not preserve every file path and checksum."
  $sha256 = [System.Security.Cryptography.SHA256]::Create()
  try {
    $manifestHashBytes = $sha256.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($restoredUploadManifest))
    $restoredUploadHash = [BitConverter]::ToString($manifestHashBytes).Replace("-", "").ToLowerInvariant()
  }
  finally { $sha256.Dispose() }
  $restoredUploadCount = @($restoredUploadManifest -split "`n" | Where-Object { $_.Trim() }).Count

  $restoredMigrationStatus = Invoke-Compose run --rm --no-deps -e "DATABASE_URL=$restoreDatabaseUrl" acceptance-tool npx prisma migrate status
  $restoredSchemaCheck = Invoke-Compose run --rm --no-deps -e "DATABASE_URL=$restoreDatabaseUrl" acceptance-tool node scripts/verify-schema-drift.cjs
  $restoredFixture = Invoke-Compose run --rm --no-deps -e "DATABASE_URL=$restoreDatabaseUrl" acceptance-tool npx ts-node --project prisma/tsconfig.seed.json prisma/verify-dense-fixture.ts --database-url $restoreDatabaseUrl
  $restoredCredentialCheck = Invoke-Compose run --rm --no-deps -e "DATABASE_URL=$restoreDatabaseUrl" acceptance-tool node scripts/verify-credential-decryption.cjs
  $restoredMigrationText = $restoredMigrationStatus -join "`n"
  $restoredSchemaText = $restoredSchemaCheck -join "`n"
  $restoredFixtureText = $restoredFixture -join "`n"
  $restoredCredentialText = $restoredCredentialCheck -join "`n"
  $restoreAssetIdQuery = 'SELECT "assetId" FROM "Asset" WHERE "assetId" IS NOT NULL ORDER BY "assetId" LIMIT 1'
  $restoreAssetIdOutput = $restoreAssetIdQuery | & docker compose --project-name $ProjectName --env-file $envFile @composeFiles exec -T postgres psql -U infrapilot_acceptance -d $restoreDatabaseName -At
  if ($LASTEXITCODE -ne 0) { throw "Unable to query a restored Asset ID from the isolated restore database." }
  $restoreAssetId = [string](($restoreAssetIdOutput | Select-Object -Last 1).Trim())
  Assert-Condition (-not [string]::IsNullOrWhiteSpace($restoreAssetId)) "The restored database did not contain a queryable Asset."

  $restoreComposeContent = @'
services:
  uploads-permissions:
    volumes:
      - restored_uploads:/uploads
  backend:
    environment:
      DATABASE_URL: "postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/infrapilot_v1_acceptance_restore?schema=public"
    volumes:
      - restored_uploads:/app/uploads
volumes:
  restored_uploads:
    name: __RESTORE_UPLOADS_VOLUME__
    external: true
'@.Replace('__RESTORE_UPLOADS_VOLUME__', $restoreUploadsVolume)
  Set-Content -LiteralPath $restoreComposePath -Value $restoreComposeContent -Encoding ascii
  $originalComposeFiles = @($composeFiles)
  $composeFiles = @($originalComposeFiles) + @("-f", $restoreComposePath)
  Invoke-Compose up -d --force-recreate --wait backend frontend gateway
  Assert-HttpsRuntime
  $restoredApplication = Assert-RestoredApplication -AssetId $restoreAssetId -ExpectedUploadCount $restoredUploadCount
  $restoreDuration = [math]::Round(((Get-Date) - $restoreStartedAt).TotalSeconds, 1)

  Invoke-Compose stop gateway frontend backend
  $composeFiles = $originalComposeFiles
  Invoke-Compose up -d --force-recreate --wait postgres backend frontend gateway
  Assert-HttpsRuntime
  Assert-SecureLoginCookie

  $digestAfter = Get-PersistenceDigest
  $uploadsAfter = Get-UploadFileCount
  Assert-Condition ($digestAfter -eq $digestBefore) "Database persistence digest changed across container recreation. Before=$digestBefore After=$digestAfter"
  Assert-Condition ($uploadsAfter -eq $uploadsBefore) "Upload file count changed across container recreation. Before=$uploadsBefore After=$uploadsAfter"
  Invoke-Compose exec -T backend sh -lc "test -f /app/uploads/acceptance/persistence-marker.txt"

  @"
Local synthetic restore drill: PASS
PostgreSQL: custom-format backup restored into a separate database in the isolated PostgreSQL 15 container
Migration status: PASS
$restoredMigrationText
Schema drift verifier: PASS
$restoredSchemaText
Dense fixture verifier: PASS
$restoredFixtureText
Credential key verification: PASS
$restoredCredentialText
Uploads: $restoredUploadCount files restored; manifest SHA-256 $restoredUploadHash
Restored application: HTTPS readiness, Admin login, and Asset API lookup against the restored database passed
Restored backend upload visibility: $($restoredApplication.UploadFilesVisibleToBackend) files; persistence marker accessible
RestoreToApplicationReadySeconds: $restoreDuration
Database archive: $databaseBackupPath
Caddy state: the same-host Caddy volume remained in place; caddy_data was not separately backed up or restored
Scope: local same-host drill only; does not establish off-host RPO/RTO or recovery time for another deployment host
"@ | Set-Content -LiteralPath $restoreSummaryPath -Encoding UTF8

  Write-Host "[9/9] Runtime acceptance complete." -ForegroundColor Green
  $duration = [math]::Round(((Get-Date) - $startedAt).TotalSeconds, 1)
  @"
V1 runtime acceptance: PASS
Base URL: $BaseUrl
Image source: $(if ($ReuseImagesFromProject) { "prebuilt images reused from $ReuseImagesFromProject; see $imageSourceManifestPath" } else { "built by this acceptance run" })
Playwright runtime profile: $(if ($EnableVCenterMock) { 'isolated vCenter mock with real PostgreSQL' } else { 'production-compatible with vCenter mock disabled' })
Playwright grep: $(if ($E2eGrep) { $E2eGrep } else { 'full suite' })
Database persistence digest: $digestAfter
Persisted upload files: $uploadsAfter
HTTPS liveness/readiness: PASS
Database outage readiness recovery: PASS (see $outageSummaryPath)
API workload: 8 distinct users × 5 requests; baseline p95 $($performanceResult.baseline.p95Ms) ms; during export p95 $($performanceResult.duringExport.p95Ms) ms; export $($performanceResult.export.bytes) bytes in $($performanceResult.export.durationMs) ms
API load evidence: $performanceEvidencePath
HTTP -> HTTPS redirect: PASS
Secure/HttpOnly/SameSite auth cookie: PASS
TLS certificate verification: $(if ($AllowInsecureTlsFallback) { 'NOT VERIFIED (explicit insecure fallback)' } else { 'PASS (Caddy internal CA)' })
Local PostgreSQL/credential/upload restore drill: PASS ($restoreDuration seconds to restored application readiness; off-host RPO/RTO remain unverified)
Container recreation persistence: PASS
DurationSeconds: $duration
RawPlaywrightLog: $playwrightLog
RestoreDrillEvidence: $restoreSummaryPath
"@ | Set-Content $runtimeLog -Encoding UTF8
  $success = $true
}
catch {
  $failure = $_
  Write-Error $_
  Write-Host "Acceptance stack diagnostics:" -ForegroundColor Yellow
  & docker compose --project-name $ProjectName --env-file $envFile ps
  & docker compose --project-name $ProjectName --env-file $envFile logs --tail=80 gateway backend frontend
}
finally {
  Write-Host "Cleaning isolated acceptance stack..." -ForegroundColor DarkGray
  # Remove only this run's containers and network. Compose volumes are retained
  # for evidence and are never removed automatically.
  & docker compose --project-name $ProjectName --env-file $envFile down --remove-orphans 2>$null | Out-Null
  Remove-Item $envFile, $loginBody, $loginHeaders -Force -ErrorAction SilentlyContinue
  Remove-Item $restoreComposePath, $restoreCookieJar, $restoreInventoryBody -Force -ErrorAction SilentlyContinue
  Remove-Item $internalCaPath -Force -ErrorAction SilentlyContinue
  $env:DEFAULT_ADMIN_PASSWORD = $oldEnv.DEFAULT_ADMIN_PASSWORD
  $env:DEFAULT_EDITOR_PASSWORD = $oldEnv.DEFAULT_EDITOR_PASSWORD
  $env:DEFAULT_VIEWER_PASSWORD = $oldEnv.DEFAULT_VIEWER_PASSWORD
  $env:PLAYWRIGHT_BASE_URL = $oldEnv.PLAYWRIGHT_BASE_URL
  $env:PLAYWRIGHT_IGNORE_HTTPS_ERRORS = $oldEnv.PLAYWRIGHT_IGNORE_HTTPS_ERRORS
  $env:API_LOAD_BASE_URL = $oldEnv.API_LOAD_BASE_URL
  $env:API_LOAD_RESULT_FILE = $oldEnv.API_LOAD_RESULT_FILE
  $env:API_LOAD_JWT_SECRET = $oldEnv.API_LOAD_JWT_SECRET
  $env:NODE_EXTRA_CA_CERTS = $oldEnv.NODE_EXTRA_CA_CERTS
  Pop-Location
}

if ($success) {
  Get-Content $runtimeLog
  exit 0
}

if ($failure) {
  exit 1
}

exit 1
