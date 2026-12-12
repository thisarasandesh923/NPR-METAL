<#
.SYNOPSIS
  Performs an offline compressed PostgreSQL backup (pg_dump -Fc) outside the Git repository.
.DESCRIPTION
  Safely extracts database schema and data into a unique timestamped custom archive (.dump)
  outside the repository tree. Enforces strict filesystem ACL protection before and after writing,
  blocks junction/symlink repository bypasses, rejects inherited libpq redirection environment
  variables, requires TLS verify-full for non-loopback hosts, verifies archive readability via
  pg_restore --list, and records a SHA-256 manifest.
  NOTE: pg_dump custom format compression is zlib compression only, NOT encryption. Store
  backups outside the repository on OS-encrypted, access-controlled storage.
#>

param(
  [string]$DatabaseUrl = $env:MIGRATION_DATABASE_URL,

  [Parameter(Mandatory = $true)]
  [string]$OutputDir,

  [string]$PgDumpPath = "pg_dump",

  [string]$PgRestorePath = "pg_restore",

  [string]$IcaclsPath = "icacls.exe"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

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

function Test-WindowsPlatform {
  return ([System.Environment]::OSVersion.Platform -eq [System.PlatformID]::Win32NT)
}

function Resolve-FullNormalizedPath {
  param([string]$InputPath)
  return [System.IO.Path]::GetFullPath($InputPath).TrimEnd('\', '/')
}

function Assert-PathWithoutReparsePoint {
  param([string]$TargetPath)

  $full = Resolve-FullNormalizedPath -InputPath $TargetPath
  $root = [System.IO.Path]::GetPathRoot($full)
  if ([string]::IsNullOrEmpty($root)) {
    return
  }

  $relative = $full.Substring($root.Length).TrimStart('\', '/')
  if ([string]::IsNullOrEmpty($relative)) {
    return
  }

  $current = $root
  foreach ($segment in ($relative -split '[\\/]+')) {
    if ([string]::IsNullOrWhiteSpace($segment)) { continue }
    $current = Join-Path $current $segment
    if (Test-Path -LiteralPath $current) {
      $item = Get-Item -LiteralPath $current -Force
      if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "SAFETY ABORT: Path segment '$current' is a filesystem junction or symbolic link (reparse point), which is prohibited for backup destinations."
      }
    }
  }
}

function Assert-OutputOutsideRepository {
  param([string]$ResolvedOutDir)

  $repoRoot = Resolve-FullNormalizedPath (Join-Path $PSScriptRoot "..\..")
  Assert-PathWithoutReparsePoint -TargetPath $repoRoot
  Assert-PathWithoutReparsePoint -TargetPath $ResolvedOutDir

  $repoPrefix = $repoRoot + [System.IO.Path]::DirectorySeparatorChar
  $outLower = $ResolvedOutDir.ToLowerInvariant()
  $repoLower = $repoRoot.ToLowerInvariant()
  $prefixLower = $repoPrefix.ToLowerInvariant()

  if ($outLower -eq $repoLower -or $outLower.StartsWith($prefixLower)) {
    throw "SAFETY ABORT: OutputDir '$ResolvedOutDir' must be outside the Git repository ('$repoRoot') so backups containing customer and financial data are never placed inside the workspace."
  }
}

function Assert-NoInheritedLibpqOverride {
  foreach ($varName in $ForbiddenInheritedLibpqVars) {
    $val = [System.Environment]::GetEnvironmentVariable($varName)
    if (-not [string]::IsNullOrWhiteSpace($val)) {
      throw "SAFETY ABORT: Inherited libpq environment variable '$varName' is set and could redirect or alter connection behavior. Clear it before running backup-supabase.ps1."
    }
  }
}

function ConvertFrom-PostgreSqlUrl {
  param([string]$RawUrl)

  if ([string]::IsNullOrWhiteSpace($RawUrl)) {
    throw "DatabaseUrl parameter or MIGRATION_DATABASE_URL environment variable is required."
  }

  $trimmed = $RawUrl.Trim()
  [System.Uri]$uri = $null
  if (-not [System.Uri]::TryCreate($trimmed, [System.UriKind]::Absolute, [ref]$uri)) {
    throw "DatabaseUrl is not a valid PostgreSQL connection URI."
  }

  $scheme = $uri.Scheme.ToLowerInvariant()
  if ($scheme -ne "postgres" -and $scheme -ne "postgresql") {
    throw "Unsupported URI scheme '$scheme'; expected postgres or postgresql."
  }

  if (-not [string]::IsNullOrEmpty($uri.Fragment)) {
    throw "SAFETY ABORT: URI fragments are not permitted in DatabaseUrl."
  }

  if ([string]::IsNullOrWhiteSpace($uri.Host)) {
    throw "DatabaseUrl must include a hostname."
  }

  $dbName = [System.Uri]::UnescapeDataString($uri.AbsolutePath.TrimStart('/'))
  if ([string]::IsNullOrWhiteSpace($dbName) -or $dbName.Contains('/')) {
    throw "DatabaseUrl must specify a single target database name."
  }

  $userInfo = $uri.UserInfo
  if ([string]::IsNullOrWhiteSpace($userInfo)) {
    throw "DatabaseUrl must include database credentials."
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
  if ([string]::IsNullOrWhiteSpace($username)) {
    throw "DatabaseUrl must include a non-empty username."
  }

  $sslMode = $null
  $sslRootCert = $null
  $seenQueryKeys = New-Object 'System.Collections.Generic.HashSet[string]'
  $queryStr = $uri.Query.TrimStart('?')
  if (-not [string]::IsNullOrWhiteSpace($queryStr)) {
    foreach ($pair in $queryStr.Split('&')) {
      if ([string]::IsNullOrWhiteSpace($pair)) { continue }
      $kv = $pair.Split('=', 2)
      $k = [System.Uri]::UnescapeDataString($kv[0]).Trim().ToLowerInvariant()
      $v = if ($kv.Length -gt 1) { [System.Uri]::UnescapeDataString($kv[1]).Trim() } else { "" }

      if (-not $seenQueryKeys.Add($k)) {
        throw "SAFETY ABORT: Duplicate query parameter '$k' in DatabaseUrl."
      }
      if ($k -ne "sslmode" -and $k -ne "sslrootcert") {
        throw "SAFETY ABORT: Unsupported or unsafe query parameter '$k' in DatabaseUrl. Only sslmode and sslrootcert are permitted."
      }
      if ($k -eq "sslmode") { $sslMode = $v }
      if ($k -eq "sslrootcert") { $sslRootCert = $v }
    }
  }

  $hostLower = $uri.Host.ToLowerInvariant().Trim('[', ']')
  $isLoopback = ($hostLower -eq "127.0.0.1" -or $hostLower -eq "localhost" -or $hostLower -eq "::1")
  if (-not $isLoopback) {
    if ($sslMode -ne "verify-full") {
      throw "SAFETY ABORT: Remote backup connections require sslmode=verify-full (got '$sslMode')."
    }
    if (-not [string]::IsNullOrWhiteSpace($sslRootCert)) {
      if (-not (Test-Path -LiteralPath $sslRootCert -PathType Leaf)) {
        throw "SAFETY ABORT: Configured sslrootcert file does not exist: '$sslRootCert'."
      }
    }
    else {
      $bundledCa = Resolve-FullNormalizedPath (Join-Path $PSScriptRoot "..\..\backend\certs\prod-ca-2021.crt")
      if (-not (Test-Path -LiteralPath $bundledCa -PathType Leaf)) {
        throw "SAFETY ABORT: Remote backup requires sslrootcert or bundled CA certificate '$bundledCa'."
      }
      $sslRootCert = $bundledCa
    }
  }

  $port = if ($uri.Port -gt 0) { [string]$uri.Port } else { "5432" }

  return @{
    Host        = $uri.Host
    Port        = $port
    Database    = $dbName
    User        = $username
    Password    = $password
    SslMode     = $sslMode
    SslRootCert = $sslRootCert
  }
}

function Protect-SensitivePath {
  param(
    [Parameter(Mandatory = $true)]
    [string]$TargetPath,
    [Parameter(Mandatory = $true)]
    [string]$IcaclsExe,
    [switch]$IsDirectory
  )

  if (-not (Test-WindowsPlatform)) {
    throw "SAFETY ABORT: Unsupported non-Windows platform for NTFS ACL verification."
  }

  $null = Get-Command $IcaclsExe -ErrorAction Stop
  $currentPrincipal = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $grantSpec = if ($IsDirectory) { "${currentPrincipal}:(OI)(CI)(F)" } else { "${currentPrincipal}:(F)" }

  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $aclOut = & $IcaclsExe $TargetPath /inheritance:r /grant:r $grantSpec 2>&1
    $aclExit = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $prevEap
  }
  if ($aclExit -ne 0) {
    $errDetail = ($aclOut | Out-String).Trim()
    throw "SECURITY ABORT: Failed to enforce restricted ACL on '$TargetPath' ($IcaclsExe exited $aclExit): $errDetail"
  }

  # Verify resulting ACL contains current owner and no broad Everyone / Users / Authenticated Users grants
  $prevReadEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $inspectOut = & $IcaclsExe $TargetPath 2>&1
    $inspectExit = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $prevReadEap
  }
  if ($inspectExit -ne 0) {
    throw "SECURITY ABORT: Unable to verify ACL on '$TargetPath' ($IcaclsExe exited $inspectExit)."
  }
  $aclText = ($inspectOut | Out-String)
  if ($aclText -match '(?im)\b(Everyone|BUILTIN\\Users|NT AUTHORITY\\Authenticated Users)\b') {
    throw "SECURITY ABORT: Overly broad ACL detected on '$TargetPath' after restriction."
  }
}

if ([string]::IsNullOrWhiteSpace($OutputDir)) {
  throw "OutputDir is required and must point outside the Git repository."
}

Assert-NoInheritedLibpqOverride

$resolvedOutDir = Resolve-FullNormalizedPath $OutputDir
Assert-OutputOutsideRepository -ResolvedOutDir $resolvedOutDir

if (-not (Test-Path -LiteralPath $resolvedOutDir)) {
  New-Item -ItemType Directory -Path $resolvedOutDir -Force | Out-Null
}
# Protect destination directory BEFORE creating any sensitive backup archive
Protect-SensitivePath -TargetPath $resolvedOutDir -IcaclsExe $IcaclsPath -IsDirectory

$conn = ConvertFrom-PostgreSqlUrl -RawUrl $DatabaseUrl

$null = Get-Command $PgDumpPath -ErrorAction Stop
$null = Get-Command $PgRestorePath -ErrorAction Stop

$utcNow = [DateTime]::UtcNow
$timestamp = $utcNow.ToString("yyyyMMdd_HHmmss_fff")
$dumpFile = Join-Path $resolvedOutDir "npr_crusher_backup_$timestamp.dump"
$manifestFile = "$dumpFile.sha256.json"

if ((Test-Path -LiteralPath $dumpFile) -or (Test-Path -LiteralPath $manifestFile)) {
  throw "SAFETY ABORT: Backup target already exists ('$dumpFile'). Refusing to overwrite existing backup."
}

$redactedUser = if ($conn.User.Contains(".")) { $conn.User.Split('.')[0] + ".<redacted>" } else { $conn.User }
Write-Output "Starting NPR Metal Crusher offline PostgreSQL backup..."
Write-Output "Target metadata     : $($conn.Host):$($conn.Port)/$($conn.Database) (user=$redactedUser)"
Write-Output "Output archive path : $dumpFile"
Write-Output "Storage warning     : pg_dump custom format is compressed ONLY (NOT encrypted); keep on OS-encrypted restricted storage."

$savedEnv = @{}
foreach ($varName in $AllScopedLibpqVars) {
  $savedEnv[$varName] = [System.Environment]::GetEnvironmentVariable($varName)
}

try {
  foreach ($varName in $AllScopedLibpqVars) {
    Remove-Item "Env:$varName" -ErrorAction SilentlyContinue
  }

  $env:PGHOST = $conn.Host
  $env:PGPORT = $conn.Port
  $env:PGDATABASE = $conn.Database
  $env:PGUSER = $conn.User
  $env:PGPASSWORD = $conn.Password
  if ($conn.SslMode) { $env:PGSSLMODE = $conn.SslMode }
  if ($conn.SslRootCert) { $env:PGSSLROOTCERT = $conn.SslRootCert }

  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $PgDumpPath "-Fc" "--no-owner" "--no-privileges" "-f" $dumpFile
    $dumpExit = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $prevEap
  }
  if ($dumpExit -ne 0) {
    throw "pg_dump failed with exit code $dumpExit."
  }

  if (-not (Test-Path -LiteralPath $dumpFile)) {
    throw "pg_dump exited 0 but archive was not created: $dumpFile"
  }

  # Enforce restrictive ACL on backup archive immediately; abort cleanly if protection fails
  Protect-SensitivePath -TargetPath $dumpFile -IcaclsExe $IcaclsPath

  $dumpInfo = Get-Item -LiteralPath $dumpFile
  if ($dumpInfo.Length -le 0) {
    throw "Backup archive is empty (0 bytes): $dumpFile"
  }

  $prevListEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $tocOutput = & $PgRestorePath "--list" $dumpFile 2>&1
    $tocExit = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $prevListEap
  }
  if ($tocExit -ne 0) {
    throw "Archive integrity check (pg_restore --list) failed with exit code $tocExit."
  }
  $tocLines = @($tocOutput | Where-Object { $_ -and -not $_.ToString().StartsWith(";") }).Count
  if ($tocLines -le 0) {
    throw "Archive integrity check found zero restorable entries in '$dumpFile'."
  }

  $sha256 = (Get-FileHash -LiteralPath $dumpFile -Algorithm SHA256).Hash.ToLowerInvariant()
  $manifest = [ordered]@{
    archiveFileName  = $dumpInfo.Name
    sha256           = $sha256
    sizeBytes        = $dumpInfo.Length
    createdAtUtc     = $utcNow.ToString("o")
    tocEntryCount    = $tocLines
    sourceHost       = $conn.Host
    sourcePort       = [int]$conn.Port
    sourceDatabase   = $conn.Database
    sourceUserPrefix = $redactedUser
    compressionNote  = "pg_dump custom format is zlib-compressed ONLY, NOT encrypted; store on OS-encrypted, access-controlled media outside repository."
  } | ConvertTo-Json -Depth 4

  [System.IO.File]::WriteAllText($manifestFile, $manifest, (New-Object System.Text.UTF8Encoding($false)))
  Protect-SensitivePath -TargetPath $manifestFile -IcaclsExe $IcaclsPath
}
catch {
  if (Test-Path -LiteralPath $dumpFile) { Remove-Item -LiteralPath $dumpFile -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $manifestFile) { Remove-Item -LiteralPath $manifestFile -Force -ErrorAction SilentlyContinue }
  throw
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

Write-Output "Backup completed and verified cleanly:"
Write-Output "  Archive  : $dumpFile ($($dumpInfo.Length) bytes)"
Write-Output "  SHA-256  : $sha256"
Write-Output "  Metadata : $manifestFile (TOC entries: $tocLines)"
