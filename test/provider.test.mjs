import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {execFileSync} from 'node:child_process'
import {service} from '../server.mjs'
import {chooseVersion} from '../lib/aio.mjs'
import {packedID,titleOf} from '../lib/ids.mjs'
const listen=async s=>{s.listen(0,'127.0.0.1');await once(s,'listening');return 'http://127.0.0.1:'+s.address().port}
const ff=(args,input)=>execFileSync('ffmpeg',['-v','error',...args],{input,maxBuffer:5000000})
test('reject ambiguity, wrong size, and unknown source',()=>{
 const v={Path:'https://example.org/movie.mp4',Size:212}
 for(const h of [{},{videoSize:213},{sourceId:'bad'}])assert.throws(()=>chooseVersion([v,v],h))
})
test('AIO sign-in, session selection, range reads, visual sync, versioned endpoints',async t=>{
 const scratch=mkdtempSync(join(tmpdir(),'previews-provider-'))
 t.after(()=>rmSync(scratch,{recursive:true,force:true}))
 const file=join(scratch,'test.mkv')
 ff(['-f','lavfi','-i','nullsrc=s=160x90:r=1/5:d=240,geq=lum=128+92*sin((floor(X/16)*31+floor(Y/10)*79+27)*(N+1)*1.859):cb=128:cr=128','-c:v','ffv1','-f','matroska',file])
 const video=readFileSync(file)
 const sheet=ff(['-i','pipe:0','-vf',"select='eq(mod(n,2),1)',tile=6x4",'-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1'],video)
 const title=titleOf('tv','tt33043892',2,9),item=packedID(title)
 let origin,ranges=0,sessions=true,logged=0
 const aio=createServer((q,r)=>{
   function json(x){r.setHeader('Content-Type','application/json');r.end(JSON.stringify(x))}
   if(q.url==='/addon/stream/series/tt33043892:2:9.json')return json({streams:[{url:origin+'/media.mkv',behaviorHints:{filename:'sample.mkv',videoSize:video.length}}]})
   if(q.url==='/jellyfin/Users/AuthenticateByName'){logged++;return json({AccessToken:'example-token'})}
   if(q.url==='/media.mkv'){
    assert(!q.headers.authorization)
    ranges++
    const [,a,b]=q.headers.range.match(/^bytes=(\d+)-(\d+)$/),end=Math.min(+b,video.length-1)
    r.writeHead(206,{'Content-Range':'bytes '+a+'-'+end+'/'+video.length,'Content-Length':end-a+1})
    return r.end(video.subarray(+a,end+1))
   }
   assert.match(q.headers.authorization,/example-token/)
   if(q.url==='/jellyfin/Sessions')return json(sessions?[{DeviceId:'d',NowPlayingItem:{Id:item},PlayState:{MediaSourceId:'v2'}}]:[])
   if(q.url==='/jellyfin/Items/'+item+'/PlaybackInfo')return json({MediaSources:[
    {Id:'v1',Size:12,Path:origin+'/wrong.mkv',aiostreams:{filename:'wrong.mkv'}},
    {Id:'v2',Size:video.length,Path:origin+'/media.mkv',aiostreams:{filename:'sample.mkv'}}]})
   r.writeHead(404);r.end()
 })
 origin=await listen(aio)
 const addon='test'.repeat(9)
 const fixture=async()=>({source:'fixture',width:160,height:90,count:24,step:10,sheets:[sheet],columns:6,rows:4})
 const srv=service({AIO_URL:origin,AIO_UUID:'fake',AIO_PASSWORD:'test'},fixture)
 const root=await listen(srv)
 t.after(()=>{srv.close();aio.close()})
 const result=await (await fetch(root+'/now')).json()
 assert.equal(result.syncVerified,true,JSON.stringify(result))
 assert.equal(result.offsetMs,5000);assert.equal(result.count,48);assert.equal(result.intervalMs,5000)
 assert.equal(logged,1);assert(ranges>0)
 assert(!JSON.stringify(result).includes('sample.mkv'))
 const fromVersion=await(await fetch(root+result.timeline)).json()
 assert.equal(fromVersion.cues.at(-1).endMs,240000)
 const still=async p=>ff(['-i','pipe:0','-pix_fmt','gray','-f','rawvideo','pipe:1'],Buffer.from(await(await fetch(root+result.thumbnail.replace('{positionMs}',p))).arrayBuffer()))
 const first=await still(0),next=await still(5000),different=await still(15000)
 assert.deepEqual(first,next);assert.notDeepEqual(first,different)
 sessions=false
 const post=async b=>fetch(root+'/sync',{method:'POST',body:JSON.stringify({id:title.imdb,...title,...b})})
 assert.equal((await (await post({filename:'sample.mkv',videoSize:video.length})).json()).version,result.version)
 assert.equal((await post({filename:'not.mkv'})).status,409)
 assert.equal((await fetch(root+'/now')).status,409)
 assert.equal((await post({url:'https://example.org/'})).status,400)
 const hooked=service({AIO_MANIFEST_URL:origin+'/addon/manifest.json',ADDON_KEY:addon,PROVIDER_KEY:'auth'},fixture)
 t.after(()=>hooked.close())
 const hroot=await listen(hooked)
 const hook=hroot+'/addon/'+addon
 assert.deepEqual((await(await fetch(hook+'/manifest.json')).json()).resources,['subtitles'])
 assert.equal((await fetch(hroot+'/now')).status,401)
 const started=await fetch(hook+'/subtitles/series/tt33043892%3A2%3A9/filename=sample.mkv&videoSize='+video.length+'.json')
 assert.deepEqual((await started.json()).subtitles,[])
 const headers={authorization:'Bearer auth'}
 for(let n=0;n<90;n++){
   const state=await(await fetch(hroot+'/health',{headers})).json()
   if(state.cache>0)break
   await new Promise(ok=>setTimeout(ok,80))
 }
 const api=await(await fetch(hroot+'/tv/tt33043892/2/9?sync=required',{headers})).json()
 assert.equal(api.syncVerified,true,JSON.stringify(api))
 assert.equal(api.offsetMs,5000)
 assert.equal((await fetch(root+result.thumbnail.replace('{positionMs}',240000))).status,416)
})
