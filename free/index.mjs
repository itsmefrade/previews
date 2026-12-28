import {issue,authenticate,verifyChallenge} from './keys.mjs'
import {httpCandidates} from '../lib/providers.mjs'
const headers={'Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'}
export {Quota} from './quota.mjs'
const encode=new TextEncoder()
let signer
async function ipKey(ip,secret){
 signer??=crypto.subtle.importKey('raw',encode.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 const bytes=await crypto.subtle.sign('HMAC',await signer,encode.encode(ip))
 return btoa(String.fromCharCode(...new Uint8Array(bytes,0,16)))
}
// A fixed GitHub release feed, never a client-supplied URL.
async function catalog(request,ctx){
 const key=new URL('/manifest.json',request.url).href
 const cache=caches.default
 const hit=await cache.match(key)
 if(hit)return request.method==='HEAD'?new Response(null,{headers:hit.headers}):hit
 try{
  const endpoint='https://github.com/itsmefrade/previews/releases/latest/download/manifest.json'
  const upstream=await fetch(endpoint,{signal:AbortSignal.timeout(10000),headers:{'User-Agent':'Previews-Catalog'}})
  if(!upstream.ok)throw Error()
  const list=await upstream.json(),plugin=list[0],v=plugin.versions[0]
  const tag=v.version.split('.').slice(0,3).join('.')
  if(list.length!==1||plugin.guid!=='4a07bf59-78b8-4ee0-be44-3fb2908db9b8'||plugin.name!=='Previews'||
     plugin.versions.length!==1||!/^\d+\.\d+\.\d+\.0$/.test(v.version)||!(/^[a-f0-9]{32}$/).test(v.checksum)||
     v.sourceUrl!=='https://github.com/itsmefrade/previews/releases/download/v'+tag+'/Previews-Jellyfin.zip')throw Error()
  const result=Response.json(list,{headers:{...headers,'Cache-Control':'public, max-age=300'}})
  ctx.waitUntil(cache.put(key,result.clone()).catch(()=>{}))
  return request.method==='HEAD'?new Response(null,{headers:result.headers}):result
 }catch{return new Response(null,{status:503,headers:{...headers,'Retry-After':'60'}})}
}
const cors={...headers,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, HEAD, POST, OPTIONS','Access-Control-Expose-Headers':'Retry-After, X-Previews-Edge'}
const fail=(status,error,extra={})=>Response.json({error},{status,headers:{...cors,...extra}})
const deny=wait=>fail(429,'Rate limit reached',{'Retry-After':wait||'60'})
const unauthorized=()=>fail(401,'A valid API key is required',{'WWW-Authenticate':'Bearer'})
function quota(env,path,fields){
 return env.QUOTA.get(env.QUOTA.idFromName('public')).fetch('https://quota.internal/'+path,{headers:fields})
}
async function handle(req,env,ctx){
 const url=new URL(req.url)
 if(url.search)return fail(404,'Not found')
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors})
 const ip=req.headers.get('CF-Connecting-IP')||'guest'
 const now=Math.floor(Date.now()/1000)
 if(req.method==='POST'&&['/install/jellyfin','/install/aiostreams'].includes(url.pathname)){
  if(req.headers.has('Origin')||req.headers.has('Authorization')||(req.body&&req.headers.get('Content-Length')!=='0'))return fail(400,'Unexpected installation request')
  if(!(await env.KEY_OPS.limit({key:ip})).success)return deny()
  const client=await ipKey('install:'+ip,env.IP_KEY)
  const result=await quota(env,'issue',{Client:client,Proof:crypto.randomUUID()})
  if(!result.ok)return deny(result.headers.get('Retry-After'))
  return Response.json(await issue(env,now,true),{status:201,headers})
 }
 if(req.method==='POST'&&['/v1/keys','/v1/keys/revoke'].includes(url.pathname)){
  if(!(await env.KEY_OPS.limit({key:ip})).success)return deny()
  if(url.pathname.endsWith('/revoke')){
   const user=await authenticate(req.headers.get('Authorization'),env,now)
   if(!user)return unauthorized()
   await revoke(env,user,now)
   return new Response(null,{status:204,headers:cors})
  }
  const proof=await verifyChallenge(req,env,ip)
  if(!proof)return fail(403,'Verification failed')
  const res=await quota(env,'issue',{Client:await ipKey(ip,env.IP_KEY),Proof:proof})
  if(!res.ok)return deny(res.headers.get('Retry-After'))
  return Response.json(await issue(env,now),{status:201,headers:cors})
 }
 if(!['GET','HEAD'].includes(req.method))return fail(405,'Method not allowed')
 if(url.pathname==='/manifest.json')return catalog(req,ctx)
 if(url.pathname==='/health')return Response.json({ok:true,delivery:'client',syncVerified:false},{headers})
 const installation=url.pathname.startsWith('/discovery/')
 const path=url.pathname.replace(/^\/(?:v1|discovery)\//,'/')
 const m=/^\/(movie|tv)\/([1-9]\d{0,9})(?:\/([0-9]|[1-9]\d{1,3})\/([1-9]\d{0,3}))?$/.exec(path)
 if(!m||(m[1]==='tv')!==!!m[3])return fail(404,'Not found')
 if(!(await env.LOOKUPS.limit({key:ip})).success)return deny()
 const user=await authenticate(req.headers.get('Authorization'),env,now)
 if(!user||user.installation!==installation)return unauthorized()
 if(!(await env.PER_KEY.limit({key:user.id})).success)return deny()
 if(await revoked(env,user))return unauthorized()
 const cache=caches.default,key=url.origin+path+'?schema=4',hit=await cache.match(key)
 let response=hit
 if(!response){
  const fields={'Cold-Key':await ipKey(ip,env.IP_KEY),'Key-Id':user.id}
  const res=await quota(env,'cold',fields)
  if(!res.ok)return deny(res.headers.get('Retry-After'))
  const [,type,tmdb,season,episode]=m
  const sources=httpCandidates({tmdb,season,episode})
  response=Response.json({type,tmdb,season,episode,delivery:'client',discoveryVersion:3,syncVerified:false,...sources[0],sources,edgeTrim:{mode:'auto',maxFraction:0.055}},{headers:{'Cache-Control':'public, max-age=31536000'}})
  ctx.waitUntil(cache.put(key,response.clone()).catch(()=>{}))
 }
 const h=new Headers(response.headers)
 for(const [name,value] of Object.entries(cors))h.set(name,value)
 h.set('Cache-Control','private, max-age=86400')
 h.set('Vary','Authorization')
 h.set('X-Previews-Edge',hit?'HIT':'MISS')
 return new Response(req.method==='HEAD'?null:response.body,{headers:h})
}
export default {async fetch(req,env,ctx){
 try{return await handle(req,env,ctx)}
 catch{return fail(503,'Service unavailable',{'Retry-After':'60'})}
}}

// Store only opaque revoked identifiers until the signed key expires.
async function revoke(env,user,now){
 await env.REVOKED.put(user.id,'1',{expiration:Math.max(now+120,user.expires)})
}
async function revoked(env,user){
 return (await env.REVOKED.get(user.id,{cacheTtl:60}))!==null
}
