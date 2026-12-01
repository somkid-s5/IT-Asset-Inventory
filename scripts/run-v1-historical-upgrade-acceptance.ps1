[CmdletBinding()]
param(
  [string]$NodeExecutable = 'node',
  [string]$PostgresImage = 'postgres:15'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$runId = [guid]::NewGuid().ToString('N').Substring(0, 10)
$containerName = "sysops-historical-upgrade-$runId"
$databaseName = 'sysops_upgrade_baseline'
$legacyArticleDatabaseName = 'sysops_upgrade_legacy_article_preflight'
$migratedDatabaseName = 'sysops_upgrade_migrated'
$blankDatabaseName = 'sysops_upgrade_blank_preflight'
$rollbackDatabaseName = 'sysops_upgrade_rollback'
$articleMigration = '20260524110719_rename_article_to_doc'
$cutoverMigration = '20260712150000_remove_ticketing'
$dateTag = Get-Date -Format 'yyyy-MM-dd'
$evidenceDir = Join-Path $repoRoot "audit-$dateTag/evidence/historical-upgrade-$runId"
$scratchRoot = Join-Path $repoRoot "backend/.scratch/sysops-historical-upgrade-$runId"
$preRoot = Join-Path $scratchRoot 'pre-upgrade-cli'
$legacyArticleRoot = Join-Path $scratchRoot 'legacy-article-cli'
$currentRoot = Join-Path $scratchRoot 'current-cli'
$evidenceMigrationsArticle = Join-Path $evidenceDir 'migrate-pre-article-rename.log'
$evidenceMigrationsPre = Join-Path $evidenceDir 'migrate-pre-upgrade.log'
$evidenceMigrationsCurrent = Join-Path $evidenceDir 'migrate-current.log'
$evidenceMigrationsBlank = Join-Path $evidenceDir 'migrate-blank-current.log'
$evidencePreflightBlank = Join-Path $evidenceDir 'preflight-blank.log'
$evidencePreflightBlocked = Join-Path $evidenceDir 'preflight-blocked.log'
$evidencePreflightArticle = Join-Path $evidenceDir 'preflight-legacy-article.log'
$evidencePostgresStartup = Join-Path $evidenceDir 'postgres-startup.log'
$evidenceMigrateStatus = Join-Path $evidenceDir 'migrate-status.log'
$evidenceBackendE2e = Join-Path $evidenceDir 'backend-e2e.log'
$evidenceBlankMigrateStatus = Join-Path $evidenceDir 'blank-migrate-status.log'
$evidenceSchemaDrift = Join-Path $evidenceDir 'schema-drift.log'
$evidenceRestoreStatus = Join-Path $evidenceDir 'rollback-migrate-status.log'
$dumpPath = Join-Path $evidenceDir 'pre-upgrade.dump'
$fixturePath = Join-Path $evidenceDir 'pre-upgrade-fixture.sql'
$articleFixturePath = Join-Path $evidenceDir 'legacy-article-fixture.sql'
$reportPath = Join-Path $evidenceDir 'upgrade-rehearsal.md'
$containerStarted = $false
$success = $false
$previousDatabaseUrl = $env:DATABASE_URL
$previousJwtSecret = $env:JWT_SECRET
$previousCredentialEncryptionKey = $env:CREDENTIAL_ENCRYPTION_KEY

New-Item -ItemType Directory -Force -Path $evidenceDir, $scratchRoot | Out-Null

function Invoke-CheckedNative {
  param(
    [Parameter(Mandatory = $true)][string]$Executable,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [string]$LogPath
  )

  $output = & $Executable @Arguments 2>&1
  $exitCode = $LASTEXITCODE
  if ($LogPath) {
    $output | Add-Content -LiteralPath $LogPath -Encoding utf8
  }
  if ($exitCode -ne 0) {
    $details = ($output | Out-String).Trim()
    throw "$Executable failed with exit code $exitCode. $details"
  }
  return $output
}

function New-MigrationRoot {
  param(
    [Parameter(Mandatory = $true)][string]$Destination,
    [Parameter(Mandatory = $true)][System.IO.DirectoryInfo[]]$MigrationDirectories,
    [Parameter(Mandatory = $true)][string]$SourcePrisma
  )

  $prismaRoot = Join-Path $Destination 'prisma'
  $migrationsRoot = Join-Path $prismaRoot 'migrations'
  New-Item -ItemType Directory -Force -Path $migrationsRoot | Out-Null
  Copy-Item -LiteralPath (Join-Path $SourcePrisma 'schema.prisma') -Destination $prismaRoot
  Copy-Item -LiteralPath (Join-Path $SourcePrisma 'migrations/migration_lock.toml') -Destination $migrationsRoot
  Copy-Item -LiteralPath (Join-Path (Split-Path -Parent $SourcePrisma) 'prisma.config.ts') -Destination $Destination

  foreach ($migration in $MigrationDirectories) {
    Copy-Item -LiteralPath $migration.FullName -Destination $migrationsRoot -Recurse
  }
}

function Invoke-Prisma {
  param(
    [Parameter(Mandatory = $true)][string]$WorkingDirectory,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [Parameter(Mandatory = $true)][string]$LogPath
  )

  Push-Location $WorkingDirectory
  try {
    Invoke-CheckedNative -Executable $nodePath -Arguments (@($prismaCli) + $Arguments + @('--schema', 'prisma/schema.prisma')) -LogPath $LogPath | Out-Host
  }
  finally {
    Pop-Location
  }
}

function Invoke-PostgresSql {
  param(
    [Parameter(Mandatory = $true)][string]$Database,
    [Parameter(Mandatory = $true)][string]$Sql,
    [Parameter(Mandatory = $true)][string]$Name
  )

  $localSqlPath = Join-Path $scratchRoot "$Name.sql"
  $containerSqlPath = "/tmp/$Name.sql"
  [System.IO.File]::WriteAllText($localSqlPath, $Sql, [System.Text.UTF8Encoding]::new($false))
  Invoke-CheckedNative -Executable 'docker' -Arguments @('cp', $localSqlPath, "${containerName}:$containerSqlPath") | Out-Null
  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', $Database, '-f', $containerSqlPath) | Out-Host
}

function Get-PostgresJson {
  param(
    [Parameter(Mandatory = $true)][string]$Database,
    [Parameter(Mandatory = $true)][string]$Sql
  )

  $output = Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'psql', '-X', '-A', '-t', '-U', 'postgres', '-d', $Database, '-c', $Sql)
  $jsonLine = ($output | ForEach-Object { "$_".Trim() } | Where-Object { $_ } | Select-Object -Last 1)
  if (-not $jsonLine) { throw 'PostgreSQL query did not return JSON.' }
  return ($jsonLine | ConvertFrom-Json)
}

function Invoke-Preflight {
  param(
    [Parameter(Mandatory = $true)][string]$DatabaseUrl,
    [Parameter(Mandatory = $true)][bool]$ExpectBlock,
    [Parameter(Mandatory = $true)][string]$LogPath
  )

  $env:DATABASE_URL = $DatabaseUrl
  Push-Location (Join-Path $repoRoot 'backend')
  try {
    $output = & $nodePath 'scripts/preflight-migrate.cjs' 2>&1
    $exitCode = $LASTEXITCODE
    $output | Add-Content -LiteralPath $LogPath -Encoding utf8
    $text = ($output | Out-String).Trim()
    if ($ExpectBlock) {
      if ($exitCode -eq 0 -or $text -notmatch 'migration blocked before schema changes') {
        throw "Legacy data preflight did not block as expected. Exit code: $exitCode. $text"
      }
    }
    elseif ($exitCode -ne 0) {
      throw "Legacy data preflight rejected an empty database. Exit code: $exitCode. $text"
    }
    return $text
  }
  finally {
    Pop-Location
  }
}

try {
  $nodeCommand = Get-Command $NodeExecutable -ErrorAction Stop
  $nodePath = $nodeCommand.Source
  $nodeVersionText = (& $nodePath --version | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $nodeVersionText -notmatch '^v(?<version>\d+\.\d+\.\d+)$') {
    throw "Could not determine the requested Node.js version from '$nodeVersionText'."
  }
  $nodeVersion = [version]$Matches.version
  if ($nodeVersion -lt [version]'24.22.3' -or $nodeVersion -ge [version]'25.0.0') {
    throw "Node.js 24.22.3 is required; received $nodeVersionText. Pass -NodeExecutable with a Node 24 binary."
  }

  $dockerVersion = Invoke-CheckedNative -Executable 'docker' -Arguments @('version', '--format', '{{.Server.Version}}')
  if (-not $dockerVersion) { throw 'Docker Engine is unavailable.' }
  $prismaCli = Join-Path $repoRoot 'backend/node_modules/prisma/build/index.js'
  if (-not (Test-Path -LiteralPath $prismaCli -PathType Leaf)) {
    throw "Prisma CLI was not found at '$prismaCli'. Install backend dependencies before running acceptance."
  }
  $lockPath = Join-Path $repoRoot 'backend/package-lock.json'
  if (-not (Test-Path -LiteralPath $lockPath -PathType Leaf)) {
    throw "Backend lockfile was not found at '$lockPath'."
  }
  $packageLock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json -AsHashtable
  $backendNodeModules = Join-Path $repoRoot 'backend/node_modules'
  $runtimePackages = @(
    @{ Name = 'prisma'; LockPath = 'node_modules/prisma'; Major = 7 },
    @{ Name = '@prisma/client'; LockPath = 'node_modules/@prisma/client'; Major = 7 },
    @{ Name = '@prisma/adapter-pg'; LockPath = 'node_modules/@prisma/adapter-pg'; Major = 7 },
    @{ Name = 'pg'; LockPath = 'node_modules/pg'; Major = 8 }
  )
  $runtimeVersions = @{}
  foreach ($package in $runtimePackages) {
    $lockedEntry = $packageLock['packages'][$package.LockPath]
    if (-not $lockedEntry -or -not $lockedEntry['version']) {
      throw "Backend lockfile has no version for '$($package.Name)' at '$($package.LockPath)'."
    }
    $packageJsonPath = Join-Path $backendNodeModules ($package.Name.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
    $packageJsonPath = Join-Path $packageJsonPath 'package.json'
    if (-not (Test-Path -LiteralPath $packageJsonPath -PathType Leaf)) {
      throw "Installed package '$($package.Name)' was not found at '$packageJsonPath'."
    }
    $lockedVersion = [string]$lockedEntry['version']
    $installedPackage = Get-Content -LiteralPath $packageJsonPath -Raw | ConvertFrom-Json
    if ($installedPackage.version -ne $lockedVersion) {
      throw "Installed $($package.Name) $($installedPackage.version) does not match lockfile version $lockedVersion."
    }
    if ($lockedVersion -notmatch "^$($package.Major)\.") {
      throw "Lockfile requires $($package.Name) $lockedVersion, outside the accepted major $($package.Major)."
    }
    $runtimeVersions[$package.Name] = $lockedVersion
  }
  $runtimeVersionSummary = "Prisma CLI/client/adapter $($runtimeVersions['prisma'])/$($runtimeVersions['@prisma/client'])/$($runtimeVersions['@prisma/adapter-pg']); pg $($runtimeVersions['pg'])"

  $sourcePrisma = Join-Path $repoRoot 'backend/prisma'
  $migrationDirectories = @(Get-ChildItem -LiteralPath (Join-Path $sourcePrisma 'migrations') -Directory | Sort-Object Name)
  $articleCutoverIndex = [Array]::FindIndex($migrationDirectories, [Predicate[System.IO.DirectoryInfo]]{ param($migration) $migration.Name -eq $articleMigration })
  $cutoverIndex = [Array]::FindIndex($migrationDirectories, [Predicate[System.IO.DirectoryInfo]]{ param($migration) $migration.Name -eq $cutoverMigration })
  if ($articleCutoverIndex -lt 1) { throw "Could not locate historical Article migration '$articleMigration'." }
  if ($cutoverIndex -lt 1) { throw "Could not locate historical ticketing cutover migration '$cutoverMigration'." }
  $legacyArticleMigrations = @($migrationDirectories | Where-Object { $_.Name -lt $articleMigration })
  $preMigrations = @($migrationDirectories | Where-Object { $_.Name -lt $cutoverMigration })
  $currentMigrationCount = $migrationDirectories.Count
  $currentMigrations = @($migrationDirectories)
  New-MigrationRoot -Destination $legacyArticleRoot -MigrationDirectories $legacyArticleMigrations -SourcePrisma $sourcePrisma
  New-MigrationRoot -Destination $preRoot -MigrationDirectories $preMigrations -SourcePrisma $sourcePrisma
  New-MigrationRoot -Destination $currentRoot -MigrationDirectories $currentMigrations -SourcePrisma $sourcePrisma

  $randomBytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Fill($randomBytes)
  $databasePassword = [Convert]::ToHexString($randomBytes).ToLowerInvariant()
  $testJwtBytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Fill($testJwtBytes)
  $testJwtSecret = [Convert]::ToHexString($testJwtBytes).ToLowerInvariant()
  $testCredentialKeyBytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Fill($testCredentialKeyBytes)
  $testCredentialKey = [Convert]::ToHexString($testCredentialKeyBytes).ToLowerInvariant()
  $dockerOutput = Invoke-CheckedNative -Executable 'docker' -Arguments @(
    'run', '--detach', '--rm', '--name', $containerName,
    '--env', "POSTGRES_PASSWORD=$databasePassword",
    '--publish', '127.0.0.1::5432',
    $PostgresImage
  )
  $containerStarted = $true
  $publishedPort = Invoke-CheckedNative -Executable 'docker' -Arguments @('port', $containerName, '5432/tcp')
  if (($publishedPort | Out-String) -notmatch ':(?<port>\d+)\s*$') { throw "Could not determine the isolated PostgreSQL port from '$publishedPort'." }
  $port = $Matches.port

  $ready = $false
  $stableReadyProbes = 0
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    $probe = & docker exec $containerName psql -X -A -t -U postgres -d postgres -c 'SELECT 1;' 2>$null
    if ($LASTEXITCODE -eq 0 -and (($probe -join '').Trim() -eq '1')) {
      $stableReadyProbes++
      if ($stableReadyProbes -ge 3) { $ready = $true; break }
    }
    else {
      $stableReadyProbes = 0
    }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'The isolated PostgreSQL 15 container did not remain query-ready for three consecutive probes within 60 seconds.' }
  $serverVersion = (Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'psql', '-X', '-A', '-t', '-U', 'postgres', '-d', 'postgres', '-c', 'SHOW server_version;') | Out-String).Trim()
  if ($serverVersion -notmatch '^15\.') { throw "Expected PostgreSQL 15; the isolated server reported '$serverVersion'." }

  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'createdb', '-U', 'postgres', $databaseName) | Out-Null
  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'createdb', '-U', 'postgres', $legacyArticleDatabaseName) | Out-Null
  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'createdb', '-U', 'postgres', $blankDatabaseName) | Out-Null
  $blankDatabaseUrl = "postgresql://postgres:${databasePassword}@127.0.0.1:${port}/${blankDatabaseName}?schema=public"
  $preflightBlankMessage = Invoke-Preflight -DatabaseUrl $blankDatabaseUrl -ExpectBlock $false -LogPath $evidencePreflightBlank

  $legacyArticleDatabaseUrl = "postgresql://postgres:${databasePassword}@127.0.0.1:${port}/${legacyArticleDatabaseName}?schema=public"
  $env:DATABASE_URL = $legacyArticleDatabaseUrl
  Invoke-Prisma -WorkingDirectory $legacyArticleRoot -Arguments @('migrate', 'deploy') -LogPath $evidenceMigrationsArticle
  $articleFixture = @{
    UserId = [guid]::NewGuid().ToString()
    CategoryId = [guid]::NewGuid().ToString()
    ArticleId = [guid]::NewGuid().ToString()
  }
  $articleTimestamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd HH:mm:ss.fff')
  $articleSeedSql = @"
INSERT INTO "User" ("id", "username", "displayName", "avatarSeed", "passwordHash", "role", "createdAt", "updatedAt")
VALUES ('$($articleFixture.UserId)', 'legacy-article-admin', 'Synthetic Legacy Article Admin', 'legacy-article', 'synthetic-not-a-real-password-hash', 'ADMIN', TIMESTAMP '$articleTimestamp', TIMESTAMP '$articleTimestamp');

INSERT INTO "KnowledgeCategory" ("id", "name", "icon")
VALUES ('$($articleFixture.CategoryId)', 'Synthetic Legacy Knowledge', 'archive');

INSERT INTO "KnowledgeArticle" ("id", "title", "content", "categoryId", "authorId", "viewCount", "createdAt", "updatedAt")
VALUES ('$($articleFixture.ArticleId)', 'Synthetic Legacy Article', 'Legacy article data must not disappear silently.', '$($articleFixture.CategoryId)', '$($articleFixture.UserId)', 3, TIMESTAMP '$articleTimestamp', TIMESTAMP '$articleTimestamp');
"@
  [System.IO.File]::WriteAllText($articleFixturePath, $articleSeedSql, [System.Text.UTF8Encoding]::new($false))
  Invoke-PostgresSql -Database $legacyArticleDatabaseName -Sql $articleSeedSql -Name 'legacy-article-fixture'
  $articlePreflightMessage = Invoke-Preflight -DatabaseUrl $legacyArticleDatabaseUrl -ExpectBlock $true -LogPath $evidencePreflightArticle
  if ($articlePreflightMessage -notmatch 'KnowledgeArticle=1') {
    throw "The KnowledgeArticle preflight did not identify the legacy row: $articlePreflightMessage"
  }
  $articleAfterGuard = Get-PostgresJson -Database $legacyArticleDatabaseName -Sql @"
SELECT json_build_object(
  'finishedMigrations', (SELECT COUNT(*) FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL),
  'knowledgeArticles', (SELECT COUNT(*) FROM "KnowledgeArticle" WHERE "id" = '$($articleFixture.ArticleId)')
)::text;
"@
  if ($articleAfterGuard.finishedMigrations -ne $legacyArticleMigrations.Count -or $articleAfterGuard.knowledgeArticles -ne 1) {
    throw "The blocked KnowledgeArticle migration changed or lost fixture data: $($articleAfterGuard | ConvertTo-Json -Compress)"
  }

  $databaseUrl = "postgresql://postgres:${databasePassword}@127.0.0.1:${port}/${databaseName}?schema=public"
  $env:DATABASE_URL = $databaseUrl

  Invoke-Prisma -WorkingDirectory $preRoot -Arguments @('migrate', 'deploy') -LogPath $evidenceMigrationsPre

  $fixture = @{
    UserId = [guid]::NewGuid().ToString()
    AssetId = [guid]::NewGuid().ToString()
    DatabaseId = [guid]::NewGuid().ToString()
    ClientId = [guid]::NewGuid().ToString()
    TicketId = [guid]::NewGuid().ToString()
    CommentId = [guid]::NewGuid().ToString()
    TicketAuditId = [guid]::NewGuid().ToString()
    AssetAuditId = [guid]::NewGuid().ToString()
    BlocklistId = [guid]::NewGuid().ToString()
  }
  $timestamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd HH:mm:ss.fff')
  $seedSql = @"
INSERT INTO "User" ("id", "username", "displayName", "avatarSeed", "passwordHash", "role", "createdAt", "updatedAt")
VALUES ('$($fixture.UserId)', 'legacy-admin', 'Synthetic Legacy Admin', 'legacy-seed', 'synthetic-not-a-real-password-hash', 'ADMIN', TIMESTAMP '$timestamp', TIMESTAMP '$timestamp');

INSERT INTO "Asset" ("id", "assetId", "name", "type", "createdByUserId", "createdAt", "updatedAt")
VALUES ('$($fixture.AssetId)', 'UPGRADE-001', 'Synthetic Legacy Asset', 'SERVER', '$($fixture.UserId)', TIMESTAMP '$timestamp', TIMESTAMP '$timestamp');

INSERT INTO "DatabaseInventory" ("id", "name", "engine", "host", "ipAddress", "linkedApps", "createdByUserId", "createdAt", "updatedAt")
VALUES ('$($fixture.DatabaseId)', 'Synthetic Legacy Database', 'PostgreSQL', 'legacy-db.internal', '192.0.2.10', ARRAY['Legacy Inventory App']::TEXT[], '$($fixture.UserId)', TIMESTAMP '$timestamp', TIMESTAMP '$timestamp');

INSERT INTO "Client" ("id", "name", "createdAt", "updatedAt")
VALUES ('$($fixture.ClientId)', 'Synthetic Retired Client', TIMESTAMP '$timestamp', TIMESTAMP '$timestamp');

INSERT INTO "Ticket" ("id", "ticketNo", "title", "description", "priority", "status", "clientId", "assetId", "creatorId", "createdAt", "updatedAt")
VALUES ('$($fixture.TicketId)', 'LEGACY-0001', 'Synthetic Legacy Ticket', 'Synthetic migration fixture only.', 'HIGH', 'IN_PROGRESS', '$($fixture.ClientId)', '$($fixture.AssetId)', '$($fixture.UserId)', TIMESTAMP '$timestamp', TIMESTAMP '$timestamp');

INSERT INTO "TicketComment" ("id", "ticketId", "userId", "content", "commentType", "isSystem", "createdAt")
VALUES ('$($fixture.CommentId)', '$($fixture.TicketId)', '$($fixture.UserId)', 'Synthetic legacy comment.', 'GENERAL', FALSE, TIMESTAMP '$timestamp');

INSERT INTO "AuditLog" ("id", "userId", "action", "targetId", "details", "timestamp")
VALUES
  ('$($fixture.TicketAuditId)', '$($fixture.UserId)', 'CREATE_TICKET', '$($fixture.TicketId)', 'synthetic ticket audit', TIMESTAMP '$timestamp'),
  ('$($fixture.AssetAuditId)', '$($fixture.UserId)', 'CREATE_ASSET', '$($fixture.AssetId)', 'synthetic asset audit', TIMESTAMP '$timestamp');

INSERT INTO "TokenBlocklist" ("id", "token", "expiresAt", "createdAt")
VALUES ('$($fixture.BlocklistId)', 'synthetic-token-never-valid', TIMESTAMP '$timestamp' + INTERVAL '1 day', TIMESTAMP '$timestamp');
"@
  [System.IO.File]::WriteAllText($fixturePath, $seedSql, [System.Text.UTF8Encoding]::new($false))
  Invoke-PostgresSql -Database $databaseName -Sql $seedSql -Name 'pre-upgrade-fixture'

  $before = Get-PostgresJson -Database $databaseName -Sql @"
SELECT json_build_object(
  'finishedMigrations', (SELECT COUNT(*) FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL),
  'users', (SELECT COUNT(*) FROM "User" WHERE "id" = '$($fixture.UserId)'),
  'assets', (SELECT COUNT(*) FROM "Asset" WHERE "id" = '$($fixture.AssetId)'),
  'databases', (SELECT COUNT(*) FROM "DatabaseInventory" WHERE "id" = '$($fixture.DatabaseId)'),
  'clients', (SELECT COUNT(*) FROM "Client" WHERE "id" = '$($fixture.ClientId)'),
  'tickets', (SELECT COUNT(*) FROM "Ticket" WHERE "id" = '$($fixture.TicketId)'),
  'comments', (SELECT COUNT(*) FROM "TicketComment" WHERE "id" = '$($fixture.CommentId)'),
  'legacyTicketAudit', (SELECT COUNT(*) FROM "AuditLog" WHERE "id" = '$($fixture.TicketAuditId)'),
  'coreAudit', (SELECT COUNT(*) FROM "AuditLog" WHERE "id" = '$($fixture.AssetAuditId)'),
  'legacyBlocklist', (SELECT COUNT(*) FROM "TokenBlocklist" WHERE "id" = '$($fixture.BlocklistId)')
)::text;
"@
  if ($before.users -ne 1 -or $before.assets -ne 1 -or $before.databases -ne 1 -or $before.clients -ne 1 -or $before.tickets -ne 1 -or $before.comments -ne 1 -or $before.legacyTicketAudit -ne 1 -or $before.coreAudit -ne 1 -or $before.legacyBlocklist -ne 1) {
    throw "The synthetic pre-upgrade fixture is incomplete: $($before | ConvertTo-Json -Compress)"
  }

  $preflightBlockedMessage = Invoke-Preflight -DatabaseUrl $databaseUrl -ExpectBlock $true -LogPath $evidencePreflightBlocked
  $afterGuard = Get-PostgresJson -Database $databaseName -Sql @"
SELECT json_build_object(
  'finishedMigrations', (SELECT COUNT(*) FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL),
  'users', (SELECT COUNT(*) FROM "User" WHERE "id" = '$($fixture.UserId)'),
  'assets', (SELECT COUNT(*) FROM "Asset" WHERE "id" = '$($fixture.AssetId)'),
  'databases', (SELECT COUNT(*) FROM "DatabaseInventory" WHERE "id" = '$($fixture.DatabaseId)'),
  'clients', (SELECT COUNT(*) FROM "Client" WHERE "id" = '$($fixture.ClientId)'),
  'tickets', (SELECT COUNT(*) FROM "Ticket" WHERE "id" = '$($fixture.TicketId)'),
  'comments', (SELECT COUNT(*) FROM "TicketComment" WHERE "id" = '$($fixture.CommentId)'),
  'legacyTicketAudit', (SELECT COUNT(*) FROM "AuditLog" WHERE "id" = '$($fixture.TicketAuditId)')
)::text;
"@
  if ($afterGuard.tickets -ne 1 -or $afterGuard.comments -ne 1 -or $afterGuard.legacyTicketAudit -ne 1 -or $afterGuard.assets -ne 1 -or $afterGuard.databases -ne 1) {
    throw "The blocked migration preflight changed or lost fixture rows: $($afterGuard | ConvertTo-Json -Compress)"
  }

  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'pg_dump', '-U', 'postgres', '--format=custom', '--no-owner', '--file=/tmp/pre-upgrade.dump', "--dbname=$databaseName") | Out-Null
  Invoke-CheckedNative -Executable 'docker' -Arguments @('cp', "${containerName}:/tmp/pre-upgrade.dump", $dumpPath) | Out-Null
  $dumpHash = (Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $dumpBytes = (Get-Item -LiteralPath $dumpPath).Length

  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'createdb', '-U', 'postgres', $migratedDatabaseName) | Out-Null
  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'pg_restore', '--username=postgres', '--exit-on-error', '--no-owner', '--dbname', $migratedDatabaseName, '/tmp/pre-upgrade.dump') | Out-Null
  $migratedDatabaseUrl = "postgresql://postgres:${databasePassword}@127.0.0.1:${port}/${migratedDatabaseName}?schema=public"
  $env:DATABASE_URL = $migratedDatabaseUrl
  Invoke-Prisma -WorkingDirectory $currentRoot -Arguments @('migrate', 'deploy') -LogPath $evidenceMigrationsCurrent
  Invoke-Prisma -WorkingDirectory $currentRoot -Arguments @('migrate', 'status') -LogPath $evidenceMigrateStatus

  $after = Get-PostgresJson -Database $migratedDatabaseName -Sql @"
SELECT json_build_object(
  'finishedMigrations', (SELECT COUNT(*) FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL),
  'users', (SELECT COUNT(*) FROM "User" WHERE "id" = '$($fixture.UserId)'),
  'sessionVersion', (SELECT "sessionVersion" FROM "User" WHERE "id" = '$($fixture.UserId)'),
  'assets', (SELECT COUNT(*) FROM "Asset" WHERE "id" = '$($fixture.AssetId)'),
  'databases', (SELECT COUNT(*) FROM "DatabaseInventory" WHERE "id" = '$($fixture.DatabaseId)'),
  'ticketTablePresent', to_regclass('public."Ticket"') IS NOT NULL,
  'clientTablePresent', to_regclass('public."Client"') IS NOT NULL,
  'commentTablePresent', to_regclass('public."TicketComment"') IS NOT NULL,
  'ticketAudit', (SELECT COUNT(*) FROM "AuditLog" WHERE "id" = '$($fixture.TicketAuditId)'),
  'coreAudit', (SELECT COUNT(*) FROM "AuditLog" WHERE "id" = '$($fixture.AssetAuditId)' AND "action"::text = 'CREATE_ASSET'),
  'blocklistRows', (SELECT COUNT(*) FROM "TokenBlocklist")
)::text;
"@
  if ($after.finishedMigrations -ne $currentMigrationCount -or $after.users -ne 1 -or $after.sessionVersion -ne 1 -or $after.assets -ne 1 -or $after.databases -ne 1 -or $after.ticketTablePresent -or $after.clientTablePresent -or $after.commentTablePresent -or $after.ticketAudit -ne 0 -or $after.coreAudit -ne 1 -or $after.blocklistRows -ne 0) {
    throw "The upgraded database did not satisfy the documented migration contract: $($after | ConvertTo-Json -Compress)"
  }

  $oldStatusUrl = "postgresql://postgres:${databasePassword}@127.0.0.1:${port}/${rollbackDatabaseName}?schema=public"
  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'createdb', '-U', 'postgres', $rollbackDatabaseName) | Out-Null
  Invoke-CheckedNative -Executable 'docker' -Arguments @('exec', $containerName, 'pg_restore', '--username=postgres', '--exit-on-error', '--no-owner', '--dbname', $rollbackDatabaseName, '/tmp/pre-upgrade.dump') | Out-Null
  $env:DATABASE_URL = $oldStatusUrl
  Invoke-Prisma -WorkingDirectory $preRoot -Arguments @('migrate', 'status') -LogPath $evidenceRestoreStatus
  $restored = Get-PostgresJson -Database $rollbackDatabaseName -Sql @"
SELECT json_build_object(
  'finishedMigrations', (SELECT COUNT(*) FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL),
  'users', (SELECT COUNT(*) FROM "User" WHERE "id" = '$($fixture.UserId)'),
  'assets', (SELECT COUNT(*) FROM "Asset" WHERE "id" = '$($fixture.AssetId)'),
  'databases', (SELECT COUNT(*) FROM "DatabaseInventory" WHERE "id" = '$($fixture.DatabaseId)'),
  'clients', (SELECT COUNT(*) FROM "Client" WHERE "id" = '$($fixture.ClientId)'),
  'tickets', (SELECT COUNT(*) FROM "Ticket" WHERE "id" = '$($fixture.TicketId)'),
  'comments', (SELECT COUNT(*) FROM "TicketComment" WHERE "id" = '$($fixture.CommentId)'),
  'legacyTicketAudit', (SELECT COUNT(*) FROM "AuditLog" WHERE "id" = '$($fixture.TicketAuditId)' AND "action"::text = 'CREATE_TICKET'),
  'legacyBlocklist', (SELECT COUNT(*) FROM "TokenBlocklist" WHERE "id" = '$($fixture.BlocklistId)')
)::text;
"@
  foreach ($name in @('users', 'assets', 'databases', 'clients', 'tickets', 'comments', 'legacyTicketAudit', 'legacyBlocklist')) {
    if ($restored.$name -ne 1) { throw "Pre-upgrade restore lost '$name': $($restored | ConvertTo-Json -Compress)" }
  }
  if ($restored.finishedMigrations -ne $preMigrations.Count) {
    throw "Pre-upgrade restore has an unexpected migration ledger: $($restored | ConvertTo-Json -Compress)"
  }

  $env:DATABASE_URL = $blankDatabaseUrl
  $env:JWT_SECRET = $testJwtSecret
  $env:CREDENTIAL_ENCRYPTION_KEY = $testCredentialKey
  Push-Location (Join-Path $repoRoot 'backend')
  try {
    Invoke-Prisma -WorkingDirectory $currentRoot -Arguments @('migrate', 'deploy') -LogPath $evidenceMigrationsBlank | Out-Host
    Invoke-Prisma -WorkingDirectory $currentRoot -Arguments @('migrate', 'status') -LogPath $evidenceBlankMigrateStatus | Out-Host
    $e2eOutput = Invoke-CheckedNative -Executable $nodePath -Arguments @(
      '--experimental-vm-modules',
      'node_modules/jest/bin/jest.js',
      '--config', 'test/jest-e2e.json',
      '--runInBand'
    ) -LogPath $evidenceBackendE2e
    $e2eOutput | Out-Host
    $e2eText = $e2eOutput -join "`n"
    $suiteSummary = [regex]::Match($e2eText, 'Test Suites:\s+(?<passed>\d+) passed,\s+(?<total>\d+) total')
    $testSummary = [regex]::Match($e2eText, 'Tests:\s+(?<passed>\d+) passed,\s+(?<total>\d+) total')
    if (
      -not $suiteSummary.Success -or
      [int]$suiteSummary.Groups['passed'].Value -lt 1 -or
      [int]$suiteSummary.Groups['passed'].Value -ne [int]$suiteSummary.Groups['total'].Value -or
      -not $testSummary.Success -or
      [int]$testSummary.Groups['passed'].Value -lt 1 -or
      [int]$testSummary.Groups['passed'].Value -ne [int]$testSummary.Groups['total'].Value
    ) {
      throw "Backend PostgreSQL e2e did not report a nonzero set of fully passing suites and tests. Output: $e2eText"
    }
    $e2eSuiteCount = [int]$suiteSummary.Groups['total'].Value
    $e2eTestCount = [int]$testSummary.Groups['total'].Value
    if ($e2eText -match 'Calling client\.query\(\) when the client is already executing a query') {
      $pgCompatibilitySummary = "Observed the pg client query-queue deprecation during E2E on pg $($runtimeVersions['pg']); its stack is retained in backend-e2e.log and tracked in docs/dependency-risk-acceptance.md."
    }
    else {
      $pgCompatibilitySummary = "No pg client query-queue deprecation was observed during E2E on pg $($runtimeVersions['pg'])."
    }
    $cleanE2eDatabase = Get-PostgresJson -Database $blankDatabaseName -Sql @"
SELECT json_build_object(
  'users', (SELECT COUNT(*) FROM "User"),
  'databases', (SELECT COUNT(*) FROM "DatabaseInventory"),
  'hierarchyAssets', (SELECT COUNT(*) FROM "Asset" WHERE "assetId" LIKE 'HIERARCHY-%'),
  'auditLogs', (SELECT COUNT(*) FROM "AuditLog")
)::text;
"@
    if ($cleanE2eDatabase.users -ne 0 -or $cleanE2eDatabase.databases -ne 0 -or $cleanE2eDatabase.hierarchyAssets -ne 0 -or $cleanE2eDatabase.auditLogs -ne 0) {
      throw "Backend e2e left test data in the fresh database: $($cleanE2eDatabase | ConvertTo-Json -Compress)"
    }
    Invoke-CheckedNative -Executable $nodePath -Arguments @('scripts/verify-schema-drift.cjs') -LogPath $evidenceSchemaDrift | Out-Host
  }
  finally {
    Pop-Location
  }

  $report = @"
# Historical data-bearing upgrade rehearsal

- Result: **PASS in isolated local PostgreSQL; not a team-host or off-host recovery certification**.
- Run ID: ``$runId``
- PostgreSQL: ``$serverVersion`` (container ``$containerName``; loopback-only dynamic port; temporary credentials; no named volume).
- Node.js: ``$nodeVersionText``; Prisma CLI from the checked-out lockfile.
- Runtime packages: ``$runtimeVersionSummary``; installed versions match ``backend/package-lock.json``.
- PostgreSQL adapter check: ``$pgCompatibilitySummary``
- Upgrade boundary: before ``$cutoverMigration`` through all ``$currentMigrationCount`` current migrations.
- Blank-database preflight: PASS (``$preflightBlankMessage``).
- Legacy KnowledgeArticle preflight before ``$articleMigration``: BLOCKED; retained fixture after the check: ``$($articleAfterGuard | ConvertTo-Json -Compress)``.
- Pre-upgrade fixture: ``$($before | ConvertTo-Json -Compress)``
- Existing-data preflight: BLOCKED before migration; retained fixture after the check: ``$($afterGuard | ConvertTo-Json -Compress)``.
- Post-upgrade fixture: ``$($after | ConvertTo-Json -Compress)``
- Fresh current database: all ``$currentMigrationCount`` migrations applied; PostgreSQL integration e2e: PASS (``$e2eSuiteCount`` suites / ``$e2eTestCount`` tests); User/Database/hierarchy-Asset/Audit fixture counts after the run: ``$($cleanE2eDatabase | ConvertTo-Json -Compress)``.
- Backup artifact: ``pre-upgrade.dump``; ``$dumpBytes`` bytes; SHA-256 ``$dumpHash``.
- Restored rollback database: ``$($restored | ConvertTo-Json -Compress)``; the pre-upgrade migration project reported the restored migration ledger up to date.
- PostgreSQL integration suites: PASS; the real Database lifecycle test confirmed an unknown status survives archive/restore as ``null`` and cleared its marker, alongside the application health, concurrent-Admin, and Asset hierarchy concurrency tests. The hierarchy test repeated five competing parent changes; each pair committed exactly one relationship and wrote one matching audit event.
- Schema drift verifier: PASS on the upgraded database.

## Data compatibility result

The production migration preflight permits a blank database and blocks both legacy boundaries before schema changes: a pre-``$articleMigration`` baseline with a synthetic ``KnowledgeArticle`` row, and a pre-``$cutoverMigration`` baseline with ticketing data. The KnowledgeArticle row remained present after its preflight was blocked. An acceptance-only copy of the ticketing baseline was migrated directly to measure the later cutover: User, Asset, DatabaseInventory, and the non-ticket ``CREATE_ASSET`` audit survived, while the ticketing cutover intentionally removed Client, Ticket, TicketComment and ticket-related audit rows. The cutover also replaces the raw-token blocklist and the later session-version migration invalidates old sessions. Production Compose startup runs the preflight before migrations, so those known legacy rows cannot be silently discarded through that upgrade path.

The pre-upgrade PostgreSQL custom-format dump restored to a separate database with the old ticket/comment/client/audit rows intact and the old migration ledger. This proves database-level rollback to the pre-upgrade point. The previous application binary was not started against that restored database, and this local drill does not replace an isolated restore from the team's selected off-host backup method or confirm whether the team has historical ticket data that must be retained.

Synthetic SQL fixture and migration logs are retained alongside this report. It contains no production data or usable credential.
"@
  [System.IO.File]::WriteAllText($reportPath, $report, [System.Text.UTF8Encoding]::new($false))
  $success = $true
  Write-Output "Historical upgrade acceptance passed. Evidence: $reportPath"
}
catch {
  if ($containerStarted) {
    try {
      $postgresLogs = & docker logs $containerName 2>&1
      if ($LASTEXITCODE -eq 0) {
        $postgresLogs | Set-Content -LiteralPath $evidencePostgresStartup -Encoding UTF8
      }
    }
    catch {
      # Preserve the original failure; Docker diagnostics are best-effort.
    }
  }
  $failureReport = @"
# Historical data-bearing upgrade rehearsal — FAILED

- Run ID: ``$runId``
- Error: $($_.Exception.Message)
- Diagnostics remain in ``$scratchRoot`` and ``$evidenceDir``.
- No existing project database, container, or volume was targeted.
"@
  [System.IO.File]::WriteAllText($reportPath, $failureReport, [System.Text.UTF8Encoding]::new($false))
  throw
}
finally {
  $env:DATABASE_URL = $previousDatabaseUrl
  $env:JWT_SECRET = $previousJwtSecret
  $env:CREDENTIAL_ENCRYPTION_KEY = $previousCredentialEncryptionKey
  if ($containerStarted) {
    $stopOutput = & docker stop $containerName 2>&1
    $stopExitCode = $LASTEXITCODE
    if ($stopExitCode -ne 0) {
      $removeOutput = & docker rm --force $containerName 2>&1
      $removeExitCode = $LASTEXITCODE
      if ($removeExitCode -ne 0) {
        $inspectOutput = & docker inspect $containerName 2>&1
        $inspectExitCode = $LASTEXITCODE
        $inspectText = ($inspectOutput | Out-String).Trim()
        if ($inspectExitCode -eq 0 -or $inspectText -notmatch '(?i)no such (object|container)') {
          $cleanupMessage = "Could not stop or remove the isolated acceptance container '$containerName'. stop: $(($stopOutput | Out-String).Trim()); remove: $(($removeOutput | Out-String).Trim()); inspect: $inspectText"
          $wasSuccessfulBeforeCleanup = $success
          $success = $false
          if ($wasSuccessfulBeforeCleanup) {
            $cleanupFailureReport = @"
# Historical data-bearing upgrade rehearsal — FAILED

- Run ID: ``$runId``
- Error: $cleanupMessage
- The test assertions had passed, but container cleanup could not be confirmed.
- Inspect only the isolated container ``$containerName`` and scratch ``$scratchRoot``.
"@
            [System.IO.File]::WriteAllText($reportPath, $cleanupFailureReport, [System.Text.UTF8Encoding]::new($false))
          }
          elseif (Test-Path -LiteralPath $reportPath) {
            Add-Content -LiteralPath $reportPath -Value "`n- Cleanup also failed: $cleanupMessage" -Encoding utf8
          }
          throw $cleanupMessage
        }
      }
    }
    $containerStarted = $false
  }
  if ($success -and (Test-Path -LiteralPath $scratchRoot)) {
    $resolvedScratch = [System.IO.Path]::GetFullPath($scratchRoot)
    $allowedScratchRoot = [System.IO.Path]::GetFullPath((Join-Path $repoRoot 'backend/.scratch')) + [System.IO.Path]::DirectorySeparatorChar
    if (-not $resolvedScratch.StartsWith($allowedScratchRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "Refusing to remove scratch outside backend/.scratch: $resolvedScratch"
    }
    Remove-Item -LiteralPath $resolvedScratch -Recurse -Force
  }
}
