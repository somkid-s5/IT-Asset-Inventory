$ErrorActionPreference = "Stop"

function New-RandomHex {
  param([int]$ByteCount)
  $bytes = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes($ByteCount)
  [Convert]::ToHexString($bytes).ToLowerInvariant()
}

function Assert-ConfigurationRejected {
  param(
    [string]$VerifierPath,
    [string]$EnvFile,
    [string]$Scenario
  )

  & pwsh -NoProfile -File $VerifierPath -EnvFile $EnvFile *> $null
  if ($LASTEXITCODE -eq 0) {
    throw "Production Compose verification accepted invalid configuration: $Scenario"
  }
  Write-Host "Rejected invalid production configuration: $Scenario"
}

$tempDirectory = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$tempRoot = Join-Path $tempDirectory "sysops-compose-verification-$([guid]::NewGuid().ToString('N'))"
$validEnvFile = Join-Path $tempRoot "valid.env"
$weakKeyEnvFile = Join-Path $tempRoot "weak-key.env"
$wildcardBindEnvFile = Join-Path $tempRoot "wildcard-bind.env"
$repoRoot = Split-Path -Parent $PSScriptRoot
$verifierPath = Join-Path $PSScriptRoot "verify-production-compose.ps1"
$templateEnvFile = Join-Path $repoRoot "deploy/.env.production.example"
$emptySecretEnvFile = Join-Path $tempRoot "empty-secret.env"

if (-not [System.IO.Path]::GetFullPath($tempRoot).StartsWith($tempDirectory, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Temporary configuration path is outside the system temp directory."
}

New-Item -ItemType Directory -Path $tempRoot | Out-Null
try {
  $environment = @(
    "POSTGRES_USER=sysops_ci",
    "POSTGRES_PASSWORD=$(New-RandomHex 32)",
    "POSTGRES_DB=sysops_ci",
    "JWT_SECRET=$(New-RandomHex 32)",
    "CREDENTIAL_ENCRYPTION_KEY=$(New-RandomHex 32)",
    "BOOTSTRAP_SECRET=$(New-RandomHex 32)",
    "APP_HOST=127.0.0.1",
    "APP_BIND_ADDRESS=127.0.0.1",
    "FRONTEND_URL=https://127.0.0.1",
    "NEXT_PUBLIC_API_URL=/api",
    "VCENTER_ALLOWED_HOSTS=vcenter.example.internal"
  )
  Set-Content -LiteralPath $validEnvFile -Value $environment -Encoding ascii
  if ($IsLinux) { chmod 600 $validEnvFile }

  & pwsh -NoProfile -File $verifierPath -EnvFile $validEnvFile
  if ($LASTEXITCODE -ne 0) {
    throw "Secure synthetic production Compose configuration did not pass."
  }

  Assert-ConfigurationRejected $verifierPath $templateEnvFile "example placeholders"

  $emptySecretEnvironment = [string]::Join("`n", $environment) -replace '(?m)^POSTGRES_PASSWORD=.*$', "POSTGRES_PASSWORD="
  Set-Content -LiteralPath $emptySecretEnvFile -Value $emptySecretEnvironment -Encoding ascii
  if ($IsLinux) { chmod 600 $emptySecretEnvFile }
  Assert-ConfigurationRejected $verifierPath $emptySecretEnvFile "empty PostgreSQL password"

  $weakKey = ("0" * 64) -join ""
  $weakEnvironment = [string]::Join("`n", $environment) -replace '(?m)^CREDENTIAL_ENCRYPTION_KEY=.*$', "CREDENTIAL_ENCRYPTION_KEY=$weakKey"
  Set-Content -LiteralPath $weakKeyEnvFile -Value $weakEnvironment -Encoding ascii
  if ($IsLinux) { chmod 600 $weakKeyEnvFile }
  Assert-ConfigurationRejected $verifierPath $weakKeyEnvFile "repeated credential-encryption key"

  $wildcardBindEnvironment = [string]::Join("`n", $environment) -replace '(?m)^APP_BIND_ADDRESS=.*$', "APP_BIND_ADDRESS=0.0.0.0"
  Set-Content -LiteralPath $wildcardBindEnvFile -Value $wildcardBindEnvironment -Encoding ascii
  if ($IsLinux) { chmod 600 $wildcardBindEnvFile }
  Assert-ConfigurationRejected $verifierPath $wildcardBindEnvFile "wildcard network binding"

  Write-Host "Production Compose secret checks passed."
}
finally {
  Remove-Item -LiteralPath $validEnvFile, $emptySecretEnvFile, $weakKeyEnvFile, $wildcardBindEnvFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $tempRoot -Force -ErrorAction SilentlyContinue
}
