param(
  [string]$EnvFile = ".env"
)

$ErrorActionPreference = "Stop"

function Assert-Condition {
  param(
    [bool]$Condition,
    [string]$Message
  )
  if (-not $Condition) {
    throw $Message
  }
}

function Assert-NonPlaceholderSecret {
  param(
    [string]$Name,
    [string]$Value,
    [int]$MinimumLength
  )

  Assert-Condition (-not [string]::IsNullOrWhiteSpace($Value)) "$Name must be set in the production env file."
  Assert-Condition ($Value.Length -ge $MinimumLength) "$Name must contain at least $MinimumLength characters."
  Assert-Condition ($Value -notmatch '(?i)(replace|change[-_ ]?me|placeholder|example|your[-_])') "$Name still contains a placeholder value. Generate a new secret before deployment."
  $distinctCharacters = @($Value.ToCharArray() | Sort-Object -Unique).Count
  Assert-Condition ($distinctCharacters -ge 8) "$Name does not look like a generated secret; use a random value with at least 8 distinct characters."
}

$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
  $json = & docker compose --env-file $EnvFile config --format json
  if ($LASTEXITCODE -ne 0) {
    throw "docker compose config failed for $EnvFile"
  }

  $config = $json | ConvertFrom-Json
  $serviceNames = @($config.services.PSObject.Properties.Name | Sort-Object)
  $expectedServices = @("backend", "frontend", "gateway", "postgres", "uploads-permissions")
  Assert-Condition (($serviceNames -join ",") -eq ($expectedServices -join ",")) (
    "Production Compose services must be exactly: {0}. Found: {1}" -f
      ($expectedServices -join ", "),
      ($serviceNames -join ", ")
  )

  Assert-Condition (-not $config.services.postgres.ports) "PostgreSQL must not publish a host/LAN port."
  $postgresEnv = $config.services.postgres.environment
  Assert-Condition (-not [string]::IsNullOrWhiteSpace($postgresEnv.POSTGRES_USER)) "POSTGRES_USER must be set in the production env file."
  Assert-NonPlaceholderSecret "POSTGRES_PASSWORD" $postgresEnv.POSTGRES_PASSWORD 24
  Assert-Condition ($postgresEnv.POSTGRES_PASSWORD -match '^[A-Za-z0-9_-]{24,}$') "POSTGRES_PASSWORD must contain at least 24 URL-safe characters."
  Assert-Condition (-not [string]::IsNullOrWhiteSpace($postgresEnv.POSTGRES_DB)) "POSTGRES_DB must be set in the production env file."
  $backendVolumeTargets = @($config.services.backend.volumes | ForEach-Object { $_.target })
  Assert-Condition ($backendVolumeTargets -contains "/app/uploads") "Backend uploads must be persisted at /app/uploads."

  foreach ($service in @("postgres", "backend", "frontend", "gateway")) {
    Assert-Condition ([bool]$config.services.$service.healthcheck) "$service must define a healthcheck."
  }

  $backendEnv = $config.services.backend.environment
  Assert-NonPlaceholderSecret "JWT_SECRET" $backendEnv.JWT_SECRET 32
  Assert-Condition ($backendEnv.CREDENTIAL_ENCRYPTION_KEY -match '^[0-9a-fA-F]{64}$') "CREDENTIAL_ENCRYPTION_KEY must contain exactly 64 hexadecimal characters."
  $distinctEncryptionKeyCharacters = @($backendEnv.CREDENTIAL_ENCRYPTION_KEY.ToCharArray() | Sort-Object -Unique).Count
  Assert-Condition ($distinctEncryptionKeyCharacters -ge 8) "CREDENTIAL_ENCRYPTION_KEY must be a generated key, not a repeated placeholder."
  Assert-Condition ($backendEnv.CREDENTIAL_ENCRYPTION_KEY -notmatch '(?i)(replace|change[-_ ]?me|placeholder|example|your[-_])') "CREDENTIAL_ENCRYPTION_KEY still contains a placeholder value. Generate a new key before deployment."
  Assert-NonPlaceholderSecret "BOOTSTRAP_SECRET" $backendEnv.BOOTSTRAP_SECRET 32
  Assert-Condition (-not [string]::IsNullOrWhiteSpace($backendEnv.FRONTEND_URL)) "FRONTEND_URL must be set in the production env file."
  Assert-Condition ($backendEnv.COOKIE_SECURE -eq "true") "Backend COOKIE_SECURE must be true."
  Assert-Condition ($backendEnv.VCENTER_MOCK_ENABLED -eq "false") "vCenter mock mode must be disabled in production."
  Assert-Condition (-not $backendEnv.DEFAULT_ADMIN_PASSWORD) "Production backend must not receive DEFAULT_ADMIN_PASSWORD."
  Assert-Condition (-not $backendEnv.DEFAULT_EDITOR_PASSWORD) "Production backend must not receive DEFAULT_EDITOR_PASSWORD."
  Assert-Condition (-not $backendEnv.DEFAULT_VIEWER_PASSWORD) "Production backend must not receive DEFAULT_VIEWER_PASSWORD."

  $frontendEnv = $config.services.frontend.environment
  Assert-Condition ($frontendEnv.NEXT_PUBLIC_API_URL -eq "/api") "Frontend API URL must remain same-origin /api."

  $gatewayEnv = $config.services.gateway.environment
  Assert-Condition (-not [string]::IsNullOrWhiteSpace($gatewayEnv.APP_HOST)) "APP_HOST must be set in the production env file."
  $bindAddress = [System.Net.IPAddress]::None
  $isIpAddress = [System.Net.IPAddress]::TryParse($gatewayEnv.APP_BIND_ADDRESS, [ref]$bindAddress)
  Assert-Condition $isIpAddress "APP_BIND_ADDRESS must be an explicit internal IP address."
  $addressBytes = $bindAddress.GetAddressBytes()
  $isPrivateIpv4 = $bindAddress.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and (
    $addressBytes[0] -eq 10 -or
    ($addressBytes[0] -eq 172 -and $addressBytes[1] -ge 16 -and $addressBytes[1] -le 31) -or
    ($addressBytes[0] -eq 192 -and $addressBytes[1] -eq 168)
  )
  $isUniqueLocalIpv6 = $bindAddress.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetworkV6 -and (($addressBytes[0] -band 0xFE) -eq 0xFC)
  Assert-Condition ([System.Net.IPAddress]::IsLoopback($bindAddress) -or $isPrivateIpv4 -or $isUniqueLocalIpv6) "APP_BIND_ADDRESS must be a private team interface or loopback for local verification; wildcard/public addresses are rejected."
  $publishedAddresses = @($config.services.gateway.ports | ForEach-Object { $_.host_ip } | Sort-Object -Unique)
  Assert-Condition ($publishedAddresses.Count -eq 1 -and $publishedAddresses[0] -eq $gatewayEnv.APP_BIND_ADDRESS) "Gateway ports must bind only to APP_BIND_ADDRESS."

  $backendDepends = $config.services.backend.depends_on.postgres.condition
  $frontendDepends = $config.services.frontend.depends_on.backend.condition
  $gatewayFrontendDepends = $config.services.gateway.depends_on.frontend.condition
  $gatewayBackendDepends = $config.services.gateway.depends_on.backend.condition
  Assert-Condition ($backendDepends -eq "service_healthy") "Backend must wait for healthy PostgreSQL."
  Assert-Condition ($frontendDepends -eq "service_healthy") "Frontend must wait for healthy backend."
  Assert-Condition ($gatewayFrontendDepends -eq "service_healthy") "Gateway must wait for healthy frontend."
  Assert-Condition ($gatewayBackendDepends -eq "service_healthy") "Gateway must wait for healthy backend."

  $caddyfile = Get-Content (Join-Path $repoRoot "deploy/Caddyfile") -Raw
  Assert-Condition ($caddyfile -match "tls\s+internal") "Caddy must use an internal TLS certificate for the V1 IP deployment."
  Assert-Condition ($caddyfile -match "redir\s+https://\{host\}\{uri\}") "Caddy must redirect HTTP to HTTPS."
  Assert-Condition ($caddyfile -match "reverse_proxy\s+backend:3001") "Caddy must proxy /api to backend:3001."
  Assert-Condition ($caddyfile -match "reverse_proxy\s+frontend:3000") "Caddy must proxy the application to frontend:3000."

  Write-Host "Production Compose static verification passed." -ForegroundColor Green
  Write-Host "Services: $($serviceNames -join ', ')"
  Write-Host "PostgreSQL host ports: none"
  Write-Host "Gateway bind address: $($gatewayEnv.APP_BIND_ADDRESS)"
  Write-Host "Backend uploads volume: /app/uploads"
  Write-Host "Same-origin API: /api"
  Write-Host "TLS: Caddy internal CA with HTTP -> HTTPS redirect"
}
finally {
  Pop-Location
}
