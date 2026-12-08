param([Parameter(Mandatory)][string]$InstallRoot, [Parameter(Mandatory)][ValidateSet('prod','dev')][string]$Mode)
$ErrorActionPreference = 'Stop'
$folder = Join-Path $InstallRoot $Mode
$node = Join-Path $InstallRoot 'Runtime\node.exe'
$pointer = Join-Path $InstallRoot "active-$Mode.txt"
$release = if (Test-Path -LiteralPath $pointer) { [IO.File]::ReadAllText($pointer).Trim() } else { 'base' }
if ($release -cne 'base' -and $release -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid office release identifier.' }
$app = if ($release -ceq 'base') {
    Join-Path $InstallRoot 'App\server.cjs'
} else {
    Join-Path $InstallRoot "releases\$release\App\server.cjs"
}
$config = Join-Path $folder 'config.json'
$log = Join-Path $folder 'server.log'
if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 10MB) {
    [IO.File]::Copy($log, (Join-Path $folder 'server.previous.log'), $true)
    [IO.File]::WriteAllText($log, '')
}
$ErrorActionPreference = 'Continue'
& $node --disable-warning=ExperimentalWarning $app serve $config $release *>> $log
exit $LASTEXITCODE
