import {service} from '../server.mjs'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const server=service({PREVIEWS_MODE:'public'}).listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
async function request(path,status){
 const start=performance.now(),r=await fetch(base+path)
 const body=Buffer.from(await r.arrayBuffer()),ms=performance.now()-start
 assert.equal(r.status,200,path+' '+r.status+' '+body.toString('utf8',0,70))
 assert.equal(r.headers.get('X-Previews-Cache'),status)
 return {ms,body}
}
async function sample(url){
 const times=[]
 for(let i=0;i<100;i++){
  const {ms,body}=await request(url(i),'HIT')
  assert(body.length>0)
  times.push(ms)
 }
 times.sort((a,b)=>a-b)
 return {p50:+times[49].toFixed(3),p95:+times[94].toFixed(3)}
}
try{
 for(const path of ['/tv/259909/2/9','/movie/969681']){
  const {ms,body}=await request(path,'MISS'),m=JSON.parse(body)
  console.log(JSON.stringify({source:m.source,path,coldMs:+ms.toFixed(1),metadataMs:await sample(()=>path),
   frameMs:await sample(i=>m.thumbnail.replace('{positionMs}',Math.floor(i*m.durationMs/100))),spriteMs:await sample(()=>m.sprite)}))
 }
 process.env.TEST_BASE=base
 await import('../test/live.mjs')
}finally{server.close();server.closeAllConnections()}
