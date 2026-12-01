param(
  [ValidateSet('Start', 'StartInfrastructure', 'Snapshot', 'ClearRequestLog', 'Status', 'Stop', 'Reset')]
  [string]$Action = 'Start',
  [ValidateSet('baseline', 'delta', 'unavailable')]
  [string]$Snapshot = 'baseline',
  [string]$AppPort,
  [switch]$ConfirmUatReset
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'vcenter-uat/common.ps1')

$repoRoot = Split-Path -Parent $PSScriptRoot
$projectName = Get-VcenterUatProjectName
Assert-VcenterUatProjectName $projectName
$uatDirectory = Join-Path $repoRoot '.scratch/sysops-vcenter-uat'
$envFile = Join-Path $uatDirectory 'runtime.env'
$certDirectory = Join-Path $uatDirectory 'certs'
$mockEvidenceDirectory = Join-Path $uatDirectory 'evidence'
$mockRequestEvidence = Join-Path $mockEvidenceDirectory 'mock-vcenter-requests.jsonl'
$baseComposePath = Join-Path $repoRoot 'docker-compose.yml'
$uatComposePath = Join-Path $repoRoot 'docker-compose.vcenter-uat.yml'
$fixturePath = Join-Path $repoRoot 'backend/prisma/vcenter-manual-pull-uat.mjs'

function New-UatHexSecret {
  param([Parameter(Mandatory)][int]$Bytes)

  $buffer = New-Object byte[] $Bytes
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($buffer) } finally { $generator.Dispose() }
  return -join ($buffer | ForEach-Object { $_.ToString('x2') })
}

function New-UatRuntimeEnvironment {
  param([Parameter(Mandatory)][int]$Port)

  New-Item -ItemType Directory -Force -Path $uatDirectory, $certDirectory, $mockEvidenceDirectory | Out-Null
  $values = [ordered]@{
    UAT_ENV_FILE_VERSION = '1'
    UAT_APP_PORT = [string]$Port
    POSTGRES_USER = 'sysops_uat'
    POSTGRES_PASSWORD = New-UatHexSecret 24
    POSTGRES_DB = 'sysops_vcenter_uat'
    JWT_SECRET = New-UatHexSecret 48
    CREDENTIAL_ENCRYPTION_KEY = New-UatHexSecret 32
    BOOTSTRAP_SECRET = New-UatHexSecret 32
    APP_HOST = 'localhost'
    APP_BIND_ADDRESS = '127.0.0.1'
    FRONTEND_URL = "https://localhost:$Port"
    COOKIE_SECURE = 'true'
    NEXT_PUBLIC_API_URL = '/api'
    VCENTER_ALLOWED_HOSTS = 'vcenter-uat.test'
    VCENTER_MOCK_ENABLED = 'false'
    VCENTER_UAT_USERNAME = 'svc-uat-vcenter'
    VCENTER_UAT_PASSWORD = New-UatHexSecret 24
    DEFAULT_ADMIN_PASSWORD = New-VcenterUatPassword
    DEFAULT_EDITOR_PASSWORD = New-VcenterUatPassword
    DEFAULT_VIEWER_PASSWORD = New-VcenterUatPassword
  }
  $content = ($values.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join "`n"
  [System.IO.File]::WriteAllText($envFile, "$content`n", [System.Text.UTF8Encoding]::new($false))
  return $values
}

function Read-UatRuntimeEnvironment {
  if (-not (Test-Path -LiteralPath $envFile)) { return $null }
  $raw = Get-Content -LiteralPath $envFile -Raw
  $values = ConvertFrom-StringData $raw
  if ($values.UAT_ENV_FILE_VERSION -cne '1') {
    throw "Refusing to use an unrecognized UAT runtime env file at $envFile."
  }
  Assert-VcenterUatEnvironment $values
  foreach ($key in @('POSTGRES_PASSWORD', 'JWT_SECRET', 'CREDENTIAL_ENCRYPTION_KEY', 'BOOTSTRAP_SECRET', 'VCENTER_UAT_PASSWORD', 'DEFAULT_ADMIN_PASSWORD', 'DEFAULT_EDITOR_PASSWORD', 'DEFAULT_VIEWER_PASSWORD')) {
    if ([string]::IsNullOrWhiteSpace($values[$key])) {
      throw "Refusing to use UAT environment with an empty $key value."
    }
  }
  return $values
}

function Get-UatComposeArguments {
  return @(
    '--project-name', $projectName,
    '--env-file', $envFile,
    '-f', $baseComposePath,
    '-f', $uatComposePath
  )
}

function Invoke-UatCompose {
  param([Parameter(Mandatory)][string[]]$ComposeArguments)

  $composeBaseArgs = Get-UatComposeArguments
  & docker compose @composeBaseArgs @ComposeArguments
  if ($LASTEXITCODE -ne 0) {
    $operation = if ($ComposeArguments.Count -gt 0) { $ComposeArguments[0] } else { 'command' }
    throw "Docker Compose $operation failed for the fixed UAT project. Arguments and environment values are omitted."
  }
}

function Get-UatResourceInventory {
  $containerIds = @(& docker ps --all --quiet --filter "label=com.docker.compose.project=$projectName")
  if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect Docker containers for the fixed UAT project.' }
  $containers = @()
  foreach ($containerId in $containerIds) {
    if (-not $containerId) { continue }
    $labels = (& docker inspect --format '{{json .Config.Labels}}' $containerId) | ConvertFrom-Json
    $name = [string](& docker inspect --format '{{.Name}}' $containerId)
    $containers += [pscustomobject]@{
      Name = $name.TrimStart('/')
      ProjectName = [string]$labels.PSObject.Properties['com.docker.compose.project'].Value
      Service = [string]$labels.PSObject.Properties['com.docker.compose.service'].Value
      Running = [string](& docker inspect --format '{{.State.Running}}' $containerId) -eq 'true'
    }
  }

  $volumeNames = @(& docker volume ls --quiet --filter "label=com.docker.compose.project=$projectName")
  if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect Docker volumes for the fixed UAT project.' }
  $volumes = @()
  foreach ($volumeName in $volumeNames) {
    if (-not $volumeName) { continue }
    $labels = (& docker volume inspect --format '{{json .Labels}}' $volumeName) | ConvertFrom-Json
    $volumes += [pscustomobject]@{
      Name = [string]$volumeName
      ProjectName = [string]$labels.PSObject.Properties['com.docker.compose.project'].Value
    }
  }

  $networkNames = @(& docker network ls --quiet --filter "label=com.docker.compose.project=$projectName")
  if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect Docker networks for the fixed UAT project.' }
  $networks = @()
  foreach ($networkId in $networkNames) {
    if (-not $networkId) { continue }
    $labels = (& docker network inspect --format '{{json .Labels}}' $networkId) | ConvertFrom-Json
    $name = [string](& docker network inspect --format '{{.Name}}' $networkId)
    $networks += [pscustomobject]@{
      Name = [string]$name
      ProjectName = [string]$labels.PSObject.Properties['com.docker.compose.project'].Value
    }
  }

  return [pscustomobject]@{ Containers = $containers; Volumes = $volumes; Networks = $networks }
}

function Assert-UatResources {
  $resources = Get-UatResourceInventory
  Assert-VcenterUatResourceScope -ProjectName $projectName `
    -Containers $resources.Containers -Volumes $resources.Volumes -Networks $resources.Networks
  return $resources
}

function Save-UatMockEvidence {
  $resources = Assert-UatResources
  $mockRunning = @($resources.Containers | Where-Object { $_.Service -eq 'vcenter-uat-mock' -and $_.Running }).Count -gt 0
  if (-not $mockRunning) { return }
  $logLines = @(& docker compose @(Get-UatComposeArguments) exec -T vcenter-uat-mock node /app/server.mjs export-request-log)
  if ($LASTEXITCODE -ne 0) { throw 'Unable to export the redacted UAT vCenter request log.' }
  [System.IO.File]::WriteAllText($mockRequestEvidence, (($logLines -join "`n") + "`n"), [System.Text.UTF8Encoding]::new($false))
}

function Assert-UatMockRunning {
  $resources = Assert-UatResources
  if (@($resources.Containers | Where-Object { $_.Service -eq 'vcenter-uat-mock' -and $_.Running }).Count -eq 0) {
    throw 'The UAT mock vCenter is not running. Start the isolated UAT stack before changing snapshots or clearing the request log.'
  }
}

function Write-UatMockStatus {
  $status = @(& docker compose @(Get-UatComposeArguments) exec -T vcenter-uat-mock node /app/server.mjs status)
  if ($LASTEXITCODE -ne 0) { throw 'Unable to read UAT vCenter mock status.' }
  $status -join "`n"
}

function Assert-UatPortIsAvailable {
  param([Parameter(Mandatory)][int]$Port)

  if (-not (Test-VcenterUatPortAvailable $Port)) {
    throw "UAT application port $Port is already in use. The stack was not started."
  }
}

function Start-UatInfrastructure {
  param([Parameter(Mandatory)][hashtable]$Environment)

  $resources = Assert-UatResources
  if ($resources.Containers.Count -eq 0 -and $resources.Volumes.Count -eq 0 -and $AppPort) {
    $port = ConvertTo-VcenterUatAppPort $AppPort
    Assert-UatPortIsAvailable $port
  }
  Invoke-UatCompose @('config', '--quiet')
  Invoke-UatCompose @('up', '-d', '--wait', 'postgres', 'vcenter-uat-mock')
  Write-Host 'PostgreSQL and HTTPS mock vCenter are ready in the isolated UAT infrastructure.' -ForegroundColor Green
  Write-Host 'The web application, users, and fixture were not started or created.' -ForegroundColor Yellow
  Write-UatMockStatus
}

function Start-FullUat {
  param([Parameter(Mandatory)][hashtable]$Environment)

  if (-not (Test-Path -LiteralPath $fixturePath)) {
    throw "The API-driven UAT fixture runner is missing at $fixturePath. Run -Action StartInfrastructure to start only PostgreSQL and the HTTPS mock."
  }
  $port = ConvertTo-VcenterUatAppPort ([string]$Environment.UAT_APP_PORT)
  $resources = Assert-UatResources
  $gatewayRunning = @($resources.Containers | Where-Object { $_.Service -eq 'gateway' -and $_.Running }).Count -gt 0
  if (-not $gatewayRunning) { Assert-UatPortIsAvailable $port }

  Invoke-UatCompose @('config', '--quiet')
  Invoke-UatCompose @('build', 'backend', 'frontend', 'acceptance-tool', 'vcenter-uat-mock', 'vcenter-uat-cert-init')
  Invoke-UatCompose @('up', '-d', '--wait', 'postgres', 'vcenter-uat-mock')
  Invoke-UatCompose @('run', '--rm', 'backend', 'npx', 'prisma', 'migrate', 'deploy')
  Invoke-UatCompose @('up', '-d', '--wait', 'backend', 'frontend', 'gateway')
  Invoke-UatCompose @('run', '--rm', '--no-deps', 'acceptance-tool', 'node', 'prisma/vcenter-manual-pull-uat.mjs', 'setup')
  Invoke-UatCompose @('run', '--rm', '--no-deps', 'acceptance-tool', 'node', 'prisma/vcenter-manual-pull-uat.mjs', 'verify')
  Save-UatMockEvidence

  Write-Host "UAT ready at https://localhost:$port (Caddy uses its UAT-local certificate authority)." -ForegroundColor Green
  Write-Host 'Admin    username: admin'
  Write-Host "Admin    password: $($Environment.DEFAULT_ADMIN_PASSWORD)"
  Write-Host 'Editor   username: soc_analyst'
  Write-Host "Editor   password: $($Environment.DEFAULT_EDITOR_PASSWORD)"
  Write-Host 'Viewer   username: test_viewer'
  Write-Host "Viewer   password: $($Environment.DEFAULT_VIEWER_PASSWORD)"
  Write-Host 'Snapshots: baseline, delta, unavailable. The app changes only after an authorized manual pull.'
}

function Assert-UatEnvironmentFileExists {
  if (-not (Test-Path -LiteralPath $envFile)) {
    throw "UAT runtime env file is missing at $envFile. Start infrastructure first; refusing to guess secrets for an existing Docker project."
  }
}

Push-Location $repoRoot
try {
  if ($Action -in @('Start', 'StartInfrastructure')) {
    $existingResources = Assert-UatResources
    if (-not (Test-Path -LiteralPath $envFile)) {
      if ($existingResources.Containers.Count -gt 0 -or $existingResources.Volumes.Count -gt 0) {
        throw "Refusing to adopt existing Docker resources without the UAT runtime env file at $envFile. Use -Action Reset -ConfirmUatReset only after verifying they belong to this UAT project."
      }
      $selectedPort = if ($AppPort) { ConvertTo-VcenterUatAppPort $AppPort } else { 3080 }
      if ($Action -eq 'Start') { Assert-UatPortIsAvailable $selectedPort }
      $environment = New-UatRuntimeEnvironment $selectedPort
    } else {
      $environment = Read-UatRuntimeEnvironment
      if ($AppPort -and (ConvertTo-VcenterUatAppPort $AppPort) -ne [int]$environment.UAT_APP_PORT) {
        throw 'UAT_APP_PORT cannot be changed after the runtime environment is created; reset the isolated project first.'
      }
    }

    if ($Action -eq 'StartInfrastructure') {
      Start-UatInfrastructure $environment
    } else {
      Start-FullUat $environment
    }
    return
  }

  Assert-UatEnvironmentFileExists
  $environment = Read-UatRuntimeEnvironment
  [void](Assert-UatResources)

  if ($Action -eq 'Snapshot') {
    Assert-VcenterUatSnapshotName $Snapshot
    Assert-UatMockRunning
    Invoke-UatCompose @('exec', '-T', 'vcenter-uat-mock', 'node', '/app/server.mjs', 'set-snapshot', $Snapshot)
    Save-UatMockEvidence
    Write-Host "Mock snapshot set to '$Snapshot'. Application data is unchanged until a user pulls from vCenter." -ForegroundColor Green
    Write-UatMockStatus
    return
  }
  if ($Action -eq 'ClearRequestLog') {
    Assert-UatMockRunning
    Invoke-UatCompose @('exec', '-T', 'vcenter-uat-mock', 'node', '/app/server.mjs', 'reset-request-log')
    Save-UatMockEvidence
    Write-Host "Cleared the mock vCenter request log. It will capture requests until the next clear/reset: $mockRequestEvidence" -ForegroundColor Green
    Write-UatMockStatus
    return
  }
  if ($Action -eq 'Status') {
    Invoke-UatCompose @('ps')
    $resources = Assert-UatResources
    if (@($resources.Containers | Where-Object { $_.Service -eq 'vcenter-uat-mock' -and $_.Running }).Count -gt 0) {
      Write-UatMockStatus
    } else {
      Write-Host 'The UAT mock vCenter is stopped; start the UAT stack to read its persistent status.' -ForegroundColor Yellow
    }
    Save-UatMockEvidence
    return
  }
  if ($Action -eq 'Stop') {
    Save-UatMockEvidence
    Invoke-UatCompose @('stop')
    Write-Host 'Stopped only the sysops-vcenter-uat Compose project; its named volumes and evidence remain.' -ForegroundColor Green
    return
  }
  if ($Action -eq 'Reset') {
    if (-not $ConfirmUatReset) {
      throw 'Reset deletes the UAT database/uploads/mock state. Repeat with -Action Reset -ConfirmUatReset after confirming the UAT project target.'
    }
    Save-UatMockEvidence
    Invoke-UatCompose @('down', '--volumes', '--remove-orphans')
    Write-Host 'Reset only the fixed sysops-vcenter-uat project. The UAT env file and evidence were preserved.' -ForegroundColor Green
    return
  }
} finally {
  Pop-Location
}
