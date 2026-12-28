import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import worker,{Quota} from '../free/index.mjs'
import {authenticate,issue} from '../free/keys.mjs'
const ok={limit:async()=>({success:true})}
test('signed keys, rolling quotas, cache and revocation',async t=>{
 const old={fetch,caches:globalThis.caches},db=new DatabaseSync(':memory:')
 t.after(()=>{Object.assign(globalThis,old);db.close()})
 const sql={exec(q,...args){const rows=db.prepare(q).all(...args);return {toArray:()=>rows}}}
 const cache=new Map(),bans=new Map()
 globalThis.caches={default:{match:async k=>cache.get(k)?.clone(),put:async(k,r)=>cache.set(k,r)}}
 globalThis.fetch=async(url,args)=>{
  assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify')
  return Response.json({success:args.body.get('response')!=='invalid',hostname:'labs.irisflix.org',action:'issue_key'})
 }
 let calls=0
 const env={KEY_SIGNING_SECRET:crypto.randomUUID(),TURNSTILE_SECRET:'test',IP_KEY:'test',DAILY_BUDGET:'{"all":200,"cold":100}',KEY_OPS:ok,LOOKUPS:ok,PER_KEY:ok,
 REVOKED:{get:async id=>bans.get(id)??null,put:async(id,v)=>bans.set(id,v)},
 QUOTA:{idFromName:k=>k,get:()=>({fetch:(url,init)=>{calls++;return obj.fetch(new Request(url,init))}})}}
 const obj=new Quota({storage:{sql}},env)
 const call=(path,key,token)=>worker.fetch(new Request('https://local.example'+path,{method:token||path.endsWith('revoke')?'POST':'GET',headers:{...(key?{Authorization:'Bearer '+key}:{}),'Content-Type':'text/plain'},body:token}),env,{waitUntil(){}})
 const create=token=>call('/v1/keys',null,token)
 assert.equal((await create('invalid')).status,403)
 const res=await create('first')
 assert.equal(res.status,201)
 assert.equal(res.headers.get('cache-control'),'no-store')
 const {key,expires}=await res.json()
 assert.equal(await authenticate('Bearer '+key,env,expires),null)
 assert.equal((await create('first')).status,429)
 assert.equal((await create('second')).status,201)
 assert.equal((await create('third')).status,429)
 const path='/v1/movie/278'
 assert.equal((await call(path)).status,401)
 assert.equal((await call(path,key+'x')).status,401)
 const miss=await call(path,key)
 assert.equal(miss.headers.get('X-Previews-Edge'),'MISS')
 assert.equal(miss.headers.get('cache-control'),'private, max-age=86400')
 assert.equal([...cache.values()][0].headers.get('cache-control'),'public, max-age=31536000')
 const enroll=client=>worker.fetch(new Request('https://local.example/install/'+client,{method:'POST'}),env,{waitUntil(){}})
 const ins=await (await enroll('jellyfin')).json()
 assert.ok(ins.key.startsWith('ins_'))
 assert.equal((await enroll('aiostreams')).status,201)
 assert.equal((await enroll('jellyfin')).status,429)
 assert.equal((await enroll('unknown')).status,405)
 const discovery='/discovery/movie/278'
 assert.equal((await call('/movie/278')).status,401)
 assert.equal((await call(path,ins.key)).status,401)
 assert.equal((await call(discovery,key)).status,401)
 assert.equal((await call(discovery)).status,401)
 const count=calls
 assert.equal((await call(discovery,ins.key)).headers.get('X-Previews-Edge'),'HIT')
 assert.equal((await call('/v1/keys/revoke',ins.key)).status,204)
 assert.equal((await call(discovery,ins.key)).status,401)
 for(const [p,k] of [[path,key],['/movie/278',key]])assert.equal((await call(p,k)).headers.get('X-Previews-Edge'),'HIT')
 env.PER_KEY={limit:async()=>({success:false})}
 assert.equal((await call(path,key)).status,429)
 env.PER_KEY=ok
 assert.equal((await call('/v1/keys/revoke',key)).status,204)
 assert.equal((await call(path,key)).status,401)
 assert.equal((await call(path)).status,401)
 assert.equal(calls,count)
 const now=Math.floor(Date.now()/1000)
 obj.write('issue:client',[1,2,3].map(d=>now-d*86400-1),now+86400)
 assert.equal((await obj.fetch(new Request('https://quota.internal/issue',{headers:{Client:'client',Proof:'new'}}))).status,429)
})
