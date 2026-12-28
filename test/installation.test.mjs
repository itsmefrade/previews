import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,stat,unlink,rmdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {installation} from '../lib/installation.mjs'

test('discovery enrolls once, persists, renews on expiry and respects revocation',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'previews-test-'))
 const file=join(dir,'discovery.key')
 const original=globalThis.fetch
 t.after(async()=>{globalThis.fetch=original;await unlink(file).catch(()=>{});await rmdir(dir)})
 let registrations=0,revoked=false
 const key='ins_'+'a'.repeat(24)+'.'+(Math.floor(Date.now()/1000)+3600)+'.'+'b'.repeat(43)
 globalThis.fetch=async(url,opts)=>{
  assert.equal(opts.redirect,'error')
  if(opts.method==='POST'){
   assert.equal(url,'https://previews.frade.workers.dev/install/aiostreams')
   registrations++
   return Response.json({key})
  }
  assert.equal(url,'https://previews.frade.workers.dev/discovery/movie/278')
  assert.equal(opts.headers.Authorization,'Bearer '+key)
  return new Response(null,{status:revoked?401:200})
 }
 const call=client=>client('movie/278',AbortSignal.timeout(5000))
 const client=installation(dir)
 await Promise.all([call(client),call(client)])
 assert.equal(await readFile(file,'utf8'),key)
 if(process.platform!=='win32')assert.equal((await stat(file)).mode&0o777,0o600)
 await call(installation(dir))
 assert.equal(registrations,1)
 await writeFile(file,key.replace(/\.\d+\./,'.1000000000.'))
 await call(installation(dir))
 revoked=true
 assert.equal((await call(installation(dir))).status,401)
 assert.equal(registrations,2)
 await assert.rejects(client('https://example.com',AbortSignal.timeout(500)),/Invalid lookup/)
})
