import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import worker from '../free/index.mjs'
import {labels,httpCandidates} from '../lib/providers.mjs'
test('English landing page does not expose a media viewer or fetch media',()=>{
 const html=readFileSync(new URL('../free/public/index.html',import.meta.url),'utf8')
 assert.doesNotMatch(html,/Frankfurt|fallback|Mercury first/i)
 assert.doesNotMatch(html.split('</section>')[0],/<input|AIOStreams|Jellyfin/)
 assert.match(html,/id="seek".*max="734"/)
 assert.match(html,/Tears of Steel/)
 assert.match(html,/id="demo" class="film"/)
 assert.match(html,/<footer>.*>GitHub ↗<\/a>/)
 assert.doesNotMatch(html,/Manual installation|ZIP files|releases\/latest/)
 assert.match(html,/id="start-title">Get started/)
 assert.match(html,/href="#start"/)
 assert.match(html,/Scheduled Tasks/)
 assert.match(html,/AIO_URL/)
 assert.match(html,/itsmefrade\/previews#quick-start/)
 assert.ok(html.includes('https://previews.frade.workers.dev/manifest.json'))
 assert.equal((html.match(/data-copy=/g)||[]).length,2)
 for(const field of ['AIO_URL','AIO_UUID','AIO_PASSWORD','AIO_TOKEN','PROVIDER_KEY'])assert.ok(html.includes(field))
 assert.ok(html.includes('docker compose -p previews -f - up -d'))
 assert.doesNotMatch(html,/install Node|download\/Previews-/i)
 assert.match(html,/mango\.blender\.org/)
 assert.match(html,/CC BY 3.0/)
 assert.match(html,/<footer>[^]*class="credit">Source:[^]*<\/small><\/footer>/)
 const sources=html.split('<h2>Sources</h2>')[1].split('</article>')[0]
 const [hosted,local]=sources.split('<b>Self-hosted</b>')
 const direct=httpCandidates({tmdb:278}).map(x=>x.source)
 for(const name of Object.values(labels)){
  assert.ok((direct.includes(name)?hosted:local).includes(name),name)
 }
 assert.equal(readFileSync(new URL('../free/public/steel.webp',import.meta.url)).toString('ascii',8,12),'WEBP')
 assert.match(html,/<html lang="en"/)
 assert.doesNotMatch(html,/<(?:form|iframe|video)\b|type="search"|\sdownload\b/i)
})
test('native clients can discover previews without a viewer link',async t=>{
 const old=globalThis.caches
 t.after(()=>globalThis.caches=old)
 const cache=new Map()
 globalThis.caches={default:{match:async k=>cache.get(k)?.clone(),put:async(k,r)=>cache.set(k,r)}}
 const QUOTA={idFromName:k=>k,get:()=>({fetch:async()=>new Response(null,{status:204})})}
 const ok={limit:async()=>({success:true})}
 const env={IP_KEY:'test',KEY_SIGNING_SECRET:crypto.randomUUID(),QUOTA,KEY_OPS:ok,LOOKUPS:ok,PER_KEY:ok,REVOKED:{get:async()=>null}}
 const {key}=await (await worker.fetch(new Request('https://local.example/install/jellyfin',{method:'POST'}),env,{})).json()
 const call=path=>worker.fetch(new Request('https://local.example/discovery'+path,{headers:{Authorization:'Bearer '+key}}),env,{waitUntil(){}})
 for(const path of ['/movie/278','/tv/1396/1/1']){
  const result=await (await call(path)).json()
  assert.equal(result.viewer,undefined)
  assert.equal(result.source,'Mercury')
  const [,,earth,mars,jupiter]=result.sources
  assert.deepEqual(result.sources.map(s=>s.source),['Mercury','Venus','Earth','Mars','Jupiter'])
  assert.equal(earth.vttUrl,'https://earth.invalid/thumbnail'+path+'/thumbnail.vtt')
  const meta=new URL(mars.metadataUrl)
  assert.equal(meta.searchParams.get('tmdb'),result.tmdb)
  assert.equal(meta.searchParams.get('episode'),result.episode??null)
  assert.ok(!mars.vttUrl&&!jupiter.vttUrl)
  assert.equal(new URL(jupiter.detailsUrl).searchParams.get('type'),result.type)
  assert.equal(result.edgeTrim.mode,'auto')
  assert.equal((await call(path)).headers.get('X-Previews-Edge'),'HIT')
 }
 for(const path of ['/now','/sync','/app.js','/timeline.js','/movie/1/1/1'])assert.equal((await call(path)).status,404)
})
import {check,Quota} from '../free/quota.mjs'
import {DatabaseSync} from 'node:sqlite'
test('sliding windows have independent minute and hour boundaries',()=>{
 assert.equal(check([0,1,2,3,4],59).wait,1)
 assert.equal(check([0,1,2,3,4],60).wait,0)
 const times=Array.from({length:100},(_,i)=>i*15)
 assert.equal(check(times,3599).wait,1)
 assert.equal(check(times,3600).wait,0)
})
test('global ceiling survives restart and hits skip cold limits',async()=>{
 const db=new DatabaseSync(':memory:')
 const sql={exec(q,...args){return {toArray:()=>this.rows,rows:this.rows=db.prepare(q).all(...args)}}}
 const make=()=>new Quota({storage:{sql}},{DAILY_BUDGET:'{"all":34,"cold":20}'})
 let quota=make()
 const ask=async key=>(await quota.fetch(new Request('https://quota.test',{headers:key?{'Cold-Key':key}:{}}))).status
 for(let i=0;i<5;i++)assert.equal(await ask('one'),204)
 assert.equal(await ask('one'),429)
 assert.equal(await ask('two'),204)
 assert.equal(await ask(),204)
 quota=make()
 assert.equal(await ask(),204)
 assert.equal(await ask(),204)
 assert.equal(await ask(),429)
 db.close()
})
import {providerFor} from '../lib/hosted.mjs'
test('client refuses untrusted v3 candidate URLs without contacting them',async t=>{
 const old=globalThis.fetch
 t.after(()=>globalThis.fetch=old)
 let called=0
 globalThis.fetch=async()=>{
  called++
  return Response.json({type:'movie',tmdb:'278',delivery:'client',discoveryVersion:3,syncVerified:false,
   sources:[{source:'Mercury',vttUrl:'https://example.invalid/not-trusted'}]})
 }
 await assert.rejects(providerFor('https://local.example')({type:'movie',tmdb:278},AbortSignal.timeout(800)),/No validated sources/)
 assert.equal(called,1)
})

test('catalog validates release identity, caches GET and serves HEAD',async t=>{
 const old=[globalThis.caches,globalThis.fetch]
 t.after(()=>{[globalThis.caches,globalThis.fetch]=old})
 const cache=new Map()
 globalThis.caches={default:{match:async k=>cache.get(k)?.clone(),put:async(k,v)=>cache.set(k,v)}}
 const item={guid:'4a07bf59-78b8-4ee0-be44-3fb2908db9b8',name:'Previews',
  versions:[{version:'1.2.0.0',checksum:'f'.repeat(32),sourceUrl:'https://invalid.example/example.zip'}]}
 let n=0
 globalThis.fetch=async url=>{
  n++
  assert.equal(url,'https://github.com/itsmefrade/previews/releases/latest/download/manifest.json')
  return Response.json([item])
 }
 const call=(method='GET',suffix='')=>worker.fetch(new Request('https://local.example/manifest.json'+suffix,{method}),{},{waitUntil:()=>{}})
 assert.equal((await call('GET','?url=other')).status,404)
 assert.equal((await call()).status,503)
 item.versions[0].sourceUrl='https://github.com/itsmefrade/previews/releases/download/v1.2.0/Previews-Jellyfin.zip'
 assert.deepEqual(await(await call()).json(),[item])
 assert.equal(await (await call('HEAD')).text(),'')
 assert.equal(n,2)
})
