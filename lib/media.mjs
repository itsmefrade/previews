import http from 'node:http'
import https from 'node:https'
import {lookup} from 'node:dns/promises'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {requireThat} from './ids.mjs'

// Only AIO-selected URLs enter this module. Never forward credentials or accept a URL from the public API.
function publicV4(ip){
 const [a,b,c]=ip.split('.').map(Number)
 return !(a===0||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||a===169&&b===254||
   a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===88&&c===99)||
   a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113)
}
export async function withRanges(version,origin,signal,run){
 const block=512*1024,cache=new Map(),path='/'+randomUUID()
 // Limit connection reuse to a single file.
 const agents={ 'https:':new https.Agent({keepAlive:true,maxSockets:12}),
                'http:':new http.Agent({keepAlive:true,maxSockets:12}) }
 let url=new URL(version.url),size,etag,bytes=0
 const stop=new AbortController(),active=AbortSignal.any([signal,stop.signal])
 async function write(stream,part){
  if(!stream.write(part))await new Promise(resolve=>{
   const done=()=>{stream.off('drain',done);stream.off('close',done);resolve()}
   stream.once('drain',done);stream.once('close',done)
  })
 }
 async function request(start,hops=0,stream){
  const u=new URL(url)
  requireThat(!u.username&&!u.password&&hops<=5&&!u.hash,422,'invalid_media_address')
  const local=u.origin===origin&&['127.0.0.1','localhost'].includes(u.hostname)
  requireThat(local||u.protocol==='https:'&&!u.port,422,'unsafe_media_address')
  const {address}=await lookup(u.hostname,{family:4})
  requireThat(local?address==='127.0.0.1':publicV4(address),422,'unsafe_media_address')
  const length=stream?4*1024*1024:block
  const res=await new Promise((ok,fail)=>{
   const req=(u.protocol==='https:'?https:http).get(u,{
    agent:agents[u.protocol],signal:AbortSignal.any([active,AbortSignal.timeout(13000)]),family:4,
    lookup:(host,opts,done)=>done(null,address,4),
    headers:{Range:'bytes='+start+'-'+(start+length-1),'Accept-Encoding':'identity'}
   },ok)
   req.on('error',fail)
  })
  if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){
   res.destroy();url=new URL(res.headers.location,u);return request(start,hops+1,stream)
  }
  try{
   const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers['content-range'])
   requireThat(res.statusCode===206&&match&&+match[1]===start&&+match[2]===Math.min(start+length,+match[3])-1,422,'range_required')
   size??=+match[3]
   etag??=res.headers.etag
   requireThat(size===+match[3]&&(!version.size||size===version.size)&&(!etag||etag===res.headers.etag),409,'media_changed')
   const parts=[];let n=0
   for await(const part of res){
    n+=part.length
    bytes+=part.length
    requireThat(n<=length&&bytes<=160*1024*1024,422,'range_budget')
    if(stream?.destroyed)return n
    if(stream)await write(stream,part)
    else parts.push(part)
   }
   if(stream?.destroyed)return n
   requireThat(n===+match[2]-start+1,422,'short_range')
   return stream?n:Buffer.concat(parts)
  }finally{res.destroy()}
 }
 function read(offset){
  const at=Math.floor(offset/block)*block
  if(!cache.has(at)){
   if(cache.size>=40)cache.delete(cache.keys().next().value)
   const pending=request(at)
   cache.set(at,pending)
   pending.catch(()=>{if(cache.get(at)===pending)cache.delete(at)})
  }
  return cache.get(at)
 }

 const srv=http.createServer(async(q,r)=>{
  try{
   if(q.url!==path||!['GET','HEAD'].includes(q.method)){r.writeHead(404);return r.end()}
   const m=/^bytes=(\d+)-(\d*)$/.exec(q.headers.range||'')
   const start=Number(m?.[1]||0),end=Math.min(size-1,Number(m?.[2]||size-1))
   if(start>end){r.writeHead(416);return r.end()}
   r.writeHead(m?206:200,{'Accept-Ranges':'bytes','Content-Length':end-start+1,...(m?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{})})
   if(q.method==='HEAD')return r.end()
   for(let i=start;i<=end&&!r.destroyed;){
    // Share headers and seek tables, stream long reads without waiting for
    // an entire block. Stop reading when FFmpeg closes the seek.
    if(i>=2*block&&i<size-2*block&&end===size-1){
     i+=await request(i,0,r)
     continue
    }
    const data=(await read(i)).subarray(i%block,i%block+end-i+1)
    if(!data.length||r.destroyed)break
    i+=data.length
    await write(r,data)
   }
   r.end()
  }catch{r.destroy()}
 })
 try{
  await read(0)
  srv.listen(0,'127.0.0.1');await once(srv,'listening')
  return await run('http://127.0.0.1:'+srv.address().port+path)
 }finally{stop.abort();for(const a of Object.values(agents))a.destroy();srv.closeAllConnections();srv.close();cache.clear()}
}
