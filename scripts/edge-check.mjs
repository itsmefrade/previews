// Smoke-test a deployed public gateway without sending credentials.
import assert from 'node:assert/strict'
const origin=new URL(process.argv[2])
assert(origin.protocol==='https:'&&!origin.username&&!origin.password&&origin.pathname==='/'&&!origin.search&&!origin.hash)
const get=async path=>{
 const start=performance.now(),r=await fetch(new URL(path,origin),{redirect:'error',signal:AbortSignal.timeout(65000)})
 assert.equal(r.status,200,path+' HTTP '+r.status)
 assert.equal(r.headers.get('X-Sync-Status'),'basic')
 const body=Buffer.from(await r.arrayBuffer())
 console.log(path.split('?')[0],'source:',r.headers.get('X-Preview-Source'),r.headers.get('X-Previews-Edge'),Math.round(performance.now()-start)+' ms',body.length+' B')
 return {body,hit:r.headers.get('X-Previews-Edge')==='HIT'}
}
for(const path of ['/movie/278','/tv/1396/1/1']){
 const info=JSON.parse((await get(path)).body)
 assert.equal(info.syncVerified,false)
 assert(info.sprite.startsWith(path+'/sprite.jpg?v='))
 const a=await get(info.sprite)
 assert.equal(a.body.readUInt16BE(0),0xffd8)
 await new Promise(r=>setTimeout(r,1200))
 const b=await get(info.sprite)
 assert(a.body.equals(b.body))
 if(!b.hit)console.warn('No edge HIT yet. Check the custom domain and repeat from the same location.')
}
assert.equal((await fetch(new URL('/now',origin),{redirect:'manual'})).status,404)
