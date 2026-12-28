import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {execFileSync} from 'node:child_process'
import {service} from '../server.mjs'
import {providerFor} from '../lib/hosted.mjs'
import gateway from '../edge/index.mjs'
test('shared origin, coalescing, private routes and versioned shared client',async t=>{
 const config={PREVIEWS_MODE:'public'}
 assert.throws(()=>service({...config,AIO_TOKEN:'private'}))
 assert.throws(()=>service({...config,ADDON_KEY:'private'}))
 const sheet=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180','-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1'])
 let calls=0
 const s=service(config,async()=>{
  calls++
  return {source:'Mercury',sheets:[sheet],width:160,height:90,columns:2,rows:2,step:10,count:4}
 }).listen(0,'127.0.0.1')
 await once(s,'listening')
 t.after(()=>{s.close();s.closeAllConnections()})
 const origin='http://127.0.0.1:'+s.address().port
 for(const path of ['/now','/sync','/addon/key/manifest.json','/movie/1?deviceId=foo','/movie/1?sync=required']){
  assert((await fetch(origin+path)).status>=400)
 }
 const responses=await Promise.all(Array.from({length:5},()=>fetch(origin+'/movie/1')))
 assert.equal(calls,1)
 const versions=new Set()
 for(const r of responses){
  assert.equal(r.headers.get('X-Previews-Mode'),'public')
  versions.add((await r.json()).version)
 }
 assert.equal(versions.size,1)
 const grid=await providerFor(origin)({type:'movie',tmdb:1},AbortSignal.timeout(5000))
 assert.equal(grid.count,4)
 assert.equal(grid.source,'Mercury')
 assert.equal(calls,1)
})
test('edge isolates session data, checks origin mode and rate limits even hits',async t=>{
 const old=globalThis.fetch,previous=globalThis.caches,store=new Map()
 t.after(()=>{globalThis.fetch=old;globalThis.caches=previous})
 globalThis.caches={default:{match:async k=>store.get(k.url)?.clone(),put:async(k,r)=>store.set(k.url,r)}}
 let success=true,mode='public',calls=0
 const limiter={limit:async()=>({success})}
 const env={LOOKUPS:limiter,ASSETS:limiter,ORIGIN_KEY:'x'.repeat(32),ORIGIN_URL:'https://origin.example'}
 const load=path=>gateway.fetch(new Request('https://edge.example'+path,{headers:{cookie:'secret'}}),env,{waitUntil:()=>{}})
 globalThis.fetch=async(url,opts)=>{
  calls++
  assert.deepEqual(opts.headers,{Authorization:'Bearer '+env.ORIGIN_KEY})
  return new Response('{}',{headers:{'Set-Cookie':'secret','X-Previews-Mode':mode,'X-Sync-Status':'basic','X-Preview-Source':'Mercury'}})
 }
 for(const path of ['/now','/sync','/movie/1?deviceId=x','/movie/1?sync=required','/tv/1','/movie/1/2/3'])assert((await load(path)).status>=400)
 assert.equal(calls,0)
 const first=await load('/movie/1')
 assert.equal(first.headers.get('set-cookie'),null)
 assert.equal(first.headers.get('X-Previews-Edge'),'MISS')
 assert.equal((await load('/movie/1')).headers.get('X-Previews-Edge'),'HIT')
 assert.equal(calls,1)
 mode='private'
 assert.equal((await load('/tv/259909/2/9')).status,502)
 success=false
 assert.equal((await load('/movie/1')).status,429)
})
test('edge caches one frame per interval and keeps versions isolated',async t=>{
 const old=globalThis.fetch,previous=globalThis.caches,store=new Map()
 t.after(()=>{globalThis.fetch=old;globalThis.caches=previous})
 globalThis.caches={default:{match:async k=>store.get(k.url)?.clone(),put:async(k,r)=>store.set(k.url,r)}}
 const version=crypto.randomUUID(),limiter={limit:async()=>({success:true})}
 const env={LOOKUPS:limiter,ASSETS:limiter,ORIGIN_KEY:'x'.repeat(32),ORIGIN_URL:'https://origin.example'}
 const load=path=>gateway.fetch(new Request('https://edge.example/movie/1'+path),env,{waitUntil:()=>{}})
 globalThis.fetch=async url=>new Response(url.includes('/frame/')?url:JSON.stringify({version,count:2,durationMs:19000,intervalMs:10000}),{headers:{'X-Previews-Mode':'public','X-Sync-Status':'basic','X-Preview-Source':'Mercury'}})
 await load('')
 const state=async(ms,id=version)=>(await load('/frame/'+ms+'.jpg?v='+id)).headers.get('X-Previews-Edge')
 assert.equal(await state(1234),'MISS')
 assert.equal(await state(9999),'HIT')
 assert.equal(await state(10000),'MISS')
 assert.equal(await state(19000),'BYPASS')
 assert.equal(await state(9999,crypto.randomUUID()),'BYPASS')
})
