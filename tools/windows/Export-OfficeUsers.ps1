#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$RepositoryPath,
    [Parameter(Mandatory)][string]$OutputFile,
    [string]$NodePath = (Join-Path $PSScriptRoot 'Runtime\node.exe'),
    [string]$OfficeApp = (Join-Path $PSScriptRoot 'App\server.cjs'),
    [string]$ProtectKeyTo
)
$ErrorActionPreference = 'Stop'
$OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $OutputEncoding
$NodePath = (Resolve-Path -LiteralPath $NodePath).Path
$OfficeApp = (Resolve-Path -LiteralPath $OfficeApp).Path
$repo = (Resolve-Path -LiteralPath $RepositoryPath).Path
$wrangler = Join-Path $repo 'node_modules\wrangler\bin\wrangler.js'
if (!(Test-Path -LiteralPath $wrangler -PathType Leaf)) { throw 'Run this export from a machine with the project dependencies and authenticated Wrangler.' }
$OutputFile = [IO.Path]::GetFullPath($OutputFile)
if (Test-Path -LiteralPath $OutputFile) { throw 'The output archive already exists.' }
if ($ProtectKeyTo) {
    $ProtectKeyTo = [IO.Path]::GetFullPath($ProtectKeyTo)
    if (Test-Path -LiteralPath $ProtectKeyTo) { throw 'The protected passphrase file already exists.' }
    $bytes = [byte[]]::new(30)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $secret = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
    $protected = ConvertFrom-SecureString (ConvertTo-SecureString $secret -AsPlainText -Force)
} else {
    $secure = Read-Host 'Choose a transfer passphrase of at least 20 characters' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $secret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose() }
}
if ($secret.Length -lt 20 -or $secret.Length -gt 256) { throw 'Transfer passphrase must be 20 to 256 characters.' }
$query = @'
SELECT id,email,name,role,active,canUnderwrite,canReviewLegal,passwordHash,passwordChangedAt,
       mustChangePassword,failedAttempts,lockedAt,lastSeenAt
FROM users
WHERE deletedAt IS NULL AND id NOT IN ('demo-manager','system-index','system-expiry')
ORDER BY id;
'@
$env:WRANGLER_SEND_METRICS = 'false'
$env:WRANGLER_WRITE_LOGS = 'false'
Push-Location -LiteralPath $repo
try {
    # The allowlisted accounts stay in process memory until they are encrypted.
    $raw = & $NodePath $wrangler d1 execute bonuss-guarantees --remote --command $query --json 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Cloudflare account export failed. Check Wrangler authentication and D1 read permission.' }
    $results = (($raw -join "`n") | ConvertFrom-Json)
    $users = @($results[0].results)
    if ($users.Count -eq 0) { throw 'The production database returned no office accounts.' }
    if ($ProtectKeyTo) {
        [IO.File]::WriteAllText($ProtectKeyTo, $protected, [Text.Encoding]::ASCII)
    }
    @{ users = $users; passphrase = $secret } | ConvertTo-Json -Depth 5 -Compress | & $NodePath $OfficeApp seal-users $OutputFile
    if ($LASTEXITCODE -ne 0) { throw 'Could not seal the encrypted users archive.' }
} finally {
    $raw = $null
    $users = $null
    $secret = $null
    Pop-Location
}
Write-Host "Encrypted users-only archive: $OutputFile"
