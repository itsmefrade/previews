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
export default {
 async fetch(req,env,ctx){
  const url=new URL(req.url)
  if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers})
  if(url.pathname==='/health')return Response.json({ok:true,delivery:'client',syncVerified:false},{headers})
  const m=/^\/(movie|tv)\/([1-9]\d{0,9})(?:\/(0|[1-9]\d{0,3})\/([1-9]\d{0,3}))?$/.exec(url.pathname)
  if(!m||url.search||(m[1]==='tv')!==!!m[3])return new Response(null,{status:404,headers})
  const ip=req.headers.get('CF-Connecting-IP')||'guest'
  const deny=wait=>new Response(null,{status:429,headers:{...headers,'Retry-After':wait||'60'}})
  if(!(await env.LOOKUPS.limit({key:ip})).success)return deny()
  const cache=caches.default,key=url.href+'?schema=3',hit=await cache.match(key)
  try{
   const quota=env.QUOTA.get(env.QUOTA.idFromName('public'))
   const res=await quota.fetch('https://quota.internal/',{headers:hit?{}:{'Cold-Key':await ipKey(ip,env.IP_KEY)}})
   if(!res.ok)return deny(res.headers.get('Retry-After'))
  }catch{return new Response(null,{status:503,headers:{...headers,'Retry-After':'60'}})}
  let response=hit
  if(!response){
   const [,type,tmdb,season,episode]=m
   const sources=httpCandidates({tmdb,season,episode})
   response=Response.json({type,tmdb,season,episode,delivery:'client',discoveryVersion:3,syncVerified:false,...sources[0],sources,edgeTrim:{mode:'auto',maxFraction:0.055}},{headers:{...headers,'Cache-Control':'public, max-age=86400'}})
   ctx.waitUntil(cache.put(key,response.clone()).catch(()=>{}))
  }
  const h=new Headers(response.headers)
  h.set('X-Previews-Edge',hit?'HIT':'MISS')
  return new Response(req.method==='HEAD'?null:response.body,{headers:h})
 }
}
