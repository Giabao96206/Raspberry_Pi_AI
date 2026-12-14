param([ValidateSet('reader','operator')][string]$Role='reader',[switch]$Library)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false)
$script:Root=$PSScriptRoot
. "$PSScriptRoot/windows-files.ps1"

function Read-JsonFile([string]$Path) {
    if ((Get-Item -LiteralPath $Path).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse points are not accepted' }
    if ((Get-Item -LiteralPath $Path).Length -gt 520000) { throw 'JSON file exceeds limit' }
    return ([IO.File]::ReadAllText($Path,[Text.Encoding]::UTF8) | ConvertFrom-Json)
}
function Read-Policy { return Read-JsonFile (Join-Path $script:Root 'policy.json') }
function Desktop-State([switch]$AllowStale) {
    try {
        $file=Join-Path $script:Root 'state/desktop.json'
        $value=Read-JsonFile $file
        $owner=(Get-Acl -LiteralPath $file).GetOwner([Security.Principal.SecurityIdentifier]).Value
        $now=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        if ($owner -ne $value.sid -or ($now-[long]$value.at) -lt 0 -or ((-not $AllowStale) -and ($now-[long]$value.at) -gt 10) -or $value.session -eq 0) { return $null }
        return $value
    } catch { return $null }
}
function Verified-Request($Envelope) {
    $policy=Read-Policy
    if (-not $Envelope.payload -or -not $Envelope.signature -or $Envelope.payload.Length -gt 160000) { throw 'Signed human approval is required' }
    $rsa=[Security.Cryptography.RSA]::Create()
    try {
        $parameters=New-Object Security.Cryptography.RSAParameters
        $parameters.Modulus=[Convert]::FromBase64String($policy.publicKey.modulus)
        $parameters.Exponent=[Convert]::FromBase64String($policy.publicKey.exponent)
        $rsa.ImportParameters($parameters)
        $valid=$rsa.VerifyData([Text.Encoding]::ASCII.GetBytes([string]$Envelope.payload),[Convert]::FromBase64String($Envelope.signature),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
        if (-not $valid) { throw 'Invalid approval signature' }
    } finally { $rsa.Dispose() }
    $request=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Envelope.payload)) | ConvertFrom-Json)
    $now=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    if ([string]$request.id -notmatch '^[0-9a-f-]{36}$' -or [long]$request.expiresAt -lt $now -or [long]$request.issuedAt -gt ($now+10) -or ([long]$request.expiresAt-[long]$request.issuedAt) -gt 120) { throw 'Expired or invalid approval' }
    if (@($policy.allowedChanges) -notcontains [string]$request.action) { throw 'Action is not granted by PC policy' }
    if ($request.authorization -eq 'policy_routine') {
        if (@($policy.allowedRoutine) -notcontains [string]$request.action) { throw 'This action requires direct human confirmation' }
    } elseif ($request.authorization -ne 'human_confirmed') { throw 'Missing authorization policy' }
    switch ([string]$request.action) {
        {$_ -in @('file_write','file_delete')} { $null=Validate-FileChange $request }
        {$_ -in @('terminal','terminal_admin')} { $null=Validate-Terminal $request }
        'open_app' { if (-not $request.target -or $request.target.Length -gt 512 -or $request.target -match '["\x00-\x1f\x7f]') { throw 'Invalid application ID' } }
        'close_app' { if (@('notepad','calculator','edge') -notcontains $request.target) { throw 'Only configured application windows can be closed' } }
        'open_url' { $uri=[Uri]$request.target; if (-not $uri.IsAbsoluteUri -or $uri.Scheme -notin @('http','https') -or $uri.UserInfo -or $request.target.Length -gt 1200) { throw 'Only HTTP(S) URLs without credentials are permitted' } }
        'install_package' { if ($request.target -notmatch '^[A-Za-z0-9][A-Za-z0-9._+-]{1,127}$') { throw 'Invalid winget package ID' } }
        {$_ -in @('lock','reboot','poweroff')} { if ($request.target) { throw 'Action takes no target' } }
        default { throw 'Unsupported action' }
    }
    return $request
}
function Claim-Nonce($Request,[string]$Directory) {
    [IO.Directory]::CreateDirectory($Directory) | Out-Null
    $file=Join-Path $Directory ($Request.id+'.used')
    $stream=[IO.File]::Open($file,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    $stream.Dispose()
}
function New-PrivateStream([string]$Path,[string]$DesktopSid) {
    $security=New-Object Security.AccessControl.FileSecurity
    $security.SetAccessRuleProtection($true,$false)
    $current=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $security.SetOwner($current)
    $ids=@($current.Value,'S-1-5-18','S-1-5-32-544',(Read-Policy).sshSid,$DesktopSid)|Where-Object {$_}|Select-Object -Unique
    foreach($id in $ids){
        $sid=New-Object Security.Principal.SecurityIdentifier($id)
        $rule=New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','Allow')
        $security.AddAccessRule($rule)
    }
    return [IO.FileStream]::new($Path,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$security)
}
function Save-Json([string]$Path,$Value,[switch]$Private) {
    $temporary=$Path+'.'+[Guid]::NewGuid().ToString()+'.tmp'
    if($Private){
        $stream=New-PrivateStream $temporary
        try{$bytes=[Text.Encoding]::UTF8.GetBytes(($Value|ConvertTo-Json -Depth 8 -Compress));$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
    }else{[IO.File]::WriteAllText($temporary,($Value|ConvertTo-Json -Depth 8 -Compress),(New-Object Text.UTF8Encoding($false)))}
    Move-Item -LiteralPath $temporary -Destination $Path -Force
}
function Winget-Path {
    $file=Join-Path $env:LOCALAPPDATA 'Microsoft/WindowsApps/winget.exe'
    if (Test-Path -LiteralPath $file) { return $file }
    return $null
}
function Native-Stats {
    if (-not ('ViraNativeStats' -as [type])) {
        Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class ViraNativeStats {
 [StructLayout(LayoutKind.Sequential)] public class Memory { public uint length=64,load; public ulong total,available,totalPage,availablePage,totalVirtual,availableVirtual,extended; }
 [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GlobalMemoryStatusEx([In,Out] Memory value);
 [DllImport("kernel32.dll")] public static extern ulong GetTickCount64();
 [DllImport("kernel32.dll")] public static extern bool GetSystemTimes(out long idle,out long kernel,out long user);
}
'@ | Out-Null
    }
    $memory=New-Object ViraNativeStats+Memory
    if (-not [ViraNativeStats]::GlobalMemoryStatusEx($memory)) { throw 'Memory counters unavailable' }
    [long]$i1=0;[long]$k1=0;[long]$u1=0;[long]$i2=0;[long]$k2=0;[long]$u2=0
    $first=[ViraNativeStats]::GetSystemTimes([ref]$i1,[ref]$k1,[ref]$u1);Start-Sleep -Milliseconds 200
    $second=[ViraNativeStats]::GetSystemTimes([ref]$i2,[ref]$k2,[ref]$u2)
    $total=($k2-$k1)+($u2-$u1);$cpu=$null
    if ($first -and $second -and $total -gt 0) { $cpu=[Math]::Round((1-($i2-$i1)/$total)*100,1) }
    return @{os=[Environment]::OSVersion.VersionString;account=[Environment]::UserName;cores=[Environment]::ProcessorCount;cpuPercent=$cpu;ramTotalBytes=$memory.total;ramAvailableBytes=$memory.available;uptimeSeconds=[Math]::Round([ViraNativeStats]::GetTickCount64()/1000);measuredAt=[DateTime]::UtcNow.ToString('o')}
}
function Read-Apps([string]$Query) {
    $desktop=Desktop-State
    if (-not $desktop) { return @{desktopReady=$false;apps=@();reason='Start the desktop bridge on the Windows screen first'} }
    $apps=Read-JsonFile (Join-Path $script:Root 'state/apps.json')
    $owner=(Get-Acl -LiteralPath (Join-Path $script:Root 'state/apps.json')).GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($owner -ne $desktop.sid) { throw 'Application catalog owner differs from paired desktop' }
    return @{desktopReady=$true;account=$desktop.account;apps=@($apps | Where-Object { -not $Query -or $_.Name.IndexOf($Query,[StringComparison]::OrdinalIgnoreCase) -ge 0 -or $_.AppID.IndexOf($Query,[StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 40)}
}
function Read-Request($Request) {
    $policy=Read-Policy
    if (@($policy.allowedRead) -notcontains [string]$Request.action) { throw 'Read action denied by policy' }
    switch ([string]$Request.action) {
        'capabilities' { $desktop=Desktop-State;return @{role=$Role;account=[Environment]::UserName;allowedRead=$policy.allowedRead;allowedChanges=$(if($Role -eq 'operator'){$policy.allowedChanges}else{@()});confirmationRequired=$false;allowedRoutine=$policy.allowedRoutine;confirmationRequiredFor=@($policy.allowedChanges|Where-Object {$_ -notin @($policy.allowedRoutine)});desktop=$desktop;clock=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds();installScope='current user only';arbitraryShell='human confirmation required';fileAccess='ordinary files; protected paths denied'} }
        'file_read' { return Read-UserFile $Request }
        'system' { return Native-Stats }
        'disks' { return @([IO.DriveInfo]::GetDrives() | Where-Object {$_.DriveType -eq 'Fixed' -and $_.IsReady} | ForEach-Object {@{drive=$_.Name;totalBytes=$_.TotalSize;freeBytes=$_.AvailableFreeSpace}}) }
        'processes' { return @(Get-Process | ForEach-Object {try{[pscustomobject]@{id=$_.Id;name=$_.ProcessName;memoryBytes=$_.WorkingSet64;cpuSeconds=$_.CPU}}catch{}} | Sort-Object memoryBytes -Descending | Select-Object -First 40) }
        'apps' { return Read-Apps ([string]$Request.query) }
        'packages' { if (-not (Winget-Path)) { return @{available=$false;reason='winget unavailable for SSH account; desktop bridge can install in the logged-in account'} };$query=[string]$Request.query;if($query.Length -gt 100 -or $query -match '[\r\n]') {throw 'Invalid search'};$out=& (Winget-Path) search --query $query --source winget --disable-interactivity 2>&1 | Out-String;return @{exitCode=$LASTEXITCODE;output=$out.Substring(0,[Math]::Min(14000,$out.Length))} }
    }
}
function Desktop-Action($Request) {
    switch ([string]$Request.action) {
        {$_ -in @('file_write','file_delete')} { return Change-UserFile $Request }
        'terminal' { return Run-Terminal $Request }
        'open_app' {
            $app=@(Get-StartApps | Where-Object {$_.AppID -ceq $Request.target})
            if ($app.Count -ne 1) { throw 'Application is not in the current Windows application catalog' }
            Start-Process -FilePath "$env:WINDIR/explorer.exe" -ArgumentList @(('"shell:AppsFolder\'+$app[0].AppID+'"')) | Out-Null
            return @{status='launch_requested';app=$app[0].Name}
        }
        'open_url' { Start-Process -FilePath ([string]$Request.target) | Out-Null;return @{status='navigation_requested'} }
        'close_app' {
            $names=@{notepad='notepad';calculator='CalculatorApp';edge='msedge'}
            $count=0;Get-Process -Name $names[[string]$Request.target] -ErrorAction SilentlyContinue | Where-Object {$_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId} | ForEach-Object {if($_.CloseMainWindow()){$count++}}
            return @{status='close_requested';windows=$count;note='Unsaved-work dialogs are not dismissed or forced'}
        }
        'lock' { Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class ViraLock { [DllImport("user32.dll")] public static extern bool LockWorkStation(); }' -ErrorAction SilentlyContinue | Out-Null; if(-not [ViraLock]::LockWorkStation()){throw 'Windows refused desktop lock'};return @{status='lock_requested'} }
        'install_package' {
            $winget=Winget-Path;if(-not $winget){throw 'Install Microsoft App Installer for this Windows account first'}
            $output=& $winget install --id ([string]$Request.target) --exact --source winget --scope user --silent --disable-interactivity --accept-source-agreements --accept-package-agreements 2>&1 | Out-String
            $exit=$LASTEXITCODE
            return @{status=$(if($exit -eq 0){'installed'}else{'installer_failed'});exitCode=$exit;package=$Request.target;scope='user';output=$output.Substring(0,[Math]::Min(1200,$output.Length))}
        }
        default { throw 'Unsupported desktop action' }
    }
}
function Invoke-Change($Envelope) {
    $request=Verified-Request $Envelope
    if ($request.action -eq 'terminal_admin') {
        Claim-Nonce $request (Join-Path $script:Root 'used')
        $directory=Join-Path $script:Root 'admin-jobs';[IO.Directory]::CreateDirectory($directory)|Out-Null
        $result=Run-Terminal $request
        Save-Json (Join-Path $directory ($request.id+'.result.json')) $result -Private
        return @{status='terminal_result';id=$request.id;result=$result}
    }
    if ($request.action -in @('reboot','poweroff')) {
        Claim-Nonce $request (Join-Path $script:Root 'used')
        & "$env:WINDIR/System32/shutdown.exe" $(if($request.action -eq 'reboot'){'/r'}else{'/s'}) /t 10 /d p:0:0
        if ($LASTEXITCODE -ne 0) { throw 'Windows denied power operation in this account' }
        return @{status='power_request_accepted';delaySeconds=10}
    }
    $desktop=Desktop-State
    if (-not $desktop -or $request.desktopSid -ne $desktop.sid) { throw 'Approved desktop session is unavailable or changed; start the desktop bridge first' }
    $file=Join-Path $script:Root ('jobs/'+$request.id+'.request.json')
    $stream=New-PrivateStream $file $desktop.sid
    try { $bytes=[Text.Encoding]::UTF8.GetBytes(($Envelope|ConvertTo-Json -Compress));$stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
    return @{status='queued';id=$request.id;account=$desktop.account}
}
if ($Library) { return }
try {
    if ($env:SSH_ORIGINAL_COMMAND -ne 'vira-rpc') { throw 'Only the vira-rpc protocol is permitted for this SSH key' }
    $line=[Console]::In.ReadLine()
    if (-not $line -or $line.Length -gt 200000) { throw 'Invalid request size' }
    $request=$line | ConvertFrom-Json
    if ($request.action -eq 'result') {
        if ($request.id -notmatch '^[0-9a-f-]{36}$') { throw 'Invalid request ID' }
        $file=Join-Path $script:Root ('jobs/'+$request.id+'.result.json')
        $adminFile=Join-Path $script:Root ('admin-jobs/'+$request.id+'.result.json')
        if(Test-Path -LiteralPath $adminFile){$result=Read-JsonFile $adminFile}
        elseif (-not (Test-Path -LiteralPath $file)) { $result=@{status='pending'} }
        else {
            $desktop=Desktop-State -AllowStale;$owner=(Get-Acl -LiteralPath $file).GetOwner([Security.Principal.SecurityIdentifier]).Value
            if (-not $desktop -or $owner -ne $desktop.sid) { throw 'Desktop result owner does not match the paired account' }
            $result=Read-JsonFile $file
        }
    } elseif ($request.payload) {
        if ($Role -ne 'operator') { throw 'Reader key cannot execute changes' }
        $result=Invoke-Change $request
    } else { $result=Read-Request $request }
    @{ok=$true;result=$result}|ConvertTo-Json -Depth 10 -Compress
} catch { @{ok=$false;error=$_.Exception.Message}|ConvertTo-Json -Compress;exit 1 }
