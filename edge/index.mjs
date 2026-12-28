// The origin accepts a service token. Never forward viewer headers or cookies.
const pathRE=/^\/(?:movie|tv)\/(?:tt\d{7,12}|[1-9]\d{0,10})(?:\/(?:0|[1-9]\d{0,3})\/[1-9]\d{0,3})?(?:\/(timeline\.json|thumbnails\.vtt|trickplay\.json|sprite\.jpg|tiles\/(?:0|[1-9]\d{0,4})\.jpg|frame\/\d{1,12}\.jpg))?$/
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'X-Preview-Source, X-Previews-Edge, Server-Timing','Timing-Allow-Origin':'*'}
const fail=status=>new Response(null,{status,headers:{...cors,'Cache-Control':'no-store',...(status===429?{'Retry-After':'60'}:{})}})
export default {
 async fetch(req,env,ctx){
  const start=performance.now(),u=new URL(req.url),part=u.pathname.match(pathRE)?.[1]
  if(!pathRE.test(u.pathname)||u.pathname.startsWith('/tv/')!==/^\/tv\/[^/]+\/\d+\/\d+/.test(u.pathname)||/^\/movie\/[^/]+\/\d/.test(u.pathname))return fail(404)
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'GET, HEAD'}})
  if(!['GET','HEAD'].includes(req.method))return fail(405)
  if(u.search==='?sync=off')u.search=''
  if(u.search&&!/^\?v=[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(u.search))return fail(400)
  const limiter=part&&u.search?env.ASSETS:env.LOOKUPS
  if(!(await limiter.limit({key:req.headers.get('CF-Connecting-IP')||'unknown'})).success)return fail(429)
  const cache=caches.default
  const base=u.origin+(part?u.pathname.slice(0,-part.length-1):u.pathname)
  let key=new Request(u.href)
  let ttl=!part?60:u.search&&!part.startsWith('frame/')?86400:0
  // Only cache canonical frames for the same published timeline.
  if(part?.startsWith('frame/')&&u.search){
   const metadata=await cache.match(new Request(base))
   const m=metadata&&await metadata.json().catch(()=>null)
   const ms=Number(part.slice(6,-4))
   if(m?.version===u.searchParams.get('v')&&Number.isSafeInteger(m.intervalMs)&&m.intervalMs>0&&ms<m.durationMs){
    const index=Math.floor(ms/m.intervalMs)
    if(index<m.count&&index<5000){
     key=new Request(base+'/frame/'+(index*m.intervalMs)+'.jpg'+u.search)
     ttl=86400
    }
   }
  }
  const respond=(r,state)=>{
   const h=new Headers(r.headers)
   h.set('X-Previews-Edge',state)
   if(!part)h.set('Cache-Control','public, max-age=0, must-revalidate')
   h.set('Server-Timing','edge;dur='+(performance.now()-start).toFixed(2))
   return new Response(req.method==='HEAD'?null:r.body,{headers:h})
  }
  if(ttl){
   const hit=await cache.match(key)
   if(hit)return respond(hit,'HIT')
  }
  if(!env.ORIGIN_KEY||env.ORIGIN_KEY.length<32||!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(env.ORIGIN_URL))return fail(503)
  try{
   const r=await fetch(env.ORIGIN_URL+u.pathname+u.search,{redirect:'manual',headers:{Authorization:'Bearer '+env.ORIGIN_KEY},signal:AbortSignal.timeout(60000)})
   if(r.status===410&&u.search){
    const meta=await cache.match(new Request(base))
    if(meta&&(await meta.json().catch(()=>null))?.version===u.searchParams.get('v'))await cache.delete(new Request(base))
   }
   if(r.status!==200)return fail(r.status>=400&&![401,403].includes(r.status)?r.status:502)
   if(r.headers.get('X-Previews-Mode')!=='public'||r.headers.get('X-Sync-Status')!=='basic'||!r.headers.get('X-Preview-Source'))return fail(502)
   const headers=new Headers({...cors,'Cache-Control':ttl?'public, max-age='+ttl:'no-store','X-Content-Type-Options':'nosniff'})
   for(const name of ['Content-Type','X-Preview-Source','X-Sync-Status'])headers.set(name,r.headers.get(name))
   const clean=new Response(r.body,{headers})
   if(ttl)ctx.waitUntil(cache.put(key,clean.clone()).catch(()=>{}))
   return respond(clean,ttl?'MISS':'BYPASS')
  }catch{return fail(502)}
 }
}
