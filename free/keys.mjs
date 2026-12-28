const enc=new TextEncoder()
const year=365*86400
function base64(bytes){
 return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
}
function signingKey(env){
 if(!env.KEY_SIGNING_SECRET)throw Error('Key signing unavailable')
 return crypto.subtle.importKey('raw',enc.encode(env.KEY_SIGNING_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
}
export async function issue(env,now,installation=false){
 const expires=now+year
 const body=(installation?'ins_':'prv_')+base64(crypto.getRandomValues(new Uint8Array(18)))+'.'+expires
 const sig=await crypto.subtle.sign('HMAC',await signingKey(env),enc.encode(body))
 return {key:body+'.'+base64(sig),expires}
}
export async function authenticate(header,env,now){
 const m=/^Bearer ((?:prv|ins)_([a-zA-Z0-9_-]{24})\.(\d{10}))\.([a-zA-Z0-9_-]{43})$/i.exec(header||'')
 if(!m||Number(m[3])<=now)return null
 const sig=Uint8Array.from(atob(m[4].replaceAll('-','+').replaceAll('_','/')+'='),c=>c.charCodeAt(0))
 if(base64(sig)!==m[4]||!await crypto.subtle.verify('HMAC',await signingKey(env),sig,enc.encode(m[1])))return null
 return {installation:m[1].startsWith("ins_"),id:m[2],expires:Number(m[3])}
}
export async function verifyChallenge(req,env,ip){
 if(!env.TURNSTILE_SECRET||req.headers.get('content-type')!=='text/plain'||!req.body)return null
 const reader=req.body.getReader()
 let token=''
 while(true){
  const {done,value}=await reader.read()
  if(done)break
  if(token.length+value.length>2048){reader.cancel();return null}
  token+=new TextDecoder().decode(value)
 }
 if(!token)return null
 const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
  method:'POST',body:new URLSearchParams({secret:env.TURNSTILE_SECRET,response:token,remoteip:ip}),
  signal:AbortSignal.timeout(8000)
 })
 if(!response.ok)throw Error('Verification unavailable')
 const v=await response.json()
 if(!v.success||v.action!=='issue_key'||!['labs.irisflix.org','previews.frade.workers.dev'].includes(v.hostname))return null
 return base64(await crypto.subtle.digest('SHA-256',enc.encode(token)))
}
