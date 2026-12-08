#Requires -Version 5.1
param([string]$KeyFile = (Join-Path $PSScriptRoot 'OfficeTransferKey.dpapi'))
$ErrorActionPreference = 'Stop'
$secure = ConvertTo-SecureString ([IO.File]::ReadAllText((Resolve-Path -LiteralPath $KeyFile).Path))
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    Write-Host 'Paste this code into the installer on the office server when prompted for the account archive passphrase.'
    Write-Host ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr))
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secure.Dispose()
}
Read-Host 'Press Enter to close' | Out-Null
