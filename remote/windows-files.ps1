# Loaded by the fixed SSH agent; no untrusted expression evaluation in file APIs.
function Safe-UserPath([string]$InputPath,[switch]$Directory) {
    if (-not $InputPath -or $InputPath.Length -gt 1000 -or $InputPath -notmatch '^[A-Za-z]:[\\/]' -or $InputPath.Substring(2) -match '[:*?"<>|\x00-\x1f]' -or $InputPath -match '~[0-9]') { throw 'Use an absolute local Windows path; device paths, shares, ADS and wildcards are unavailable' }
    $full=[IO.Path]::GetFullPath($InputPath)
    $segments=$full.Substring(3).Split('\')
    foreach($segment in $segments){if($segment -match '[. ]$' -or $segment -match '^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)'){throw 'Invalid file path'}}
    $protected=@($env:WINDIR,$env:ProgramFiles,${env:ProgramFiles(x86)},$env:ProgramData,$script:Root)
    foreach($root in $protected){if($root -and ($full.Equals($root,[StringComparison]::OrdinalIgnoreCase) -or $full.StartsWith($root.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase))){throw 'Protected system/configuration path; use a separately confirmed terminal action if appropriate'}}
    if($full -match '(?i)(?:^|\\)(?:\.env(?:\.[^\\]*)?|\.ssh|\.git|\.aws|\.azure|\.gnupg|AppData|WindowsPowerShell|PowerShell|\.config|\.npmrc|\.pypirc|\.netrc|\.gitconfig|NTUSER\.[^\\]*|credentials(?:\.[^\\]*)?|secrets?(?:\.[^\\]*)?|id_rsa|id_ed25519|[^\\]*\.(?:pem|key|pfx|p12)|(?:gmail-)?token\.json)(?:\\|$)'){throw 'Private credentials/configuration paths are not exposed to file tools'}
    $part=$full
    while($part){
        if(Test-Path -LiteralPath $part){if((Get-Item -Force -LiteralPath $part).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse points and symbolic links are unavailable for file operations'}}
        $parent=[IO.Path]::GetDirectoryName($part.TrimEnd('\'));if($parent -eq $part){break};$part=$parent
    }
    if(-not $Directory -and (Test-Path -LiteralPath $full -PathType Container)){throw 'This operation accepts one file, not a directory'}
    return $full
}
function File-Hash([string]$Path){return (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()}
function Read-UserFile($Request){
    $file=Safe-UserPath ([string]$Request.path) -Directory:($Request.operation -eq 'list')
    if($Request.operation -eq 'list'){
        if(-not(Test-Path -LiteralPath $file -PathType Container)){throw 'Directory does not exist'}
        $items=@(Get-ChildItem -LiteralPath $file | Select-Object -First 120 | ForEach-Object {
            try{$safe=Safe-UserPath $_.FullName -Directory;@{name=$_.Name;path=$safe;directory=$_.PSIsContainer;bytes=$(if($_.PSIsContainer){$null}else{$_.Length})}}catch{}
        })
        return @{path=$file;items=$items;limit=120}
    }
    if($Request.operation -eq 'stat'){ $info=Get-Item -LiteralPath $file; if($info.Length -gt 2147483648){throw 'Hashing limit is 2 GiB'}; return @{path=$file;bytes=$info.Length;sha256=(File-Hash $file)} }
    if($Request.operation -ne 'read'){throw 'Unsupported read operation'}
    $info=Get-Item -LiteralPath $file
    if($info.Length -gt 1048576){throw 'File exceeds the 1 MiB reading limit'}
    $bytes=[IO.File]::ReadAllBytes($file)
    if($bytes.Length -gt 1048576){throw 'File grew beyond reading limit'}
    $hash=[Security.Cryptography.SHA256]::Create();try{$sha=([BitConverter]::ToString($hash.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$hash.Dispose()}
    return @{path=$file;sha256=$sha;bytes=$bytes.Length;data=[Convert]::ToBase64String($bytes);extension=[IO.Path]::GetExtension($file).ToLowerInvariant()}
}
function Validate-FileChange($Request){
    $body=$Request.details
    $file=Safe-UserPath ([string]$body.path)
    if($Request.action -eq 'file_write'){
        if($body.content -isnot [string] -or [Text.Encoding]::UTF8.GetByteCount($body.content) -gt 48000){throw 'UTF-8 content limit is 48000 bytes'}
        if([IO.Path]::GetExtension($file) -notmatch '(?i)^\.(txt|md|csv|json|xml|html|css|js|ts|py|ps1|c|cpp|h|yaml|yml|ini|log|sh|sql)$'){throw 'Writing is restricted to text/source file formats'}
        if($body.sha256 -ne 'new' -and $body.sha256 -notmatch '^[0-9a-f]{64}$'){throw 'Read the file hash first, or use new for creating a file'}
    }elseif($Request.action -eq 'file_delete'){
        if($body.sha256 -notmatch '^[0-9a-f]{64}$'){throw 'Read the exact file hash before deletion'}
    }else{throw 'Invalid file action'}
    return $file
}
function Change-UserFile($Request){
    $file=Validate-FileChange $Request
    $body=$Request.details
    $exists=[IO.File]::Exists($file)
    if($body.sha256 -eq 'new'){if($exists){throw 'File already exists; it was not overwritten'}}
    elseif(-not $exists -or (File-Hash $file) -ne $body.sha256){throw 'File changed since reading; read it again before editing/deleting'}
    if($Request.action -eq 'file_delete'){
        Add-Type -AssemblyName Microsoft.VisualBasic
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($file,[Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,[Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin,[Microsoft.VisualBasic.FileIO.UICancelOption]::ThrowException)
        return @{status='recycled';path=$file}
    }
    $backup=$null
    if($exists){
        $backupDir=Join-Path $env:LOCALAPPDATA 'ViraRemote/backups';[IO.Directory]::CreateDirectory($backupDir)|Out-Null
        $backup=Join-Path $backupDir ($Request.id+'.bak');[IO.File]::Copy($file,$backup,$false)
    }
    $temp=Join-Path ([IO.Path]::GetDirectoryName($file)) ('.vira-'+$Request.id+'.tmp')
    try{
        $stream=[IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try{$bytes=(New-Object Text.UTF8Encoding($false)).GetBytes([string]$body.content);$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
        if($exists){if((File-Hash $file) -ne $body.sha256){throw 'File changed while preparing the edit'};[IO.File]::Replace($temp,$file,[NullString]::Value)}else{[IO.File]::Move($temp,$file)}
    }finally{if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}}
    return @{status='written';path=$file;sha256=(File-Hash $file);backup=$backup}
}
function Validate-Terminal($Request){
    if($Request.authorization -ne 'human_confirmed'){throw 'General terminal commands require direct human confirmation'}
    if($Request.details.command -isnot [string] -or -not $Request.details.command.Trim() -or $Request.details.command.Length -gt 6000){throw 'Command must contain 1-6000 characters'}
    if($Request.details.command.Contains([char]0)){throw 'Invalid command'}
    return (Safe-UserPath ([string]$Request.details.cwd) -Directory)
}
function Run-Terminal($Request){
    $cwd=Validate-Terminal $Request
    $admin=(New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if($Request.action -eq 'terminal' -and $admin){throw 'Start Vira Desktop without Run as administrator; admin execution needs its separate confirmed action'}
    if($Request.action -eq 'terminal_admin' -and -not $admin){throw 'Admin account required'}
    $script="[Console]::OutputEncoding=New-Object Text.UTF8Encoding(`$false);`$ErrorActionPreference='Stop';`$ProgressPreference='SilentlyContinue';`n"+[string]$Request.details.command
    $start=New-Object Diagnostics.ProcessStartInfo
    $start.FileName=Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $start.Arguments='-NoLogo -NoProfile -NonInteractive -EncodedCommand '+[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    $start.WorkingDirectory=$cwd;$start.UseShellExecute=$false;$start.CreateNoWindow=$true
    $start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
    # Bound output while draining both pipes concurrently to avoid child deadlock.
    if(-not ('ViraPipe' -as [type])){Add-Type -TypeDefinition @'
using System; using System.IO; using System.Text; using System.Threading.Tasks;
public static class ViraPipe { public static async Task<string> Read(StreamReader reader) { var b=new char[2048]; var s=new StringBuilder(); int n; while((n=await reader.ReadAsync(b,0,b.Length))>0) { if(s.Length<12000)s.Append(b,0,Math.Min(n,12000-s.Length)); } return s.ToString(); } }
'@|Out-Null}
    $process=New-Object Diagnostics.Process;$process.StartInfo=$start
    try{
        $null=$process.Start();$stdout=[ViraPipe]::Read($process.StandardOutput);$stderr=[ViraPipe]::Read($process.StandardError)
        $timedOut=-not $process.WaitForExit(20000)
        if($timedOut){& "$env:WINDIR/System32/taskkill.exe" /PID $process.Id /T /F 2>&1|Out-Null;$null=$process.WaitForExit(2000)}
        $out='';$err='';if($stdout.Wait(1000)){$out=$stdout.Result};if($stderr.Wait(1000)){$err=$stderr.Result}
        return @{status=$(if($timedOut){'timed_out'}elseif($process.ExitCode -eq 0){'completed'}else{'failed'});exitCode=$(if($process.HasExited){$process.ExitCode}else{$null});stdout=$out;stderr=$err;outputLimit=12000;cwd=$cwd;administrator=$admin}
    }finally{$process.Dispose()}
}
