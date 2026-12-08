#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding(DefaultParameterSetName='Update')]
param(
    [ValidateSet('prod','dev')][string]$Mode = 'dev',
    [string]$InstallRoot = (Join-Path $env:ProgramData 'BonussGuarantee'),
    [Parameter(ParameterSetName='Recover',Mandatory)][switch]$Recover
)
$ErrorActionPreference = 'Stop'
$Mode = $Mode.ToLowerInvariant()
$InstallRoot = (Resolve-Path -LiteralPath $InstallRoot).Path
$folder = Join-Path $InstallRoot $Mode
$config = Join-Path $folder 'config.json'
$node = Join-Path $InstallRoot 'Runtime\node.exe'
$launcher = Join-Path $InstallRoot 'Start-Bonuss.ps1'
$pointer = Join-Path $InstallRoot "active-$Mode.txt"
$journal = Join-Path $InstallRoot "maintenance-$Mode.json"
$task = 'BonussGuarantee-' + $Mode.ToUpperInvariant()
$lockFile = Join-Path $InstallRoot 'update.lock'

function Set-AtomicText([string]$Path, [string]$Text) {
    $temporary = $Path + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    try {
        $stream = [IO.File]::Open($temporary, 'CreateNew', 'Write', 'None')
        try {
            $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
            $stream.Write($bytes, 0, $bytes.Length)
            $stream.Flush($true)
        } finally { $stream.Dispose() }
        if ([IO.File]::Exists($Path)) { [IO.File]::Replace($temporary, $Path, [NullString]::Value) }
        else { [IO.File]::Move($temporary, $Path) }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Get-Release([string]$Value) {
    if ($Value -cne 'base' -and $Value -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid office release identifier.' }
    $Value
}

function Test-Ready([string]$Release) {
    try {
        $result = Invoke-WebRequest -UseBasicParsing -Uri ($publicUrl.AbsoluteUri + 'healthz') -TimeoutSec 4
        $reported = [string]$result.Headers['X-Bonuss-Release']
        $result.StatusCode -eq 200 -and $result.Content -eq 'ok' -and
            ($reported -ceq $Release -or ($Release -ceq 'base' -and !$reported))
    } catch { $false }
}

function Start-Bonuss([string]$Release) {
    Enable-ScheduledTask -TaskName $task | Out-Null
    Start-ScheduledTask -TaskName $task
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        if (Test-Ready $Release) { return }
        Start-Sleep -Seconds 1
    } until ([DateTime]::UtcNow -ge $deadline)
    throw "The $Mode service did not become healthy. See its server.log."
}

function Stop-Bonuss {
    Disable-ScheduledTask -TaskName $task | Out-Null
    Stop-ScheduledTask -TaskName $task
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        $worker = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
            $_.ExecutablePath -ieq $node -and $_.CommandLine -match '\sserve\s' -and
                $_.CommandLine.IndexOf($config, [StringComparison]::OrdinalIgnoreCase) -ge 0
        }
        $listener = Get-NetTCPConnection -LocalPort $publicUrl.Port -State Listen -ErrorAction SilentlyContinue
        if (!$worker -and !$listener) { return }
        Start-Sleep -Seconds 1
    } until ([DateTime]::UtcNow -ge $deadline)
    throw "The $Mode service still has a running process or listener. Its database was preserved."
}

function Restore-PreviousRelease {
    $previous = Get-Release ((Get-Content -LiteralPath $journal -Raw | ConvertFrom-Json).previous)
    Stop-Bonuss
    Set-AtomicText $pointer $previous
    Start-Bonuss $previous
    [IO.File]::Delete($journal)
}

function Test-ReleaseFiles([string]$Application) {
    $manifest = @(Get-Content -LiteralPath (Join-Path $Application 'release-files.json') -Raw | ConvertFrom-Json)
    $stagedFiles = @(Get-ChildItem -LiteralPath $Application -Recurse -File -Force)
    if ($stagedFiles.Count -ne ($manifest.Count + 1)) { throw 'Release files do not match the manifest.' }
    $verified = @{}
    foreach ($entry in $manifest) {
        if ($entry.path -notmatch '^[\w.\-/]+$' -or $entry.path -match '(^|/)\.\.?(/|$)' -or $entry.path.StartsWith('/')) {
            throw 'Invalid path in the release manifest.'
        }
        if ($verified.ContainsKey($entry.path)) { throw 'Duplicate path in the release manifest.' }
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $Application $entry.path)).Hash -ine $entry.sha256) {
            throw "Release file failed verification: $($entry.path)"
        }
        $verified[$entry.path] = $true
    }
    foreach ($required in @('server.cjs','dist\index.html','migrations','demo')) {
        if (!(Test-Path -LiteralPath (Join-Path $Application $required))) { throw "Release is missing $required." }
    }
}

if (!(Test-Path -LiteralPath $node -PathType Leaf) -or !(Test-Path -LiteralPath $launcher -PathType Leaf)) {
    throw 'No BonussGuarantee office installation was found.'
}
$settings = Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
if ($settings.mode -cne $Mode) { throw 'The selected installation does not match the requested environment.' }
$publicUrl = [Uri]$settings.publicUrl
if ($publicUrl.Scheme -ne 'https' -or $publicUrl.AbsolutePath -ne '/') { throw 'Expected the installed HTTPS address.' }
$null = Get-ScheduledTask -TaskName $task
$lock = [IO.File]::Open($lockFile, 'OpenOrCreate', 'ReadWrite', 'None')
try {
    if ($Recover) {
        if (!(Test-Path -LiteralPath $journal -PathType Leaf)) { throw 'There is no interrupted update to recover.' }
        Restore-PreviousRelease
        Write-Host "$Mode recovered using the previous application and database."
        return
    }
    if (Test-Path -LiteralPath $journal) { throw "An earlier update was interrupted. Run Update-Bonuss.ps1 -Mode $Mode -Recover first." }
    $previous = if (Test-Path -LiteralPath $pointer) { Get-Release ([IO.File]::ReadAllText($pointer).Trim()) } else { 'base' }
    if (!(Test-Ready $previous)) { throw "The current $Mode service needs to be healthy before this update." }
    if ($Mode -eq 'prod' -and (Read-Host 'The production site will pause briefly while its database is copied. Type PROD to continue') -cne 'PROD') {
        throw 'Production update cancelled.'
    }

    $release = [Guid]::NewGuid().ToString('N')
    $staging = Join-Path $InstallRoot "releases\$release"
    [void][IO.Directory]::CreateDirectory($staging)
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'App') -Destination $staging -Recurse
    $application = Join-Path $staging 'App'
    Test-ReleaseFiles $application
    $databaseName = if ($previous -ceq 'base') { 'database.sqlite' } else { "database-$previous.sqlite" }
    $database = Get-Item -LiteralPath (Join-Path $folder $databaseName)
    $volume = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($database.FullName))
    if ($volume.AvailableFreeSpace -lt $database.Length) { throw 'The server disk does not have enough free space for another database copy.' }
    Set-AtomicText $launcher ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'Start-Bonuss.ps1')))
    Set-AtomicText $journal (@{previous=$previous; target=$release} | ConvertTo-Json -Compress)
    try {
        Stop-Bonuss
        & $node (Join-Path $application 'server.cjs') prepare-update $config $release $previous
        if ($LASTEXITCODE -ne 0) { throw 'The database copy or migration was rejected.' }
        Set-AtomicText $pointer $release
        Start-Bonuss $release
        [IO.File]::Delete($journal)
        Write-Host "$Mode updated. The previous database and release were preserved."
    } catch {
        $failure = $_.Exception.Message
        try { Restore-PreviousRelease }
        catch { throw "Update failed: $failure The automatic restart did not complete. The previous data was preserved. Run Update-Bonuss.ps1 -Mode $Mode -Recover after correcting the startup problem. $($_.Exception.Message)" }
        throw "Update failed: $failure The previous release and database are back online."
    }
} finally {
    $lock.Dispose()
}
