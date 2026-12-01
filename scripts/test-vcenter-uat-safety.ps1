$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'vcenter-uat/common.ps1')

$checks = 0
$repoRoot = Split-Path -Parent $PSScriptRoot
$fixtureRunner = Join-Path $repoRoot 'backend/prisma/vcenter-manual-pull-uat.mjs'
$startScript = Join-Path $PSScriptRoot 'vcenter-manual-pull-uat.ps1'
if (-not (Test-Path -LiteralPath $fixtureRunner)) { throw 'The UAT fixture runner must exist at the path used by Start.' }
if (-not (Select-String -LiteralPath $startScript -Pattern 'backend/prisma/vcenter-manual-pull-uat\.mjs' -Quiet)) {
  throw 'The Start command must invoke the present .mjs fixture runner.'
}
$checks += 2

$uatPassword = New-VcenterUatPassword
if ($uatPassword -notmatch '^(?=.{12,}$)(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d])') {
  throw 'Generated UAT login passwords must satisfy the application password policy.'
}
$checks += 1
function Assert-Throws {
  param([scriptblock]$Action, [string]$Message)
  try {
    & $Action
  } catch {
    $script:checks += 1
    return
  }
  throw $Message
}

Assert-VcenterUatProjectName 'sysops-vcenter-uat'
$checks += 1
Assert-Throws { Assert-VcenterUatProjectName 'it-asset-inventory' } 'A dev project name must be rejected.'
Assert-Throws { Assert-VcenterUatProjectName 'sysops-vcenter-uat; docker volume rm x' } 'A composed shell argument must be rejected.'

if ((ConvertTo-VcenterUatAppPort '3080') -ne 3080) { throw 'Expected default UAT port 3080.' }
$checks += 1
$availablePortListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
try {
  $availablePortListener.Start()
  $occupiedPort = [int]$availablePortListener.LocalEndpoint.Port
  if (Test-VcenterUatPortAvailable $occupiedPort) { throw 'Port preflight must reject a port that is already occupied.' }
  $checks += 1
} finally {
  $availablePortListener.Stop()
}
foreach ($port in @('80', '443', '3000', '3001', '5432', '5435', 'abc', '65536', '999')) {
  Assert-Throws { ConvertTo-VcenterUatAppPort $port } "Reserved/invalid port '$port' must be rejected."
}

foreach ($snapshot in @('baseline', 'delta', 'unavailable')) {
  Assert-VcenterUatSnapshotName $snapshot
  $checks += 1
}
Assert-Throws { Assert-VcenterUatSnapshotName '../../production' } 'Unknown snapshot input must be rejected.'

Assert-VcenterUatResourceScope -ProjectName 'sysops-vcenter-uat' `
  -Containers @([pscustomobject]@{ ProjectName = 'sysops-vcenter-uat'; Service = 'postgres'; Name = 'sysops-vcenter-uat-postgres-1' }) `
  -Volumes @([pscustomobject]@{ ProjectName = 'sysops-vcenter-uat'; Name = 'sysops-vcenter-uat_postgres_data' }) `
  -Networks @(
    [pscustomobject]@{ ProjectName = 'sysops-vcenter-uat'; Name = 'sysops-vcenter-uat_default' },
    [pscustomobject]@{ ProjectName = 'sysops-vcenter-uat'; Name = 'sysops-vcenter-uat_infrapilot_network' }
  )
$checks += 1
Assert-Throws {
  Assert-VcenterUatResourceScope -ProjectName 'sysops-vcenter-uat' `
    -Networks @([pscustomobject]@{ ProjectName = 'sysops-vcenter-uat'; Name = 'unrelated_default' })
} 'A network outside the fixed UAT Compose project must be refused.'
Assert-Throws {
  Assert-VcenterUatResourceScope -ProjectName 'sysops-vcenter-uat' `
    -Volumes @([pscustomobject]@{ ProjectName = 'it-asset-inventory'; Name = 'it-asset-inventory_postgres_test_data' })
} 'A dev Postgres volume must be refused.'
Assert-Throws {
  Assert-VcenterUatResourceScope -ProjectName 'sysops-vcenter-uat' `
    -Containers @([pscustomobject]@{ ProjectName = 'sysops-vcenter-uat'; Service = 'unknown'; Name = 'extra' })
} 'An unknown service must be refused.'

$uatEnvironment = @{
  POSTGRES_DB = 'sysops_vcenter_uat'
  APP_HOST = 'localhost'
  APP_BIND_ADDRESS = '127.0.0.1'
  COOKIE_SECURE = 'true'
  VCENTER_ALLOWED_HOSTS = 'vcenter-uat.test'
  VCENTER_MOCK_ENABLED = 'false'
  UAT_APP_PORT = '3080'
  FRONTEND_URL = 'https://localhost:3080'
}
Assert-VcenterUatEnvironment $uatEnvironment
$checks += 1
$uatEnvironment.COOKIE_SECURE = 'false'
Assert-Throws { Assert-VcenterUatEnvironment $uatEnvironment } 'The UAT gateway must require secure cookies over HTTPS.'
$uatEnvironment.COOKIE_SECURE = 'true'
$uatEnvironment.POSTGRES_DB = 'infrapilot_db'
Assert-Throws { Assert-VcenterUatEnvironment $uatEnvironment } 'A production/development database name must be refused.'

Write-Output "UAT safety checks passed ($checks assertions plus negative cases)."
