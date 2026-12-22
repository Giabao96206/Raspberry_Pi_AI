#!/usr/bin/env node
// Owner-authorized setup. Runtime uses a token over Tailscale, never SSH passwords.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { gzipSync } = require('node:zlib');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const envFile = path.join(root, '.env');
const env = require('dotenv').parse(fs.readFileSync(envFile));
const host = env.REMOTE_PC_HOST;
const user = env.REMOTE_PC_USER;
if (!/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(host || '') || !/^[a-zA-Z0-9_-]+$/.test(user || '')) throw Error('Cần REMOTE_PC_HOST là IP Tailscale và REMOTE_PC_USER.');
if (!env.PASS_WIN || !env.REMOTE_PC_KNOWN_HOSTS) throw Error('Cần thông tin SSH đã cấu hình để cài lên PC.');
const token = env.ZALO_AGENT_TOKEN || crypto.randomBytes(32).toString('hex');
if (token.length < 32) throw Error('ZALO_AGENT_TOKEN quá ngắn.');
const port = 8766;
const files = {};
for (const name of ['package.json', 'browser.cjs', 'editable-text.cjs', 'service.cjs', 'server.cjs', 'calibrate.cjs', 'Start-Zalo.cmd', 'Install-Zalo.cmd']) {
  files[name] = fs.readFileSync(path.join(root, 'remote/zalo-agent', name)).toString('base64');
}
let piIp = '';
try { piIp = execFileSync('tailscale', ['ip', '-4'], { encoding: 'utf8', timeout: 5000 }).trim(); } catch {}
if (!/^100\.\d+\.\d+\.\d+$/.test(piIp)) throw Error('Chưa tìm thấy IP Tailscale của Pi.');
const setup = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$dest=Join-Path $env:PUBLIC 'ViraZalo'
[IO.Directory]::CreateDirectory($dest)|Out-Null
if((Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Invalid install folder'}
if($bundle.restart){
 $agentUrl='http://'+$bundle.config.host+':'+$bundle.config.port
 $agentHeaders=@{Authorization=('Bearer '+$bundle.config.token)}
 $live=$null
 try{$live=Invoke-RestMethod -Uri ($agentUrl+'/health') -Headers $agentHeaders -TimeoutSec 5}catch{}
 if($live -and $live.pending -gt 0){throw 'Zalo has active jobs; finish them before updating'}
 $closed=$false
 if($live){
  try{Invoke-RestMethod -Method Post -Uri ($agentUrl+'/api/zalo/shutdown') -Headers $agentHeaders -TimeoutSec 5|Out-Null;$closed=$true;Start-Sleep -Seconds 3}
  catch{if(!$_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 404){throw 'Cannot safely close Zalo; active or unverified jobs must finish before updating'}}
 }
 $existingTask=Get-ScheduledTask -TaskName 'ViraZaloWeb' -ErrorAction SilentlyContinue
 if($existingTask -and !$closed){
  if($existingTask.Actions.Arguments -ne ('"'+(Join-Path $dest 'server.cjs')+'"')){throw 'Task name belongs to another program'}
  Stop-ScheduledTask -TaskName 'ViraZaloWeb'
  Start-Sleep -Seconds 2
 }
}
foreach($property in $bundle.files.PSObject.Properties){
 $file=Join-Path $dest $property.Name
 if((Test-Path -LiteralPath $file) -and ((Get-Item -LiteralPath $file).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid install file'}
 [IO.File]::WriteAllBytes($file,[Convert]::FromBase64String($property.Value))
}
$configPath=Join-Path $dest 'config.json'
if((Test-Path -LiteralPath $configPath) -and ((Get-Item -LiteralPath $configPath).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid config file'}
$config=$bundle.config
if(Test-Path -LiteralPath $configPath){
 $existing=[IO.File]::ReadAllText($configPath)|ConvertFrom-Json
 if($existing.selectors){$config|Add-Member -NotePropertyName selectors -NotePropertyValue $existing.selectors -Force}
}
[IO.File]::WriteAllText($configPath,($config|ConvertTo-Json -Depth 8),(New-Object Text.UTF8Encoding($false)))
$node=Get-Command node.exe -ErrorAction SilentlyContinue
$npm=Get-Command npm.cmd -ErrorAction SilentlyContinue
if(!$node -or !$npm){throw 'Can cai Node.js 20+ tren Windows roi chay Install-Zalo.cmd trong ViraZalo.'}
Set-Location -LiteralPath $dest
$installedPackage=Join-Path $dest 'node_modules/playwright/package.json'
$wantedVersion=([IO.File]::ReadAllText((Join-Path $dest 'package.json'))|ConvertFrom-Json).dependencies.playwright
$installedVersion=''
if(Test-Path -LiteralPath $installedPackage){$installedVersion=([IO.File]::ReadAllText($installedPackage)|ConvertFrom-Json).version}
if($installedVersion -ne $wantedVersion){
 & $npm.Source install --omit=dev --ignore-scripts --no-audit
 if($LASTEXITCODE -ne 0){throw 'npm install failed'}
}
$env:PLAYWRIGHT_BROWSERS_PATH=Join-Path $dest 'browsers'
[IO.Directory]::CreateDirectory($env:PLAYWRIGHT_BROWSERS_PATH)|Out-Null
$cache=Join-Path $env:LOCALAPPDATA 'ms-playwright'
if(Test-Path -LiteralPath $cache){
 foreach($folder in Get-ChildItem -LiteralPath $cache -Directory){
  if($folder.Name -match '^(chromium|chromium_headless_shell|ffmpeg)-\d+$' -and !(Test-Path -LiteralPath (Join-Path $env:PLAYWRIGHT_BROWSERS_PATH $folder.Name))){Copy-Item -LiteralPath $folder.FullName -Destination $env:PLAYWRIGHT_BROWSERS_PATH -Recurse}
 }
}
& node.exe (Join-Path $dest 'node_modules/playwright/cli.js') install chromium --no-shell
if($LASTEXITCODE -ne 0){throw 'Chromium install failed'}
$desktopAccount=(Get-CimInstance Win32_ComputerSystem).UserName
if($desktopAccount){
 & icacls.exe $dest /grant ($desktopAccount+':(OI)(CI)M') /T /Q | Out-Null
 if($LASTEXITCODE -ne 0){throw 'Cannot grant desktop account access to Zalo profile'}
}
$rule='Vira-Zalo-Tailscale'
if(!(Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue)){
 New-NetFirewallRule -DisplayName $rule -Direction Inbound -Action Allow -Protocol TCP -LocalPort $bundle.config.port -LocalAddress $bundle.config.host -RemoteAddress $bundle.piIp -Profile Any|Out-Null
}
if($desktopAccount -and !(Get-NetTCPConnection -LocalPort $bundle.config.port -State Listen -ErrorAction SilentlyContinue)){
 $taskAction=New-ScheduledTaskAction -Execute $node.Source -Argument ('"'+(Join-Path $dest 'server.cjs')+'"') -WorkingDirectory $dest
 $principal=New-ScheduledTaskPrincipal -UserId $desktopAccount -LogonType Interactive -RunLevel Limited
 $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
 Register-ScheduledTask -TaskName 'ViraZaloWeb' -Action $taskAction -Principal $principal -Settings $settings -Force|Out-Null
 Start-ScheduledTask -TaskName 'ViraZaloWeb'
}
Write-Output ('ZALO_INSTALL_OK '+$dest+'; Open Start-Zalo.cmd on the interactive desktop and scan the QR code.')
`;
// Keep the SSH stdin line short enough for Windows console-backed pipe buffers.
const bootstrap = '$chunks=[Text.StringBuilder]::new();while($true){$line=[Console]::In.ReadLine();if($null -eq $line -or $line -eq ""){break};[void]$chunks.Append($line)};$bytes=[Convert]::FromBase64String($chunks.ToString());$stream=[IO.MemoryStream]::new($bytes);$gzip=[IO.Compression.GZipStream]::new($stream,[IO.Compression.CompressionMode]::Decompress);$reader=[IO.StreamReader]::new($gzip,[Text.Encoding]::UTF8);$bundle=$reader.ReadToEnd()|ConvertFrom-Json;$reader.Dispose(); & ([scriptblock]::Create([string]$bundle.setup))';
const encoded = Buffer.from(bootstrap, 'utf16le').toString('base64');
const args = ['-T', '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=' + path.resolve(root, env.REMOTE_PC_KNOWN_HOSTS), '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'PreferredAuthentications=password', '-o', 'PubkeyAuthentication=no', '-o', 'NumberOfPasswordPrompts=1', '-o', 'ConnectTimeout=8', `${user}@${host}`, 'powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ' + encoded];
const child = spawn('/usr/bin/ssh', args, {
  cwd: root, stdio: ['pipe', 'pipe', 'pipe'],
  env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, DISPLAY: 'vira', SSH_ASKPASS: path.join(root, 'scripts/remote-ssh-askpass.py'), SSH_ASKPASS_REQUIRE: 'force', PASS_WIN: env.PASS_WIN },
});
const timer = setTimeout(() => child.kill('SIGTERM'), 300000);
child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
child.stdin.on('error', () => {});
const bundle = { files, setup, config: { host, port, token, profile: 'profile' }, piIp, restart: process.argv.includes('--restart') };
const payload = gzipSync(Buffer.from(JSON.stringify(bundle))).toString('base64');
child.stdin.end(payload.match(/.{1,1024}/g).join('\n') + '\n\n');
child.on('error', error => { clearTimeout(timer); console.error(error.code); process.exitCode = 1; });
child.on('close', code => {
  clearTimeout(timer);
  // Keep config even on install failures so the manual installer can finish.
  let text = fs.readFileSync(envFile, 'utf8');
  for (const [key, value] of Object.entries({ ZALO_ENABLED: 'true', ZALO_AGENT_URL: `http://${host}:${port}`, ZALO_AGENT_TOKEN: token })) {
    const re = new RegExp('^' + key + '=.*$', 'm');
    const line = key + '=' + JSON.stringify(value);
    text = re.test(text) ? text.replace(re, () => line) : text.trimEnd() + '\n' + line + '\n';
  }
  fs.writeFileSync(envFile, text, { mode: 0o600 });
  if (code !== 0) { console.error('Cài đặt từ xa chưa hoàn tất.'); process.exitCode = 1; }
});
