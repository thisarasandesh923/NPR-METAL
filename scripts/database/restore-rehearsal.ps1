<#
.SYNOPSIS
  Rehearses an atomic PostgreSQL database restore (pg_restore --single-transaction) into an empty isolated local DB.
.DESCRIPTION
  Enforces strict pre-restore integrity and destination isolation:
  - Requires a valid companion .sha256.json manifest matching archiveFileName, sizeBytes,
    SHA-256 checksum, and pg_restore --list TOC readability BEFORE connecting or restoring.
  - Rejects inherited libpq redirection variables (PGHOSTADDR, PGSERVICE, PGSERVICEFILE,
    PGOPTIONS, PGPASSFILE, etc.) and runs psql with -X (no user startup config).
  - Separates ProductionRehearsal (`npr_restore_rehearsal_db`) from SyntheticTest
    (`npr_synth_rehearsal_<hex>`) and rejects remote/Supabase/test/system targets.
  - Strictly enforces inet_server_port() = 55432 unless -AllowContainerPortMapping is passed.
  - Rejects non-empty destinations (tables, views, sequences, functions, custom types).
  - Uses pg_restore --single-transaction --no-owner --no-privileges --exit-on-error (no --clean).
  - Computes exact decimal/string reconciliation across invoices, ledger, payments, adjustments,
    credit notes, customers, payroll, advances, expenses, materials, and audit records.
#>

param(
  [Parameter(Mandatory = $true)]
  [string]$DumpFilePath,

  [Parameter(Mandatory = $true)]
  [string]$TargetDatabaseUrl,

  [ValidateSet("ProductionRehearsal", "SyntheticTest")]
  [string]$RehearsalScope = "ProductionRehearsal",

  [string]$ExpectedSnapshotPath = "",

  [switch]$AllowContainerPortMapping,

  [string]$PsqlPath = "psql",

  [string]$PgRestorePath = "pg_restore"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ProductionRehearsalDbName = "npr_restore_rehearsal_db"
$SyntheticRehearsalDbRegex = '^npr_synth_rehearsal_[0-9a-f]{8,}$'
$ForbiddenDbNames = @(
  "postgres",
  "template0",
  "template1",
  "npr_test_db",
  "npr_lock_test_db",
  "npr_upgrade016_test_db",
  "npr_local_demo"
)

$ForbiddenInheritedLibpqVars = @(
  "PGHOSTADDR",
  "PGSERVICE",
  "PGSERVICEFILE",
  "PGSYSCONFDIR",
  "PGOPTIONS",
  "PGPASSFILE",
  "PGTARGETSESSIONATTRS"
)

$AllScopedLibpqVars = @(
  "PGHOST",
  "PGPORT",
  "PGDATABASE",
  "PGUSER",
  "PGPASSWORD",
  "PGSSLMODE",
  "PGSSLROOTCERT",
  "PGHOSTADDR",
  "PGSERVICE",
  "PGSERVICEFILE",
  "PGSYSCONFDIR",
  "PGOPTIONS",
  "PGPASSFILE",
  "PGREQUIRESSL",
  "PGSSLKEY",
  "PGSSLCERT",
  "PGSSLCRL",
  "PGTARGETSESSIONATTRS"
)

function Assert-NoInheritedLibpqOverride {
  foreach ($varName in $ForbiddenInheritedLibpqVars) {
    $val = [System.Environment]::GetEnvironmentVariable($varName)
    if (-not [string]::IsNullOrWhiteSpace($val)) {
      throw "SAFETY ABORT: Inherited libpq environment variable '$varName' is set and could override destination validation. Clear it before running restore-rehearsal.ps1."
    }
  }
}

function ConvertFrom-ApprovedRestoreTargetUrl {
  param(
    [string]$RawUrl,
    [string]$Scope
  )

  if ([string]::IsNullOrWhiteSpace($RawUrl)) {
    throw "SAFETY ABORT: TargetDatabaseUrl is required."
  }

  $trimmed = $RawUrl.Trim()
  if ($trimmed.ToLowerInvariant().Contains("supabase")) {
    throw "SAFETY ABORT: TargetDatabaseUrl references Supabase. Refusing restore."
  }

  [System.Uri]$uri = $null
  if (-not [System.Uri]::TryCreate($trimmed, [System.UriKind]::Absolute, [ref]$uri)) {
    throw "SAFETY ABORT: TargetDatabaseUrl is not a valid PostgreSQL connection URI."
  }

  $scheme = $uri.Scheme.ToLowerInvariant()
  if ($scheme -ne "postgres" -and $scheme -ne "postgresql") {
    throw "SAFETY ABORT: Unsupported protocol '$scheme' in TargetDatabaseUrl."
  }

  if (-not [string]::IsNullOrEmpty($uri.Query)) {
    throw "SAFETY ABORT: Query parameter overrides are not permitted in TargetDatabaseUrl."
  }

  if (-not [string]::IsNullOrEmpty($uri.Fragment)) {
    throw "SAFETY ABORT: URI fragments are not permitted in TargetDatabaseUrl."
  }

  $hostLower = $uri.Host.ToLowerInvariant()
  if ($hostLower -ne "127.0.0.1" -and $hostLower -ne "localhost") {
    throw "SAFETY ABORT: Target host '$($uri.Host)' must be an approved local loopback host (127.0.0.1 or localhost)."
  }

  $approvedPorts = @(55432)
  if (-not [string]::IsNullOrWhiteSpace($env:NPR_TEST_APPROVED_PORT)) {
    $approvedPorts += [int]$env:NPR_TEST_APPROVED_PORT.Trim()
  }
  if ($uri.Port -notin $approvedPorts) {
    throw "SAFETY ABORT: Target port '$($uri.Port)' must be isolated rehearsal port ($($approvedPorts -join ', '))."
  }

  $dbName = [System.Uri]::UnescapeDataString($uri.AbsolutePath.TrimStart('/'))
  if ([string]::IsNullOrWhiteSpace($dbName) -or $dbName.Contains('/')) {
    throw "SAFETY ABORT: TargetDatabaseUrl must specify a single explicit database name."
  }

  $dbLower = $dbName.ToLowerInvariant()
  if ($ForbiddenDbNames -contains $dbLower) {
    throw "SAFETY ABORT: Target database '$dbName' is forbidden as a restore target."
  }

  if ($Scope -eq "ProductionRehearsal") {
    if ($dbLower -ne $ProductionRehearsalDbName) {
      throw "SAFETY ABORT: ProductionRehearsal scope allows ONLY '$ProductionRehearsalDbName' (got '$dbName')."
    }
  }
  elseif ($Scope -eq "SyntheticTest") {
    if ($dbLower -eq $ProductionRehearsalDbName -or $dbLower.StartsWith("npr_restore_rehearsal")) {
      throw "SAFETY ABORT: SyntheticTest scope is strictly prohibited from targeting production rehearsal database '$dbName'."
    }
    if ($dbLower -notmatch $SyntheticRehearsalDbRegex) {
      throw "SAFETY ABORT: SyntheticTest database '$dbName' must match unique isolated pattern '$SyntheticRehearsalDbRegex'."
    }
  }
  else {
    throw "SAFETY ABORT: Unsupported RehearsalScope '$Scope'."
  }

  $userInfo = $uri.UserInfo
  if ([string]::IsNullOrWhiteSpace($userInfo)) {
    throw "SAFETY ABORT: TargetDatabaseUrl must include credentials."
  }
  $colonIdx = $userInfo.IndexOf(':')
  if ($colonIdx -lt 0) {
    $rawUser = $userInfo
    $rawPassword = ""
  }
  else {
    $rawUser = $userInfo.Substring(0, $colonIdx)
    $rawPassword = $userInfo.Substring($colonIdx + 1)
  }

  $username = [System.Uri]::UnescapeDataString($rawUser)
  $password = [System.Uri]::UnescapeDataString($rawPassword)
  if ([string]::IsNullOrWhiteSpace($username) -or $username.ToLowerInvariant().StartsWith("npr_app_user")) {
    throw "SAFETY ABORT: Restore target must use a privileged local rehearsal user, not npr_app_user."
  }

  return @{
    Host     = $uri.Host
    Port     = [string]$uri.Port
    Database = $dbName
    User     = $username
    Password = $password
  }
}

function Test-IsWholeNumber {
  param($Value)
  return ($Value -is [byte] -or $Value -is [int16] -or $Value -is [int32] -or $Value -is [int64] -or $Value -is [uint16] -or $Value -is [uint32] -or $Value -is [uint64])
}

$RequiredReconciliationCountKeys = @(
  "publicTables",
  "appliedMigrations",
  "issuedInvoicesCount",
  "draftInvoicesCount",
  "cancelledInvoicesCount",
  "ledgerIssuedCount",
  "paymentsCount",
  "paymentAdjustmentsCount",
  "creditNotesCount",
  "customersCount",
  "payrollPeriodsCount",
  "payrollEntriesCount",
  "salaryPaymentsCount",
  "salaryAdjustmentsCount",
  "workerAdvancesCount",
  "operationalExpensesCount",
  "materialsCount",
  "activeMaterialsCount",
  "inactiveMaterialsCount",
  "materialPriceHistoryCount",
  "materialVehiclePriceHistoryCount",
  "auditLogsCount"
)

$RequiredReconciliationMoneyKeys = @(
  "issuedGrandTotalSum",
  "cancelledGrandTotalSum",
  "effectiveGrandTotal",
  "totalCredited",
  "effectivePaid",
  "balanceDue",
  "refundDueToCustomer",
  "paymentsSum",
  "paymentAdjustmentsSum",
  "creditNotesSum",
  "payrollGrossPaySum",
  "payrollNetPayableSum",
  "salaryPaymentsSum",
  "salaryAdjustmentsDeltaSum",
  "workerAdvancesSum",
  "operationalExpensesSum"
)

$RequiredReconciliationKeys = @(
  $RequiredReconciliationCountKeys +
  @("latestMigration", "canonical6x9") +
  $RequiredReconciliationMoneyKeys
)

$Canonical6x9ItemKeys = @(
  "id",
  "code",
  "isActive",
  "version",
  "currentUnitPrice",
  "vehicleCategory",
  "pricePerFt3"
)

function Assert-ValidReconciliationSnapshot {
  param(
    [Parameter(Mandatory = $true)]
    $SnapshotObj,
    [Parameter(Mandatory = $true)]
    [string]$SourceLabel
  )

  if ($null -eq $SnapshotObj -or -not ($SnapshotObj -is [PSCustomObject])) {
    throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) must be a JSON object."
  }

  $actualProps = @($SnapshotObj.PSObject.Properties.Name)
  $missingKeys = @($RequiredReconciliationKeys | Where-Object { $actualProps -notcontains $_ })
  if ($missingKeys.Count -gt 0) {
    throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) is incomplete; missing required keys: $($missingKeys -join ', ')."
  }

  $extraKeys = @($actualProps | Where-Object { $RequiredReconciliationKeys -notcontains $_ })
  if ($extraKeys.Count -gt 0) {
    throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) contains unexpected keys: $($extraKeys -join ', ')."
  }

  foreach ($k in $RequiredReconciliationCountKeys) {
    $val = $SnapshotObj.$k
    if (-not (Test-IsWholeNumber $val) -or [int64]$val -lt 0) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) field '$k' must be a non-negative integer."
    }
  }

  if (-not ($SnapshotObj.latestMigration -is [string]) -or [string]::IsNullOrWhiteSpace($SnapshotObj.latestMigration)) {
    throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) field 'latestMigration' must be a non-empty string."
  }

  foreach ($k in $RequiredReconciliationMoneyKeys) {
    $val = $SnapshotObj.$k
    if (-not ($val -is [string]) -or $val -notmatch '^-?\d+\.\d{2}$') {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) field '$k' must be an exact two-decimal string (got '$val')."
    }
  }

  $c6x9Raw = $SnapshotObj.canonical6x9
  if ($null -eq $c6x9Raw -or -not ($c6x9Raw -is [System.Array])) {
    throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) field 'canonical6x9' must be a non-empty JSON array."
  }
  $c6x9Items = @($c6x9Raw)
  if ($c6x9Items.Count -lt 1) {
    throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) field 'canonical6x9' must contain at least one canonical 6X9 entry."
  }

  foreach ($item in $c6x9Items) {
    if ($null -eq $item -or -not ($item -is [PSCustomObject])) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) field 'canonical6x9' entries must be JSON objects."
    }
    $itemProps = @($item.PSObject.Properties.Name)
    $missingItemKeys = @($Canonical6x9ItemKeys | Where-Object { $itemProps -notcontains $_ })
    $extraItemKeys = @($itemProps | Where-Object { $Canonical6x9ItemKeys -notcontains $_ })
    if ($missingItemKeys.Count -gt 0 -or $extraItemKeys.Count -gt 0) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) canonical6x9 entry has invalid schema keys."
    }
    if (-not (Test-IsWholeNumber $item.id) -or [int64]$item.id -le 0) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) canonical6x9.id must be a positive integer."
    }
    if (-not ($item.code -is [string]) -or [string]::IsNullOrWhiteSpace($item.code)) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) canonical6x9.code must be a non-empty string."
    }
    if (-not ($item.isActive -is [bool])) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) canonical6x9.isActive must be a boolean."
    }
    if (-not (Test-IsWholeNumber $item.version) -or [int64]$item.version -le 0) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) canonical6x9.version must be a positive integer."
    }
    if (-not ($item.currentUnitPrice -is [string]) -or $item.currentUnitPrice -notmatch '^-?\d+\.\d{2}$') {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) canonical6x9.currentUnitPrice must be a two-decimal string."
    }
    if ($null -ne $item.vehicleCategory -and -not ($item.vehicleCategory -is [string])) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) canonical6x9.vehicleCategory must be a string or null."
    }
    if ($null -ne $item.pricePerFt3 -and (-not ($item.pricePerFt3 -is [string]) -or $item.pricePerFt3 -notmatch '^-?\d+\.\d{2}$')) {
      throw "SAFETY ABORT: Reconciliation snapshot ($SourceLabel) canonical6x9.pricePerFt3 must be a two-decimal string or null."
    }
  }
}

function Compare-ExactJsonValue {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path,
    $Expected,
    $Actual,
    [System.Collections.Generic.List[string]]$Differences
  )

  if ($null -eq $Expected -and $null -eq $Actual) {
    return
  }
  if ($null -eq $Expected -or $null -eq $Actual) {
    $Differences.Add("${Path}: expected=$($Expected | ConvertTo-Json -Compress) actual=$($Actual | ConvertTo-Json -Compress)")
    return
  }

  if ($Expected -is [System.Array] -or $Actual -is [System.Array]) {
    if (-not ($Expected -is [System.Array] -and $Actual -is [System.Array])) {
      $Differences.Add("${Path}: mismatched array/non-array types")
      return
    }
    $expArr = @($Expected)
    $actArr = @($Actual)
    if ($expArr.Count -ne $actArr.Count) {
      $Differences.Add("${Path}.length: expected=$($expArr.Count) actual=$($actArr.Count)")
      return
    }
    for ($i = 0; $i -lt $expArr.Count; $i++) {
      Compare-ExactJsonValue -Path "${Path}[$i]" -Expected $expArr[$i] -Actual $actArr[$i] -Differences $Differences
    }
    return
  }

  if ($Expected -is [PSCustomObject] -or $Actual -is [PSCustomObject]) {
    if (-not ($Expected -is [PSCustomObject] -and $Actual -is [PSCustomObject])) {
      $Differences.Add("${Path}: mismatched object types")
      return
    }
    $expProps = @($Expected.PSObject.Properties.Name)
    $actProps = @($Actual.PSObject.Properties.Name)
    $allKeys = @($expProps + $actProps | Select-Object -Unique)
    foreach ($k in $allKeys) {
      $hasExp = $expProps -contains $k
      $hasAct = $actProps -contains $k
      if (-not $hasExp -or -not $hasAct) {
        $Differences.Add("${Path}.${k}: missing key (inExpected=$hasExp, inActual=$hasAct)")
        continue
      }
      Compare-ExactJsonValue -Path "${Path}.${k}" -Expected $Expected.$k -Actual $Actual.$k -Differences $Differences
    }
    return
  }

  $expIsBool = $Expected -is [bool]
  $actIsBool = $Actual -is [bool]
  $expIsInt = Test-IsWholeNumber $Expected
  $actIsInt = Test-IsWholeNumber $Actual
  $expIsStr = $Expected -is [string]
  $actIsStr = $Actual -is [string]
  if (($expIsBool -ne $actIsBool) -or ($expIsInt -ne $actIsInt) -or ($expIsStr -ne $actIsStr)) {
    $Differences.Add("${Path}: mismatched scalar types (expectedType=$($Expected.GetType().Name), actualType=$($Actual.GetType().Name))")
    return
  }

  if ($expIsInt) {
    if ([int64]$Expected -ne [int64]$Actual) {
      $Differences.Add("${Path}: expected='$([int64]$Expected)' actual='$([int64]$Actual)'")
    }
    return
  }

  if ($expIsBool) {
    if ([bool]$Expected -ne [bool]$Actual) {
      $Differences.Add("${Path}: expected='$([bool]$Expected)' actual='$([bool]$Actual)'")
    }
    return
  }

  $expStr = [string]$Expected
  $actStr = [string]$Actual
  if ($expStr -cne $actStr) {
    $Differences.Add("${Path}: expected='$expStr' actual='$actStr'")
  }
}

if (-not (Test-Path -LiteralPath $DumpFilePath -PathType Leaf)) {
  throw "Backup archive does not exist: $DumpFilePath"
}

Assert-NoInheritedLibpqOverride

$resolvedDumpPath = [System.IO.Path]::GetFullPath($DumpFilePath)
$target = ConvertFrom-ApprovedRestoreTargetUrl -RawUrl $TargetDatabaseUrl -Scope $RehearsalScope

$null = Get-Command $PsqlPath -ErrorAction Stop
$null = Get-Command $PgRestorePath -ErrorAction Stop

# F04: Mandatory SHA-256 manifest verification BEFORE any database connection or restore
$manifestPath = "$resolvedDumpPath.sha256.json"
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
  throw "SAFETY ABORT: Mandatory SHA-256 checksum manifest is missing: '$manifestPath'. Refusing unverified restore."
}

$manifestRaw = Get-Content -LiteralPath $manifestPath -Raw
if ([string]::IsNullOrWhiteSpace($manifestRaw)) {
  throw "SAFETY ABORT: Companion checksum manifest '$manifestPath' is empty."
}

try {
  $manifest = $manifestRaw | ConvertFrom-Json
}
catch {
  throw "SAFETY ABORT: Companion checksum manifest '$manifestPath' is malformed JSON."
}

$dumpItem = Get-Item -LiteralPath $resolvedDumpPath
$actualSha256 = (Get-FileHash -LiteralPath $resolvedDumpPath -Algorithm SHA256).Hash.ToLowerInvariant()

if (-not ($manifest.PSObject.Properties.Name -contains "sha256") -or [string]::IsNullOrWhiteSpace([string]$manifest.sha256)) {
  throw "SAFETY ABORT: Checksum manifest '$manifestPath' is missing required 'sha256' field."
}
$expectedSha = ([string]$manifest.sha256).Trim().ToLowerInvariant()
if ($expectedSha -notmatch '^[0-9a-f]{64}$') {
  throw "SAFETY ABORT: Checksum manifest '$manifestPath' has invalid SHA-256 format '$expectedSha'."
}
if ($expectedSha -ne $actualSha256) {
  throw "SAFETY ABORT: Archive SHA-256 checksum mismatch! Expected '$expectedSha', got '$actualSha256'."
}

if (-not ($manifest.PSObject.Properties.Name -contains "archiveFileName") -or -not ($manifest.archiveFileName -is [string]) -or $manifest.archiveFileName -ne $dumpItem.Name) {
  throw "SAFETY ABORT: Archive filename mismatch against manifest (expected '$($manifest.archiveFileName)', actual '$($dumpItem.Name)')."
}
if (-not ($manifest.PSObject.Properties.Name -contains "sizeBytes") -or -not (Test-IsWholeNumber $manifest.sizeBytes) -or ([int64]$manifest.sizeBytes -le 0) -or ([int64]$manifest.sizeBytes -ne [int64]$dumpItem.Length)) {
  throw "SAFETY ABORT: Archive sizeBytes mismatch against manifest (expected '$($manifest.sizeBytes)', actual '$($dumpItem.Length)')."
}
if (-not ($manifest.PSObject.Properties.Name -contains "tocEntryCount") -or -not (Test-IsWholeNumber $manifest.tocEntryCount) -or ([int64]$manifest.tocEntryCount -le 0)) {
  throw "SAFETY ABORT: Checksum manifest '$manifestPath' is missing a valid positive integer 'tocEntryCount' field."
}

$prevListEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
  $tocOut = & $PgRestorePath "--list" $resolvedDumpPath 2>&1
  $tocExit = $LASTEXITCODE
}
finally {
  $ErrorActionPreference = $prevListEap
}
if ($tocExit -ne 0) {
  throw "Archive integrity check (pg_restore --list) failed with exit code $tocExit."
}
$tocCount = @($tocOut | Where-Object { $_ -and -not $_.ToString().StartsWith(";") }).Count
if ($tocCount -le 0) {
  throw "Archive contains zero restorable objects: $resolvedDumpPath"
}
if ([int64]$manifest.tocEntryCount -ne [int64]$tocCount) {
  throw "SAFETY ABORT: Archive TOC entry count mismatch against manifest (expected '$($manifest.tocEntryCount)', actual '$tocCount')."
}

$expectedSnapshotObj = $null
if ($RehearsalScope -eq "ProductionRehearsal" -and [string]::IsNullOrWhiteSpace($ExpectedSnapshotPath)) {
  throw "SAFETY ABORT: ProductionRehearsal scope requires a complete verified -ExpectedSnapshotPath for financial reconciliation."
}
if (-not [string]::IsNullOrWhiteSpace($ExpectedSnapshotPath)) {
  if (-not (Test-Path -LiteralPath $ExpectedSnapshotPath -PathType Leaf)) {
    throw "SAFETY ABORT: ExpectedSnapshotPath does not exist: '$ExpectedSnapshotPath'."
  }
  $snapRaw = Get-Content -LiteralPath $ExpectedSnapshotPath -Raw
  if ([string]::IsNullOrWhiteSpace($snapRaw)) {
    throw "SAFETY ABORT: ExpectedSnapshotPath '$ExpectedSnapshotPath' is empty."
  }
  try {
    $expectedSnapshotObj = $snapRaw | ConvertFrom-Json
  }
  catch {
    throw "SAFETY ABORT: ExpectedSnapshotPath '$ExpectedSnapshotPath' is malformed JSON."
  }
  Assert-ValidReconciliationSnapshot -SnapshotObj $expectedSnapshotObj -SourceLabel $ExpectedSnapshotPath
}

Write-Output "Archive integrity verified cleanly (SHA-256=$actualSha256, size=$($dumpItem.Length) bytes, TOC=$tocCount)."
Write-Output "Starting NPR Metal Crusher Isolated Restore Rehearsal ($RehearsalScope)..."
Write-Output "Target Metadata : $($target.Host):$($target.Port)/$($target.Database) (user=$($target.User))"

$savedEnv = @{}
foreach ($varName in $AllScopedLibpqVars) {
  $savedEnv[$varName] = [System.Environment]::GetEnvironmentVariable($varName)
}

try {
  foreach ($varName in $AllScopedLibpqVars) {
    Remove-Item "Env:$varName" -ErrorAction SilentlyContinue
  }

  $env:PGHOST = $target.Host
  $env:PGPORT = $target.Port
  $env:PGDATABASE = $target.Database
  $env:PGUSER = $target.User
  $env:PGPASSWORD = $target.Password

  # 1. Verify live session identity and refuse ANY existing user-schema objects (tables, views, sequences, functions, types)
  $idSql = @"
SELECT
  current_database() || '|' ||
  COALESCE(inet_server_addr()::text, '') || '|' ||
  inet_server_port()::text || '|' ||
  (
    (SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
       AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')) +
    (SELECT COUNT(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')) +
    (SELECT COUNT(*) FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
       AND t.typtype IN ('c', 'd', 'e'))
  )::text;
"@

  $identityOut = ($idSql | & $PsqlPath "-X" "-v" "ON_ERROR_STOP=1" "-t" "-A" "-f" "-") | Out-String
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to inspect target rehearsal database via psql (exit $LASTEXITCODE)."
  }

  $idLine = ($identityOut -split "`r?`n" | Where-Object { $_.Trim() -ne "" } | Select-Object -Last 1)
  $parts = if ($idLine) { $idLine.Trim().Split('|') } else { @() }
  if ($parts.Length -lt 4) {
    throw "Unexpected target inspection output from psql: '$identityOut'"
  }
  $liveDb = $parts[0]
  $liveAddr = $parts[1]
  $livePort = $parts[2]
  $existingObjects = [int]$parts[3]

  if ($liveDb -ne $target.Database) {
    throw "SAFETY ABORT: Connected DB '$liveDb' does not match target '$($target.Database)'."
  }
  if (-not $AllowContainerPortMapping) {
    if (-not [string]::IsNullOrEmpty($liveAddr) -and -not $liveAddr.StartsWith("127.0.0.1") -and -not $liveAddr.StartsWith("::1")) {
      throw "SAFETY ABORT: Live server address '$liveAddr' is not loopback."
    }
    $approvedPortStrs = @("55432")
    if (-not [string]::IsNullOrWhiteSpace($env:NPR_TEST_APPROVED_PORT)) {
      $approvedPortStrs += $env:NPR_TEST_APPROVED_PORT.Trim()
    }
    if ($livePort -notin $approvedPortStrs) {
      throw "SAFETY ABORT: Live server port '$livePort' is not strict rehearsal port ($($approvedPortStrs -join ', ')) (pass -AllowContainerPortMapping only for verified Docker 55432->5432 container mapping)."
    }
  }
  else {
    # Even when container port mapping is explicitly authorized, allow only 55432 or mapped 5432 on loopback/private container interface
    if ($livePort -ne "55432" -and $livePort -ne "5432") {
      throw "SAFETY ABORT: Live server port '$livePort' is not an isolated rehearsal port (expected 55432 or mapped 5432)."
    }
  }

  if ($existingObjects -gt 0) {
    throw "SAFETY ABORT: Target database '$liveDb' is NOT empty ($existingObjects existing schema objects). Create a fresh empty '$($target.Database)' database instead of overwriting existing data."
  }

  # 2. Restore archive atomically inside a single transaction (--single-transaction --exit-on-error)
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $PgRestorePath "--single-transaction" "--no-owner" "--no-privileges" "--exit-on-error" "-d" $target.Database $resolvedDumpPath
    $restoreExit = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $prevEap
  }
  if ($restoreExit -ne 0) {
    throw "pg_restore failed with exit code $restoreExit (single-transaction rolled back atomically)."
  }

  # 3. Verify comprehensive exact-decimal schema & financial reconciliation (REPEATABLE READ READ ONLY, psql -X)
  # Query required tables directly without fabricated fallback defaults so missing tables fail loudly.
  $reconSql = @"
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT json_build_object(
  'publicTables', (SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public'),
  'appliedMigrations', (SELECT COUNT(*) FROM public.pgmigrations),
  'latestMigration', (SELECT name FROM public.pgmigrations ORDER BY id DESC LIMIT 1),
  'issuedInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'ISSUED'),
  'draftInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'DRAFT'),
  'cancelledInvoicesCount', (SELECT COUNT(*) FROM public.invoices WHERE status = 'CANCELLED'),
  'issuedGrandTotalSum', (SELECT COALESCE(SUM(grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoices WHERE status = 'ISSUED'),
  'cancelledGrandTotalSum', (SELECT COALESCE(SUM(grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoices WHERE status = 'CANCELLED'),
  'ledgerIssuedCount', (SELECT COUNT(*) FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
  'effectiveGrandTotal', (SELECT COALESCE(SUM(effective_grand_total), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
  'totalCredited', (SELECT COALESCE(SUM(total_credited), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
  'effectivePaid', (SELECT COALESCE(SUM(effective_paid), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
  'balanceDue', (SELECT COALESCE(SUM(balance_due), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
  'refundDueToCustomer', (SELECT COALESCE(SUM(refund_due_to_customer), 0.00)::NUMERIC(12,2)::text FROM public.invoice_ledger_view WHERE invoice_status = 'ISSUED'),
  'paymentsCount', (SELECT COUNT(*) FROM public.payments),
  'paymentsSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.payments),
  'paymentAdjustmentsCount', (SELECT COUNT(*) FROM public.payment_adjustments),
  'paymentAdjustmentsSum', (SELECT COALESCE(SUM(adjustment_amount), 0.00)::NUMERIC(12,2)::text FROM public.payment_adjustments),
  'creditNotesCount', (SELECT COUNT(*) FROM public.credit_notes),
  'creditNotesSum', (SELECT COALESCE(SUM(credit_amount), 0.00)::NUMERIC(12,2)::text FROM public.credit_notes),
  'customersCount', (SELECT COUNT(*) FROM public.customers),
  'payrollPeriodsCount', (SELECT COUNT(*) FROM public.payroll_periods),
  'payrollEntriesCount', (SELECT COUNT(*) FROM public.payroll_entries),
  'payrollGrossPaySum', (SELECT COALESCE(SUM(gross_pay), 0.00)::NUMERIC(12,2)::text FROM public.payroll_entries),
  'payrollNetPayableSum', (SELECT COALESCE(SUM(net_payable), 0.00)::NUMERIC(12,2)::text FROM public.payroll_entries),
  'salaryPaymentsCount', (SELECT COUNT(*) FROM public.salary_payments),
  'salaryPaymentsSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.salary_payments),
  'salaryAdjustmentsCount', (SELECT COUNT(*) FROM public.salary_payment_adjustments),
  'salaryAdjustmentsDeltaSum', (SELECT COALESCE(SUM(adjustment_delta), 0.00)::NUMERIC(12,2)::text FROM public.salary_payment_adjustments),
  'workerAdvancesCount', (SELECT COUNT(*) FROM public.worker_advances),
  'workerAdvancesSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.worker_advances),
  'operationalExpensesCount', (SELECT COUNT(*) FROM public.operational_expenses),
  'operationalExpensesSum', (SELECT COALESCE(SUM(amount), 0.00)::NUMERIC(12,2)::text FROM public.operational_expenses),
  'materialsCount', (SELECT COUNT(*) FROM public.materials),
  'activeMaterialsCount', (SELECT COUNT(*) FROM public.materials WHERE is_active = true),
  'inactiveMaterialsCount', (SELECT COUNT(*) FROM public.materials WHERE is_active = false),
  'canonical6x9', (
    SELECT json_agg(json_build_object(
      'id', m.id, 'code', m.code, 'isActive', m.is_active, 'version', m.version,
      'currentUnitPrice', m.current_unit_price::NUMERIC(12,2)::text,
      'vehicleCategory', mvp.vehicle_category, 'pricePerFt3', mvp.price_per_ft3::NUMERIC(12,2)::text
    ) ORDER BY mvp.vehicle_category)
    FROM public.materials m
    LEFT JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
    WHERE UPPER(TRIM(m.code)) = '6X9'
  ),
  'materialPriceHistoryCount', (SELECT COUNT(*) FROM public.material_price_history),
  'materialVehiclePriceHistoryCount', (SELECT COUNT(*) FROM public.material_vehicle_price_history),
  'auditLogsCount', (SELECT COUNT(*) FROM public.audit_logs)
)::text;
ROLLBACK;
"@

  $hasSnapshotColsRaw = ("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='payments' AND column_name='snapshot_version');" | & $PsqlPath "-X" "-v" "ON_ERROR_STOP=1" "-t" "-A" "-f" "-") | Out-String
  $hasSnapshotCols = ($hasSnapshotColsRaw.Trim() -eq "t")
  if ($hasSnapshotCols) {
    $snapSql = @"
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT json_build_object(
  'legacyPaymentsCount', (SELECT COUNT(*) FROM public.payments WHERE snapshot_version IS NULL),
  'snapshotPaymentsCount', (SELECT COUNT(*) FROM public.payments WHERE snapshot_version IS NOT NULL),
  'paymentsOriginalDigest', (
    SELECT COALESCE(
      encode(sha256(convert_to(string_agg(
        concat_ws('|', p.id, p.receipt_number, p.invoice_id, p.amount::NUMERIC(12,2)::text,
          COALESCE(p.cash_tendered::NUMERIC(12,2)::text, 'NULL'),
          COALESCE(p.change_returned::NUMERIC(12,2)::text, 'NULL'),
          p.cashier_user_id, p.created_at::text),
        E'\n' ORDER BY p.id
      ), 'UTF8')), 'hex'),
      'EMPTY'
    )
    FROM public.payments p
  ),
  'paymentsSnapshotDigest', (
    SELECT COALESCE(
      encode(sha256(convert_to(string_agg(
        concat_ws('|', p.id,
          COALESCE(p.previous_balance_snapshot::NUMERIC(12,2)::text, 'NULL'),
          COALESCE(p.resulting_balance_snapshot::NUMERIC(12,2)::text, 'NULL'),
          COALESCE(p.effective_invoice_liability_snapshot::NUMERIC(12,2)::text, 'NULL'),
          COALESCE(p.received_by_name_snapshot, 'NULL'),
          COALESCE(p.snapshot_version::text, 'NULL')),
        E'\n' ORDER BY p.id
      ), 'UTF8')), 'hex'),
      'EMPTY'
    )
    FROM public.payments p
  ),
  'snapshotCompletenessViolations', (
    SELECT COUNT(*) FROM public.payments
    WHERE NOT (
      (previous_balance_snapshot IS NULL AND resulting_balance_snapshot IS NULL AND effective_invoice_liability_snapshot IS NULL AND received_by_name_snapshot IS NULL AND snapshot_version IS NULL)
      OR
      (previous_balance_snapshot IS NOT NULL AND resulting_balance_snapshot IS NOT NULL AND effective_invoice_liability_snapshot IS NOT NULL AND received_by_name_snapshot IS NOT NULL AND length(trim(received_by_name_snapshot)) >= 2 AND snapshot_version = 1)
    )
  ),
  'snapshotArithmeticViolations', (
    SELECT COUNT(*) FROM public.payments
    WHERE snapshot_version IS NOT NULL AND (
      previous_balance_snapshot < amount
      OR previous_balance_snapshot > effective_invoice_liability_snapshot
      OR resulting_balance_snapshot < 0.00
      OR resulting_balance_snapshot <> (previous_balance_snapshot - amount)
    )
  )
)::text;
ROLLBACK;
"@
    $snapOut = ($snapSql | & $PsqlPath "-X" "-v" "ON_ERROR_STOP=1" "-t" "-A" "-f" "-") | Out-String
    if ($LASTEXITCODE -ne 0) {
      throw "Post-restore payment snapshot verification failed (exit $LASTEXITCODE)."
    }
    $snapLine = ($snapOut -split "`r?`n" | Where-Object { $_.Trim().StartsWith("{") } | Select-Object -Last 1)
    $snapObj = $snapLine | ConvertFrom-Json
    if ([int]$snapObj.snapshotCompletenessViolations -ne 0 -or [int]$snapObj.snapshotArithmeticViolations -ne 0) {
      throw "SAFETY ABORT: Restored DB has payment snapshot invariant violations (completeness=$($snapObj.snapshotCompletenessViolations), arithmetic=$($snapObj.snapshotArithmeticViolations))."
    }
  }

  $reconJson = ($reconSql | & $PsqlPath "-X" "-v" "ON_ERROR_STOP=1" "-t" "-A" "-f" "-") | Out-String
  if ($LASTEXITCODE -ne 0) {
    throw "Post-restore financial reconciliation verification failed (exit $LASTEXITCODE)."
  }

  $jsonLine = ($reconJson -split "`r?`n" | Where-Object { $_.Trim().StartsWith("{") } | Select-Object -Last 1)
  if ([string]::IsNullOrWhiteSpace($jsonLine)) {
    throw "Post-restore reconciliation query returned no JSON summary."
  }
  $reconObj = $jsonLine | ConvertFrom-Json
  Assert-ValidReconciliationSnapshot -SnapshotObj $reconObj -SourceLabel "restored target database"
  if ([int]$reconObj.publicTables -lt 24) {
    throw "SAFETY ABORT: Restored table count ($($reconObj.publicTables)) is lower than expected (>= 24)."
  }

  $reconciliationStatus = "UNVERIFIED_NO_EXPECTED_SNAPSHOT"
  if ($null -ne $expectedSnapshotObj) {
    $diffs = New-Object 'System.Collections.Generic.List[string]'
    Compare-ExactJsonValue -Path "reconciliation" -Expected $expectedSnapshotObj -Actual $reconObj -Differences $diffs
    if ($diffs.Count -gt 0) {
      throw "FINANCIAL RECONCILIATION MISMATCH (`n$($diffs -join "`n")`n)"
    }
    $reconciliationStatus = "VERIFIED_EXACT_MATCH"
  }
  elseif ($RehearsalScope -eq "ProductionRehearsal") {
    throw "SAFETY ABORT: ProductionRehearsal scope cannot succeed without a verified expected snapshot."
  }

  $outputReport = [ordered]@{
    archiveRestored         = $true
    financialReconciliation = $reconciliationStatus
    targetDatabase          = $target.Database
    rehearsalScope          = $RehearsalScope
    reconciliation          = $reconObj
  }
  Write-Output "Archive restoration completed (financialReconciliation=$reconciliationStatus):"
  Write-Output ($outputReport | ConvertTo-Json -Depth 8)
}
finally {
  foreach ($varName in $AllScopedLibpqVars) {
    if ($null -eq $savedEnv[$varName]) {
      Remove-Item "Env:$varName" -ErrorAction SilentlyContinue
    }
    else {
      Set-Item "Env:$varName" $savedEnv[$varName]
    }
  }
}
