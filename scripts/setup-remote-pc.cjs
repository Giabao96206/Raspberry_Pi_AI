#!/usr/bin/env node
// One-time owner-authorized SSH provisioning. Password is used only in child env.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const envFile=path.join(root,'.env');
const env=require('dotenv').parse(fs.readFileSync(envFile));
const host=env.REMOTE_PC_HOST||'100.81.9.49', user=env.REMOTE_PC_USER||'piuser';
if(!/^[a-zA-Z0-9.-]+$/.test(host)||!/^[a-zA-Z0-9_-]+$/.test(user))throw Error('Invalid SSH destination');
const dir=path.join(root,'data/remote-control');fs.mkdirSync(dir,{recursive:true,mode:0o700});
const known=path.join(dir,'known_hosts');
if(!fs.existsSync(known))throw Error('Pin and verify the SSH host key before setup');
for(const role of ['reader','operator']){
 const file=path.join(dir,role+'_key');
 if(!fs.existsSync(file)){
  const result=spawnSync('/usr/bin/ssh-keygen',['-q','-t','ed25519','-N','','-C','vira-'+role,'-f',file],{encoding:'utf8'});
  if(result.status!==0)throw Error('Could not generate role key');
 }
 fs.chmodSync(file,0o600);
}
const signing=path.join(dir,'approval.pem');
if(!fs.existsSync(signing)){
 const keys=crypto.generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
 fs.writeFileSync(signing,keys.privateKey,{mode:0o600});
}
const jwk=crypto.createPublicKey(fs.readFileSync(signing)).export({format:'jwk'});
const policy={version:2,allowedRoutine:['open_app','open_url','close_app','install_package','file_write','file_delete'],publicKey:{modulus:Buffer.from(jwk.n,'base64url').toString('base64'),exponent:Buffer.from(jwk.e,'base64url').toString('base64')},allowedRead:['capabilities','system','disks','processes','apps','packages','file_read','result'],allowedChanges:['open_app','close_app','open_url','lock','install_package','reboot','poweroff','file_write','file_delete','terminal','terminal_admin']};
const files={};for(const file of ['windows-agent.ps1','windows-desktop.ps1','windows-files.ps1','Start-Desktop.cmd'])files[file]=fs.readFileSync(path.join(root,'remote',file)).toString('base64');
files['policy.json']=Buffer.from(JSON.stringify(policy)).toString('base64');
const keys={};for(const role of ['reader','operator'])keys[role]=fs.readFileSync(path.join(dir,role+'_key.pub'),'utf8').trim();
const script=String.raw`
$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$root=Join-Path $env:PUBLIC 'ViraRemote'
$me=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
[IO.Directory]::CreateDirectory($root)|Out-Null
if((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Invalid install directory'}
& icacls.exe $root /inheritance:r /grant:r (('*'+$me)+':(OI)(CI)F') '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
if($LASTEXITCODE -ne 0){throw 'Cannot protect install directory'}
foreach($property in $bundle.files.PSObject.Properties){
 if($property.Name -notin @('windows-agent.ps1','windows-desktop.ps1','windows-files.ps1','Start-Desktop.cmd','policy.json')){throw 'Unexpected file'}
 $file=Join-Path $root $property.Name
 if((Test-Path -LiteralPath $file) -and ((Get-Item -LiteralPath $file).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid file'}
 $bytes=[Convert]::FromBase64String($property.Value)
 if($property.Name -eq 'policy.json'){$policy=[Text.Encoding]::UTF8.GetString($bytes)|ConvertFrom-Json;$policy|Add-Member -NotePropertyName sshSid -NotePropertyValue $me -Force;$bytes=[Text.Encoding]::UTF8.GetBytes(($policy|ConvertTo-Json -Depth 8 -Compress))}
 [IO.File]::WriteAllBytes($file,$bytes)
}
foreach($name in @('state','jobs')){
 $folder=Join-Path $root $name;[IO.Directory]::CreateDirectory($folder)|Out-Null
 if((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Invalid data directory'}
 & icacls.exe $folder /inheritance:r /grant:r (('*'+$me)+':(OI)(CI)F') '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(RX,W)' '*S-1-5-32-545:(OI)(CI)(IO)R' '*S-1-3-0:(OI)(CI)(IO)F' | Out-Null
 if($LASTEXITCODE -ne 0){throw 'Cannot protect desktop queue'}
}
$ssh=Join-Path $env:USERPROFILE '.ssh';[IO.Directory]::CreateDirectory($ssh)|Out-Null
$principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$authorized=Join-Path $ssh 'authorized_keys'
if($isAdmin){$authorized=Join-Path $env:ProgramData 'ssh/administrators_authorized_keys'}
$lines=@();if(Test-Path -LiteralPath $authorized){$lines=@([IO.File]::ReadAllLines($authorized)|Where-Object {$_ -notmatch ' vira-(reader|operator)$'})}
foreach($role in @('reader','operator')){
 $command='powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File '+($root.Replace('\','/')+'/windows-agent.ps1')+' -Role '+$role
 # The fixed install directory has no spaces. Key options restrict all shell and forwarding access.
 if($command -match '[\r\n"]'){throw 'Invalid forced command'}
 $lines+=('restrict,command="'+$command+'" '+$bundle.keys.$role)
}
[IO.File]::WriteAllLines($authorized,[string[]]$lines,(New-Object Text.UTF8Encoding($false)))
if($isAdmin){
 & icacls.exe $authorized /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null
}else{
 & icacls.exe $authorized /inheritance:r /grant:r (('*'+$me)+':F') '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null
}
if($LASTEXITCODE -ne 0){throw 'Cannot protect authorized keys'}
@{ok=$true;directory=$root;account=[Environment]::UserName;desktopLauncher=(Join-Path $root 'Start-Desktop.cmd')}|ConvertTo-Json -Compress
`;
const args=['-T','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+known,'-o','GlobalKnownHostsFile=/dev/null','-o','PreferredAuthentications=password','-o','PubkeyAuthentication=no','-o','NumberOfPasswordPrompts=1','-o','ConnectTimeout=6',user+'@'+host,'powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand '+Buffer.from("$bundle=[Console]::In.ReadLine()|ConvertFrom-Json; & ([scriptblock]::Create([string]$bundle.setup))",'utf16le').toString('base64')];
if(!env.PASS_WIN)throw Error('PASS_WIN is missing');
const result=spawnSync('/usr/bin/ssh',args,{cwd:root,input:JSON.stringify({files,keys,setup:script})+'\n',encoding:'utf8',timeout:45000,maxBuffer:200000,env:{PATH:'/usr/bin:/bin',HOME:process.env.HOME,DISPLAY:'vira',SSH_ASKPASS:path.join(root,'scripts/remote-ssh-askpass.py'),SSH_ASKPASS_REQUIRE:'force',PASS_WIN:env.PASS_WIN}});
if(result.status!==0){process.stderr.write((result.stderr||result.stdout||('SSH setup failed: '+(result.error?.code||result.status))).slice(0,3000));process.exit(1);}
process.stdout.write(result.stdout);
const updates={REMOTE_PC_ENABLED:'true',REMOTE_PC_HOST:host,REMOTE_PC_USER:user,REMOTE_PC_KNOWN_HOSTS:known,REMOTE_PC_READER_KEY:path.join(dir,'reader_key'),REMOTE_PC_OPERATOR_KEY:path.join(dir,'operator_key'),REMOTE_PC_APPROVAL_KEY:signing};
let text=fs.readFileSync(envFile,'utf8');
const backup=path.join(root,'data/memory/config-backups');fs.mkdirSync(backup,{recursive:true,mode:0o700});fs.writeFileSync(path.join(backup,'remote-pc-'+Date.now()+'.env'),text,{mode:0o600});
for(const [key,value] of Object.entries(updates)){const line=key+'='+JSON.stringify(value);const re=new RegExp('^'+key+'=.*$','m');text=re.test(text)?text.replace(re,()=>line):text.trimEnd()+'\n'+line+'\n';}
fs.writeFileSync(envFile,text,{mode:0o600});fs.chmodSync(envFile,0o600);
console.log('Remote role keys configured; password is not used by runtime tools.');
