import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {aio} from '../lib/aio.mjs'
import {packedID} from '../lib/ids.mjs'
import {cloudBrowser} from '../lib/tilesource.mjs'
test('AIOStreams first source identifies an episode even when metadata is missing',async t=>{
 const original=globalThis.fetch
 t.after(()=>globalThis.fetch=original)
 const title={type:'series',imdb:'tt0903747',season:1,episode:1}
 const id=packedID(title)
 let source=id
 globalThis.fetch=async url=>{
  if(url.endsWith('/Sessions'))return Response.json([{DeviceId:'one',PlayState:{MediaSourceId:source}}])
  assert(url.endsWith('/Items/'+id+'/PlaybackInfo'))
  return Response.json({MediaSources:[{Id:id,Path:'https://example.org/episode.mkv',Container:'mkv'}]})
 }
 const client=aio({AIO_URL:'https://example.org',AIO_TOKEN:'test'})
 assert.deepEqual((await client.locate(null,{deviceId:'one'})).title,title)
 source='a6'+'0'.repeat(30)
 await assert.rejects(client.locate(),/no_matching_session/)
})
test('browser fallback validates its entire binary timeline before use',async t=>{
 const original=globalThis.fetch
 t.after(()=>globalThis.fetch=original)
 const image=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=800x360','-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1'])
 const ts=i=>'00:00:'+String(i).padStart(2,'0')+'.000'
 const vtt='WEBVTT\n\n'+Array.from({length:20},(_,i)=>ts(i)+' --> '+ts(i+1)+'\nsprite-0.jpg#xywh='+[i%5*160,Math.floor(i/5)*90,160,90].join(',')+'\n\n').join('')
 const payload={source:'Pluto',url:'https://uranusimages.invalid/thumbnails.vtt',sizes:[image.length],vtt}
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://browser.example/movie/278')
  assert.equal(options.redirect,'error')
  const header=Buffer.from(JSON.stringify(payload)),size=Buffer.alloc(4)
  size.writeUInt32BE(header.length)
  return new Response(Buffer.concat([size,header,image]))
 }
 const read=()=>cloudBrowser('https://browser.example','k'.repeat(32),{type:'movie',tmdb:278},AbortSignal.timeout(5000))
 assert.equal((await read()).count,20)
 payload.sizes[0]++
 await assert.rejects(read(),/invalid sheet/)
 payload.url='https://example.org/other.vtt'
 await assert.rejects(read(),/invalid browser source/)
})

test('AIO refreshes a stale token once and selects the first of multiple versions',async t=>{
 const original=globalThis.fetch
 t.after(()=>{globalThis.fetch=original})
 const id=packedID({type:'movie',imdb:'tt0111161'})
 let attempts=0
 globalThis.fetch=async (url,opts)=>{
  if(url.endsWith('/Users/AuthenticateByName')){
   attempts++
   assert.equal(JSON.parse(opts.body).Pw,'fixture')
   return Response.json({AccessToken:'current'})
  }
  if(!opts.headers.Authorization.includes('current'))return new Response(null,{status:401})
  if(url.endsWith('/Sessions'))return Response.json([{NowPlayingItem:{Id:id},PlayState:{MediaSourceId:id}}])
  return Response.json({MediaSources:[{Id:id,Container:'mkv',Path:'https://example.org/first.mkv'},
   {Id:'other',Container:'mkv',Path:'https://example.org/second.mkv'}]})
 }
 const client=aio({AIO_URL:'https://example.org',AIO_TOKEN:'expired',AIO_UUID:'fixture',AIO_PASSWORD:'fixture'})
 for(const row of await Promise.all([client.locate(),client.locate()]))assert.match(row.version.url,/first.mkv$/)
 assert.equal(attempts,1)
})
test('AIO never retries a rejected password or a token without credentials',async t=>{
 const original=globalThis.fetch
 t.after(()=>{globalThis.fetch=original})
 let attempts=0
 globalThis.fetch=async()=>{attempts++;return new Response(null,{status:401})}
 await assert.rejects(aio({AIO_URL:'https://example.org',AIO_TOKEN:'expired'}).locate(),/aio_token_expired/)
 await assert.rejects(aio({AIO_URL:'https://example.org',AIO_UUID:'test',AIO_PASSWORD:'fixture'}).locate(),/aio_invalid_credentials/)
 assert.equal(attempts,2)
})

test('a long seek streams bounded ranges and checks the file identity',async t=>{
 const {withRanges}=await import('../lib/media.mjs')
 const {createServer}=await import('node:http')
 const {once}=await import('node:events')
 const size=7*1024*1024+123
 const starts=[]
 const srv=createServer((req,res)=>{
  const [,from,to]=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range)
  const a=Number(from),b=Math.min(size-1,Number(to))
  starts.push(a)
  assert.ok(b-a+1<=4*1024*1024)
  assert.equal(req.headers.authorization,undefined)
  res.writeHead(206,{'Content-Range':'bytes '+a+'-'+b+'/'+size,'ETag':'"test"'})
  res.end(Buffer.alloc(b-a+1,a%251))
 })
 srv.listen(0,'127.0.0.1')
 await once(srv,'listening')
 t.after(()=>{srv.closeAllConnections();srv.close()})
 const origin='http://127.0.0.1:'+srv.address().port
 const start=1024*1024+123
 await withRanges({url:origin,size},origin,AbortSignal.timeout(5000),async url=>{
  const res=await fetch(url,{headers:{range:'bytes='+start+'-'}})
  const bytes=Buffer.from(await res.arrayBuffer())
  assert.equal(bytes.length,size-start)
  assert.deepEqual(starts,[0,start,start+4*1024*1024])
  assert.equal(bytes[0],start%251)
  assert.equal(bytes.at(-1),starts.at(-1)%251)
 })
 await assert.rejects(withRanges({url:origin,size:size+1},origin,AbortSignal.timeout(5000),()=>{}),/media_changed/)
})
