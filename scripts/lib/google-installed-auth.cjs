const crypto = require('node:crypto');
const http = require('node:http');

/** Loopback + PKCE consent. Returns a refresh token; never prints credentials. */
async function authorizeInstalledApp({client, scopes, port, request = fetch, log = console.log, label = 'Google Pub/Sub'}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid OAuth loopback port');
  const redirect = `http://127.0.0.1:${port}/oauth/callback`;
  const verifier = crypto.randomBytes(48).toString('base64url');
  const state = crypto.randomBytes(32).toString('base64url');
  const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorization.search = new URLSearchParams({client_id:client.client_id,redirect_uri:redirect,response_type:'code',
    scope:scopes.join(' '),access_type:'offline',prompt:'consent',state,code_challenge_method:'S256',
    code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url')});
  let finish;
  const pending = new Promise(resolve => {finish=resolve;});
  let received=false;
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,redirect);
    if(url.pathname!=='/oauth/callback'||url.searchParams.get('state')!==state||received){res.writeHead(404).end();return;}
    received=true;
    const code=url.searchParams.get('code');
    res.writeHead(code?200:400,{'Content-Type':'text/plain; charset=utf-8','Referrer-Policy':'no-referrer'})
      .end(code?'Đã nhận yêu cầu. Xem kết quả trên terminal của Pi.':`Chưa cấp quyền ${label}.`);
    finish(code);
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  const timeout=setTimeout(()=>finish(null),5*60_000);
  let code;
  try {
    log(`Đăng nhập Google quản lý project. Nếu mở trình duyệt trên máy khác, chuyển tiếp cổng ${port} qua SSH về Pi.`);
    log(authorization.toString());
    code=await pending;
  } finally {clearTimeout(timeout);server.close();}
  if(!code)throw new Error(`Chưa nhận được quyền ${label}. Chạy lại script khi sẵn sàng đăng nhập.`);
  const response=await request('https://oauth2.googleapis.com/token',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    body:new URLSearchParams({client_id:client.client_id,client_secret:client.client_secret,code,
      redirect_uri:redirect,code_verifier:verifier,grant_type:'authorization_code'}),
  });
  if(!response.ok)throw new Error(`Google từ chối cấp quyền ${label} (HTTP ${response.status}).`);
  const token=await response.json();
  const granted=new Set(typeof token.scope==='string'?token.scope.split(/\s+/):[]);
  if(!token.refresh_token||!scopes.every(scope=>granted.has(scope)))throw new Error(`Thiếu quyền ${label} hoặc refresh token.`);
  return token.refresh_token;
}
module.exports={authorizeInstalledApp};
