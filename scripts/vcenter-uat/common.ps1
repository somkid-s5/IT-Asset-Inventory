$script:VcenterUatProjectName = 'sysops-vcenter-uat'
$script:VcenterUatAllowedServices = @(
  'acceptance-tool',
  'backend',
  'frontend',
  'gateway',
  'postgres',
  'uploads-permissions',
  'vcenter-uat-cert-init',
  'vcenter-uat-mock'
)
$script:VcenterUatAllowedVolumes = @(
  'postgres_data',
  'backend_uploads',
  'caddy_data',
  'caddy_config',
  'vcenter_mock_state'
)

function Get-VcenterUatProjectName {
  return $script:VcenterUatProjectName
}

function New-VcenterUatPassword {
  # `$ is excluded because Docker Compose interpolates it even in values read
  # from an unquoted --env-file entry; keep printed and container passwords identical.
  $alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#%^&*_-+'.ToCharArray()
  $required = @('a', 'A', '7', '!')
  $buffer = New-Object byte[] 32
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($buffer) } finally { $generator.Dispose() }
  $characters = @($required + @($buffer | ForEach-Object { $alphabet[[int]$_ % $alphabet.Length] }))
  for ($index = $characters.Count - 1; $index -gt 0; $index -= 1) {
    $swap = [int]$buffer[$index % $buffer.Length] % ($index + 1)
    $temporary = $characters[$index]
    $characters[$index] = $characters[$swap]
    $characters[$swap] = $temporary
  }
  return -join $characters
}

function Assert-VcenterUatProjectName {
  param([Parameter(Mandatory)][string]$ProjectName)

  if ($ProjectName -cne $script:VcenterUatProjectName) {
    throw "Refusing to operate outside the fixed UAT Compose project '$($script:VcenterUatProjectName)'."
  }
}

function ConvertTo-VcenterUatAppPort {
  param([Parameter(Mandatory)][string]$Value)

  $port = 0
  if (-not [int]::TryParse($Value, [ref]$port)) {
    throw 'UAT_APP_PORT must be a numeric TCP port.'
  }
  if ($port -lt 1024 -or $port -gt 65535) {
    throw 'UAT_APP_PORT must be between 1024 and 65535.'
  }
  if ($port -in @(80, 443, 3000, 3001, 5432, 5435)) {
    throw "UAT_APP_PORT $port is reserved for the local development or system services."
  }

  return $port
}

function Assert-VcenterUatSnapshotName {
  param([Parameter(Mandatory)][string]$Snapshot)

  if ($Snapshot -cnotin @('baseline', 'delta', 'unavailable')) {
    throw "Unknown UAT snapshot '$Snapshot'. Choose baseline, delta, or unavailable."
  }
}

function Assert-VcenterUatEnvironment {
  param([Parameter(Mandatory)][hashtable]$Environment)

  $required = @{
    POSTGRES_DB = 'sysops_vcenter_uat'
    APP_HOST = 'localhost'
    APP_BIND_ADDRESS = '127.0.0.1'
    COOKIE_SECURE = 'true'
    VCENTER_ALLOWED_HOSTS = 'vcenter-uat.test'
    VCENTER_MOCK_ENABLED = 'false'
  }
  if ($Environment.FRONTEND_URL -cne "https://localhost:$($Environment.UAT_APP_PORT)") {
    throw 'Refusing UAT environment: FRONTEND_URL must use the local HTTPS gateway.'
  }
  foreach ($key in $required.Keys) {
    if ($Environment[$key] -cne $required[$key]) {
      throw "Refusing UAT environment: $key must equal '$($required[$key])'."
    }
  }
  [void](ConvertTo-VcenterUatAppPort ([string]$Environment.UAT_APP_PORT))
}

function Assert-VcenterUatResourceScope {
  param(
    [Parameter(Mandatory)][string]$ProjectName,
    [object[]]$Containers = @(),
    [object[]]$Volumes = @(),
    [object[]]$Networks = @()
  )

  Assert-VcenterUatProjectName $ProjectName
  foreach ($container in $Containers) {
    if ($container.ProjectName -cne $script:VcenterUatProjectName) {
      throw "Refusing UAT operation on container '$($container.Name)' owned by another Compose project."
    }
    if ($container.Service -cnotin $script:VcenterUatAllowedServices) {
      throw "Refusing UAT operation on unknown service '$($container.Service)'."
    }
  }
  foreach ($volume in $Volumes) {
    if ($volume.ProjectName -cne $script:VcenterUatProjectName) {
      throw "Refusing UAT operation on volume '$($volume.Name)' owned by another Compose project."
    }
    $expectedName = '^' + [regex]::Escape($script:VcenterUatProjectName) + '_(' +
      (($script:VcenterUatAllowedVolumes | ForEach-Object { [regex]::Escape($_) }) -join '|') + ')$'
    if ($volume.Name -cnotmatch $expectedName) {
      throw "Refusing UAT operation on unexpected volume '$($volume.Name)'."
    }
  }
  foreach ($network in $Networks) {
    if ($network.ProjectName -cne $script:VcenterUatProjectName) {
      throw "Refusing UAT operation on network '$($network.Name)' owned by another Compose project."
    }
    $expectedNetworks = @(
      "$($script:VcenterUatProjectName)_default",
      "$($script:VcenterUatProjectName)_infrapilot_network"
    )
    if ($network.Name -cnotin $expectedNetworks) {
      throw "Refusing UAT operation on unexpected network '$($network.Name)'."
    }
  }
}

function Test-VcenterUatPortAvailable {
  param([Parameter(Mandatory)][int]$Port)

  $port = ConvertTo-VcenterUatAppPort ([string]$Port)
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
  try {
    $listener.Start()
    return $true
  } catch [System.Net.Sockets.SocketException] {
    return $false
  } finally {
    $listener.Stop()
  }
}
