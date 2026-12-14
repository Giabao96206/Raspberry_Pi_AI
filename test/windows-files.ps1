$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
. 'C:\Users\Public\ViraRemote\windows-agent.ps1' -Library
$directory=Join-Path $env:PUBLIC ('ViraFileTest-'+[guid]::NewGuid().ToString())
[IO.Directory]::CreateDirectory($directory)|Out-Null
$checks=0
try{
 foreach($file in @('C:\Windows\x.txt','C:\ProgramData\x.txt','C:\Users\PC\.env','C:\Users\PC\.ssh\id_rsa','C:\Users\PC\AppData\x.txt','C:\Users\PC\Documents\WindowsPowerShell\profile.ps1','C:\Users\PC\x.txt:stream','C:\Users\PC\..\..\Windows\x.txt')){
  $rejected=$false;try{$null=Safe-UserPath $file}catch{$rejected=$true};if(-not $rejected){throw ('Protected path accepted: '+$file)};$checks++
 }
 $file=Join-Path $directory 'notes.txt'
 $id=[guid]::NewGuid().ToString()
 $new=@{action='file_write';id=$id;details=@{path=$file;sha256='new';content='Xin chao Gia Bao'}}
 $result=Change-UserFile $new;if($result.status -ne 'written'){throw 'Create failed'};$checks++
 $read=Read-UserFile @{operation='read';path=$file};if($read.sha256 -ne $result.sha256){throw 'Read hash mismatch'};$checks++
 $stale=@{action='file_write';id=[guid]::NewGuid().ToString();details=@{path=$file;sha256=('0'*64);content='must not overwrite'}}
 $rejected=$false;try{$null=Change-UserFile $stale}catch{$rejected=$true};if(-not $rejected -or [IO.File]::ReadAllText($file) -ne 'Xin chao Gia Bao'){throw 'Stale write was accepted'};$checks++
 $edit=@{action='file_write';id=[guid]::NewGuid().ToString();details=@{path=$file;sha256=$read.sha256;content='Updated fixture'}}
 $result=Change-UserFile $edit;if(-not(Test-Path -LiteralPath $result.backup)){throw 'Backup missing'};if([IO.File]::ReadAllText($result.backup) -ne 'Xin chao Gia Bao'){throw 'Incorrect backup'};$checks++
 [IO.File]::Delete($result.backup)
 $delete=@{action='file_delete';id=[guid]::NewGuid().ToString();details=@{path=$file;sha256=(File-Hash $file)}}
 $deleted=Change-UserFile $delete
 if($deleted.status -ne 'recycled' -or [IO.File]::Exists($file)){throw 'File was not recycled'};$checks++
 $private=Join-Path $directory 'private.json';Save-Json $private @{test='fixture'} -Private
 $acl=Get-Acl -LiteralPath $private
 if($acl.Sddl -match ';;;BU\)'){throw 'Private file accessible to all users'};$checks++
 $s=New-PrivateStream (Join-Path $directory 'unique');$s.Dispose()
 $rejected=$false;try{$s=New-PrivateStream (Join-Path $directory 'unique');$s.Dispose()}catch{$rejected=$true};if(-not $rejected){throw 'Duplicate nonce/request file was overwritten'};$checks++
 $command=@{action='terminal_admin';authorization='human_confirmed';details=@{cwd=$directory;command="Write-Output 'VIRA_READONLY_TERMINAL_TEST'"}}
 $result=Run-Terminal $command
 if($result.status -ne 'completed' -or $result.stdout -notmatch 'VIRA_READONLY_TERMINAL_TEST'){throw ('Terminal result failed: '+($result|ConvertTo-Json -Compress))};$checks++
 @{ok=$true;checks=$checks;scope='temporary fixtures and readonly terminal output'}|ConvertTo-Json -Compress
}finally{[IO.Directory]::Delete($directory,$true)}
