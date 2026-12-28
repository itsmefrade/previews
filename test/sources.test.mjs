import test from 'node:test'
import assert from 'node:assert/strict'
import {selectTiles,fetchTiles,NoTilesYet} from '../lib/tilesource.mjs'
const signal=new AbortController().signal
test('primary success skips every fallback',async()=>{
 const calls=[]
 const winner=await selectTiles(async source=>{calls.push(source);return source},signal)
 assert.deepEqual(calls,['Mercury']);assert.equal(winner,'Mercury')
})
test('HTTP race cancels losers and never starts browser',async()=>{
 const calls=[],stopped=[]
 const winner=await selectTiles(async(s,active)=>{
  calls.push(s)
  if(s==='Mercury')throw Error('no')
  if(s==='Venus')return s
  return new Promise((_,fail)=>active.addEventListener('abort',()=>{stopped.push(s);fail(active.reason)}))
 },signal)
 assert.equal(winner,'Venus');assert.equal(calls.length,5);assert.equal(stopped.length,3)
})
test('browser starts after all HTTP sources fail',async()=>{
 const calls=[],ended=[]
 const winner=await selectTiles(async s=>{
  calls.push(s)
  if(['Saturn','Uranus','Neptune','Pluto'].includes(s)){
   assert.equal(ended.length,5);if(s==='Saturn')return s
  }
  await Promise.resolve();ended.push(s);throw new NoTilesYet()
 },signal)
 assert.equal(winner,'Saturn');assert.equal(calls.length,9)
})
test('headless opt out returns retryable no tiles',async()=>{
 let n=0
 await assert.rejects(selectTiles(async()=>{n++;throw new NoTilesYet()},signal,{headless:false}),NoTilesYet)
 assert.equal(n,5)
})
test('caller cancellation stops the pipeline',async()=>{
 const c=new AbortController();let n=0
 await assert.rejects(selectTiles(async()=>{n++;c.abort();throw Error()},c.signal),{name:'AbortError'})
 assert.equal(n,1)
})
test('a title without a valid ID is rejected',async()=>{
 await assert.rejects(fetchTiles({type:'movie',imdb:'abc'},signal),/invalid IMDb/)
})

test('Pluto is a final fallback and can win even if all other sources fail',async()=>{
 const calls=[]
 const win=await selectTiles(async s=>{
  calls.push(s)
  if(s==='Pluto')return s
  throw new NoTilesYet()
 },signal)
 assert.deepEqual(calls.slice(5).sort(),['Neptune','Pluto','Saturn','Uranus'])
 assert.equal(win,'Pluto')
})
import {mediaHeaders} from '../lib/tilesource.mjs'
test('proxy forwards only a safe HTTPS referrer',()=>{
 const opts={referrer:'https://user:pass@one.example/play?v=7#chapter',referrerPolicy:'strict-origin-when-cross-origin'}
 const ref=(host,o=opts)=>mediaHeaders(new URL('https://'+host),o).referer
 assert.equal(ref('one.example'),'https://one.example/play?v=7')
 assert.equal(ref('two.example'),'https://one.example/')
 assert.equal(ref('two.example',{...opts,referrerPolicy:'no-referrer'}),undefined)
 assert.equal(ref('two.example',{headers:{Referer:'https://secret.example/'}}),undefined)
})
