import {execFileSync} from 'node:child_process'
import {labels} from '../lib/providers.mjs'
import assert from 'node:assert/strict'
import {imageInfo} from '../lib/tilesource.mjs'
const root=process.env.TEST_BASE||'http://127.0.0.1:48361'
async function request(path){
 const r=await fetch(root+path)
 assert.equal(r.status,200,path+' '+r.status)
 return r
}
for(const path of ['/tv/259909/2/9','/movie/969681']){
 const m=await(await request(path+'?sync=off')).json()
 assert(Object.values(labels).includes(m.source))
 const [timeline,vtt,trick]=await Promise.all([request(m.timeline).then(r=>r.json()),request(m.vtt).then(r=>r.text()),request(m.trickplay).then(r=>r.json())])
 assert.equal(m.source,timeline.source);assert.equal(m.source,trick.source);assert(vtt.includes('NOTE source: '+m.source))
 assert.equal(timeline.cues.length,m.count)
 assert.equal(vtt.split('#xywh=').length-1,m.count)
 assert.equal(trick.Trickplay[m.version][m.width].ThumbnailCount,m.count)
 const images=[]
 const unique=new Set()
 for(const fraction of [.1,.3,.5,.7,.9])unique.add(Buffer.from(await(await request(m.thumbnail.replace('{positionMs}',Math.floor(m.durationMs*fraction)))).arrayBuffer()).toString('base64'))
 assert(unique.size>=4,'timeline is frozen')
 for(const [link,w,h] of [[m.sprite,m.columns*m.width,m.rows*m.height],[m.thumbnail.replace('{positionMs}',125000),m.width,m.height],[m.tile.replace('{index}',Math.floor((m.count-1)/100)),m.width*10,m.height*10]]){
  const data=Buffer.from(await (await request(link)).arrayBuffer())
  images.push(data)
  assert.deepEqual(imageInfo(data),{width:w,height:h,ext:'jpg'})
 }
 const c=timeline.cues.find(c=>c.startMs<=125000&&125000<c.endMs)
 assert(vtt.includes('#xywh='+[c.x,c.y,c.width,c.height].join(',')))
 const raw=(data,vf)=>execFileSync('ffmpeg',['-v','error','-i','pipe:0','-vf',vf,'-f','rawvideo','-pix_fmt','gray','pipe:1'],{input:data})
 const a=raw(images[0],'crop='+[c.width,c.height,c.x,c.y].join(':')),b=raw(images[1],'null')
 assert.equal(a.length,b.length)
 assert(a.reduce((n,v,i)=>n+Math.abs(v-b[i]),0)/a.length<5)
 console.log('source:',m.source,path,m.count,'cells; endpoints OK')
}
