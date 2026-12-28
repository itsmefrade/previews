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
