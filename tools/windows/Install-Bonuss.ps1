#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9.\-]*$')][string]$ServerName,
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9.\-]*$')][string]$DevServerName,
    [Parameter(Mandatory)][string]$CertificatePath,
    [string]$UsersArchive,
    [string]$DocumentsRoot,
    [string]$DocumentsDriveRoot,
    [string]$InstallRoot = (Join-Path $env:ProgramData 'BonussGuarantee'),
    [ValidateRange(1,65535)][int]$ProdPort = 8443,
    [ValidateRange(1,65535)][int]$DevPort = 8444,
    [string[]]$AllowedRemoteAddress = @('LocalSubnet'),
    [switch]$SeedDevDemo,
    [switch]$OfflineReferences
)
$ErrorActionPreference = 'Stop'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
if (![Environment]::Is64BitOperatingSystem) { throw 'This package requires 64-bit Windows.' }
if ($ProdPort -eq $DevPort) { throw 'PROD and DEV must use different ports.' }
if ($ServerName.TrimEnd('.') -ieq $DevServerName.TrimEnd('.')) {
    throw 'Use two distinct internal DNS names so the browser isolates production credentials.'
}
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
if ($InstallRoot.StartsWith('\\') -or (Test-Path -LiteralPath $InstallRoot)) {
    throw 'Choose a new installation folder on a local disk. Existing installations are preserved.'
}
$CertificatePath = (Resolve-Path -LiteralPath $CertificatePath).Path
if ($UsersArchive) { $UsersArchive = (Resolve-Path -LiteralPath $UsersArchive).Path }
if ($DocumentsDriveRoot -and !$DocumentsRoot) { throw 'DocumentsDriveRoot requires DocumentsRoot.' }
if ($DocumentsRoot -match '^X:' -or $DocumentsDriveRoot -match '^X:') {
    throw 'Use the UNC path behind X: or an actual local disk path. Drive mappings are not shared with services.'
}
$bundledNode = Join-Path $PSScriptRoot 'Runtime\node.exe'
foreach ($required in @($bundledNode, (Join-Path $PSScriptRoot 'App\server.cjs'))) {
    if (!(Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing release file: $required" }
}
foreach ($port in @($ProdPort, $DevPort)) {
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
        throw "TCP port $port is already in use."
    }
}
if (Get-ScheduledTask -TaskName 'BonussGuarantee-PROD','BonussGuarantee-DEV' -ErrorAction SilentlyContinue) {
    throw 'Bonuss tasks already exist on this server.'
}
function Secret([string]$Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    $address = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($address) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($address); $secure.Dispose() }
}
function New-ProtectedFolder([string]$Path, [string[]]$Readers, [string[]]$Writers) {
    [void][IO.Directory]::CreateDirectory($Path)
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $rights = @{
        'S-1-5-18' = 'FullControl'
        'S-1-5-32-544' = 'FullControl'
    }
    foreach ($id in $Readers) { $rights[$id] = 'ReadAndExecute' }
    foreach ($id in $Writers) { $rights[$id] = 'Modify' }
    foreach ($id in $rights.Keys) {
        $identity = [Security.Principal.SecurityIdentifier]::new($id)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $identity, $rights[$id], 'ContainerInherit,ObjectInherit', 'None', 'Allow'
        ))
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}
function Write-Json([string]$Path, $Data) {
    [IO.File]::WriteAllText($Path, ($Data | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
}
function Initialize-Admin([string]$Mode, [string]$Config) {
    Write-Host "Create the first $Mode administrator."
    $email = Read-Host "$Mode admin email"
    $name = Read-Host "$Mode admin name"
    $password = Secret "$Mode temporary password (12+ characters, letters and digits)"
    if ($password -cne (Secret 'Repeat the password')) { throw 'Passwords do not match.' }
    @{
        email = $email; name = $name; password = $password
    } | ConvertTo-Json -Compress | & $node $app bootstrap $Config
    if ($LASTEXITCODE -ne 0) { throw "Could not create the $Mode administrator." }
}

$certificatePassword = Secret 'PFX password (press Enter for an unencrypted PFX)'
$certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new(
    $CertificatePath, $certificatePassword, [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
)
try {
    if (!$certificate.HasPrivateKey -or $certificate.NotBefore -gt (Get-Date) -or $certificate.NotAfter -le (Get-Date)) {
        throw 'The PFX must contain a currently valid certificate with its private key.'
    }
} finally { $certificate.Dispose() }

$modes = @(
    @{Name='prod'; Hostname=$ServerName; Port=$ProdPort; Sid='S-1-5-20'},
    @{Name='dev'; Hostname=$DevServerName; Port=$DevPort; Sid='S-1-5-19'}
)
New-ProtectedFolder $InstallRoot @('S-1-5-19','S-1-5-20') @()
foreach ($part in @('Runtime','App','Start-Bonuss.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $part) -Destination $InstallRoot -Recurse
}
$node = Join-Path $InstallRoot 'Runtime\node.exe'
$app = Join-Path $InstallRoot 'App\server.cjs'
$links = Join-Path $InstallRoot 'Links'
[void][IO.Directory]::CreateDirectory($links)
foreach ($m in $modes) {
    $folder = Join-Path $InstallRoot $m.Name
    New-ProtectedFolder $folder @() @($m.Sid)
    Copy-Item -LiteralPath $CertificatePath -Destination (Join-Path $folder 'certificate.pfx')
    $m.Url = "https://$($m.Hostname):$($m.Port)/"
    $config = Join-Path $folder 'config.json'
    $settings = @{
        mode=$m.Name; publicUrl=$m.Url; pfxFile='certificate.pfx';
        pfxPassphrase=$certificatePassword; syncExternal=($m.Name -eq 'prod' -and !$OfflineReferences)
    }
    if ($m.Name -eq 'prod' -and $DocumentsRoot) {
        $settings.documents = @{ root=$DocumentsRoot }
        if ($DocumentsDriveRoot) { $settings.documents.xDriveRoot = $DocumentsDriveRoot }
    }
    Write-Json $config $settings
    if ($m.Name -eq 'prod' -and $UsersArchive) {
        $transfer = Secret 'Encrypted account archive passphrase'
        ConvertTo-Json -InputObject $transfer -Compress | & $node $app import-users $config $UsersArchive
        if ($LASTEXITCODE -ne 0) { throw 'Account transfer failed. The archive and any installed files have been preserved.' }
    } else { Initialize-Admin ($m.Name.ToUpperInvariant()) $config }
    if ($m.Name -eq 'dev' -and $SeedDevDemo) {
        & $node $app seed-demo $config
        if ($LASTEXITCODE -ne 0) { throw 'Could not load the fictional DEV data.' }
    }
}
$certificatePassword = $null
$transfer = $null

# Nothing is opened to the office network until both databases and TLS have been initialized.
foreach ($m in $modes) {
    $upper = $m.Name.ToUpperInvariant()
    $task = "BonussGuarantee-$upper"
    $identity = [Security.Principal.SecurityIdentifier]::new($m.Sid).Translate([Security.Principal.NTAccount]).Value
    $principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType ServiceAccount -RunLevel Limited
    $startScript = Join-Path $InstallRoot 'Start-Bonuss.ps1'
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File `"$startScript`" -InstallRoot `"$InstallRoot`" -Mode $($m.Name)" -WorkingDirectory $InstallRoot
    $settings = New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $task -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $principal -Settings $settings | Out-Null
    Start-ScheduledTask -TaskName $task
    [IO.File]::WriteAllText((Join-Path $links "Bonuss-$upper.url"), "[InternetShortcut]`r`nURL=$($m.Url)`r`n", [Text.Encoding]::ASCII)
}
foreach ($m in $modes) {
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    $ready = $false
    do {
        try {
            $probe = Invoke-WebRequest -UseBasicParsing -Uri ($m.Url + 'healthz') -TimeoutSec 4
            $ready = $probe.StatusCode -eq 200 -and $probe.Content -eq 'ok'
        } catch { Start-Sleep -Seconds 2 }
    } until ($ready -or [DateTime]::UtcNow -ge $deadline)
    if (!$ready) { throw "HTTPS check failed for $($m.Url). Check the internal DNS, certificate trust and $InstallRoot\$($m.Name)\server.log. No firewall rule was added." }
}
foreach ($m in $modes) {
    $upper = $m.Name.ToUpperInvariant()
    New-NetFirewallRule -Name "BonussGuarantee-$upper" -DisplayName "BonussGuarantee $upper (Office LAN)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort $m.Port -Program $node -Profile Domain,Private -RemoteAddress $AllowedRemoteAddress | Out-Null
    Write-Host "$upper  $($m.Url)"
}
Write-Host "Verified HTTPS. Share the shortcuts in $links with office users."
