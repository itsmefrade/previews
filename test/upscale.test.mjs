import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {execFileSync} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {service} from '../server.mjs'
import {upscaler,engine} from '../lib/upscale.mjs'
const ff=(args,input)=>execFileSync('ffmpeg',['-v','error',...args],{input,maxBuffer:10000000})
const sheet=ff(['-f','lavfi','-i','testsrc2=size=320x180','-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1'])
const small={width:160,height:90}
async function start(t,config,upscale){
 const s=service(config,async()=>({source:'Mercury',sheets:[sheet],width:160,height:90,columns:2,rows:2,step:10,count:4}),upscale).listen(0,'127.0.0.1')
 await once(s,'listening')
 t.after(()=>{s.close();s.closeAllConnections()})
 return async path=>{
  const r=await fetch('http://127.0.0.1:'+s.address().port+'/movie/1'+path)
  return {flag:r.headers.get('X-Preview-Upscaled'),body:Buffer.from(await r.arrayBuffer())}
 }
}
test('frames are upscaled on request and tiles are not',async t=>{
 const get=await start(t,{},upscaler({load:async()=>async()=>Buffer.from('large')}))
 const {body}=await get('?sync=off'),v=JSON.parse(body).version
 const frame=await get('/frame/12000.jpg?v='+v)
 assert.equal(frame.flag,'1')
 assert.equal(frame.body.toString(),'large')
 assert.equal((await get('/tiles/0.jpg?v='+v)).flag,null)
})
test('public mode and PREVIEWS_UPSCALE=0 never load the model',async t=>{
 for(const config of [{PREVIEWS_MODE:'public'},{PREVIEWS_UPSCALE:'0'}]){
  const get=await start(t,config,()=>assert.fail('upscaler called'))
  const frame=await get('/frame/0.jpg?sync=off')
  assert.equal(frame.flag,'0')
  assert.equal(frame.body.readUInt16BE(0),0xffd8)
 }
})
test('requests for one picture share a job and pictures run one at a time',async()=>{
 let active=0,most=0,runs=0
 const upscale=upscaler({keep:2,load:async()=>async picture=>{
  runs++;most=Math.max(most,++active)
  await sleep(5)
  active--
  return picture
 }})
 const results=await Promise.all(['a','a','b','c'].map(k=>upscale(k,k,small)))
 assert.deepEqual(results,['a','a','b','c'])
 assert.equal(runs,3)
 assert.equal(most,1)
 await upscale('c','c',small)
 assert.equal(runs,3)
 await upscale('a','a',small)
 assert.equal(runs,4)
})
test('a slow, failed or refused job leaves the original picture',async()=>{
 const slow=upscaler({wait:5,queue:1,load:async()=>async picture=>{await sleep(40);return picture}})
 assert.equal(await slow('a','a',small),undefined)
 assert.equal(await slow('b','b',small),undefined)
 await sleep(60)
 assert.equal(await slow('a','a',small),'a')
 assert.equal(await slow('wide','wide',{width:320,height:180}),undefined)
 let runs=0
 const flaky=upscaler({load:async()=>async picture=>{if(!runs++)throw Error('once');return picture}})
 assert.equal(await flaky('a','a',small),undefined)
 assert.equal(await flaky('a','a',small),'a')
 let loads=0
 const missing=upscaler({load:async()=>{loads++;throw Object.assign(Error('missing'),{code:'ERR_MODULE_NOT_FOUND'})}})
 assert.equal(await missing('a','a',small),undefined)
 assert.equal(await missing('a','a',small),undefined)
 assert.equal(loads,1)
})
const installed=await import('onnxruntime-node').then(()=>true,()=>false)
test('the model doubles a picture and keeps its content',{skip:!installed&&'onnxruntime-node is not installed'},async()=>{
 const run=await engine()
 for(const size of [small,{width:112,height:63}]){
  const scale=size.width+':'+size.height
  const picture=ff(['-i','pipe:0','-vf','scale='+scale,'-q:v','2','-f','image2pipe','-c:v','mjpeg','pipe:1'],sheet)
  const large=await run(picture,size)
  const raw=ff(['-i','pipe:0','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],large)
  assert.equal(raw.length,size.width*size.height*12)
  const again=ff(['-i','pipe:0','-vf','scale='+scale+':flags=area','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],large)
  const before=ff(['-i','pipe:0','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],picture)
  assert(before.reduce((n,v,i)=>n+Math.abs(v-again[i]),0)/before.length<8)
 }
})
