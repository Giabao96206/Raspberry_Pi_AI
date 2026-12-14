$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
. "$PSScriptRoot/windows-agent.ps1" -Library
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$sid=$identity.User.Value
$session=[Diagnostics.Process]::GetCurrentProcess().SessionId
if ($session -eq 0) { throw 'Run Start-Desktop.cmd from the Windows desktop, not SSH' }
$lockDir=Join-Path $env:LOCALAPPDATA 'ViraRemote'
[IO.Directory]::CreateDirectory($lockDir)|Out-Null
try { $lock=[IO.File]::Open((Join-Path $lockDir 'desktop.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None) }
catch { Write-Host 'Vira Desktop is already running for this account.';exit }
$heartbeat=Join-Path $PSScriptRoot 'state/desktop.json'
if (Test-Path -LiteralPath $heartbeat) {
    $owner=(Get-Acl -LiteralPath $heartbeat).GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($owner -ne $sid) { throw 'Another Windows account is already paired. Ask the device owner to reset pairing.' }
}
$host.UI.RawUI.WindowTitle='Vira Desktop - approved requests only'
Write-Host 'Vira Desktop connected. Keep this window open (you can minimize it).'
$lastApps=0
$loadedAgent=(Get-Item -LiteralPath (Join-Path $PSScriptRoot 'windows-agent.ps1')).LastWriteTimeUtc.Ticks
$loadedFiles=(Get-Item -LiteralPath (Join-Path $PSScriptRoot 'windows-files.ps1')).LastWriteTimeUtc.Ticks
try {
    while ($true) {
        # Only owner-provisioned protected code may update these handlers.
        $agentStamp=(Get-Item -LiteralPath (Join-Path $PSScriptRoot 'windows-agent.ps1')).LastWriteTimeUtc.Ticks
        $fileStamp=(Get-Item -LiteralPath (Join-Path $PSScriptRoot 'windows-files.ps1')).LastWriteTimeUtc.Ticks
        if($agentStamp -ne $loadedAgent -or $fileStamp -ne $loadedFiles){
            . "$PSScriptRoot/windows-agent.ps1" -Library
            $loadedAgent=$agentStamp;$loadedFiles=$fileStamp
        }
        $now=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        if ($now-$lastApps -ge 60) {
            $apps=@(Get-StartApps | Where-Object {$_.AppID -and $_.AppID -notmatch '["\x00-\x1f\x7f]' } | Select-Object -First 1000 Name,AppID)
            Save-Json (Join-Path $PSScriptRoot 'state/apps.json') $apps
            $lastApps=$now
        }
        Save-Json $heartbeat @{sid=$sid;account=$identity.Name;session=$session;at=$now;fileApiVersion=2;winget=[bool](Winget-Path)}
        Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'jobs') -Filter '*.request.json' | Select-Object -First 32 | ForEach-Object {
            $resultFile=$_.FullName.Replace('.request.json','.result.json')
            if (Test-Path -LiteralPath $resultFile) { return }
            try {
                $request=Verified-Request (Read-JsonFile $_.FullName)
                if ($_.Name -cne ($request.id+'.request.json')) { throw 'Request filename does not match signed approval' }
                if ($request.desktopSid -ne $sid -or $request.action -in @('reboot','poweroff')) { throw 'Wrong desktop target' }
                Claim-Nonce $request (Join-Path $lockDir 'used')
                Save-Json $resultFile @{status='running';action=$request.action;id=$request.id} -Private
                $result=Desktop-Action $request
                Save-Json $resultFile @{status='finished';result=$result;id=$request.id} -Private
            } catch { Save-Json $resultFile @{status='failed';error=$_.Exception.Message} -Private }
        }
        Start-Sleep -Seconds 2
    }
} finally { $lock.Dispose() }
