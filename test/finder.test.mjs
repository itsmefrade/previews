import test from 'node:test'
import assert from 'node:assert/strict'
import finder from '../worker/index.mjs'
import {fetchTimeline} from '../lib/tilesource.mjs'
import {labels} from '../lib/providers.mjs'
test('finder shares public timelines, rejects arbitrary paths and enforces the lookup limit',async t=>{
 const previous=globalThis.caches,oldFetch=globalThis.fetch,cache=new Map(),jobs=[]
 const sample='WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nsprite-001.jpg#xywh=0,0,160,90\n'
 let calls=0,success=true
 globalThis.caches={default:{match:async k=>cache.get(k)?.clone(),put:async(k,v)=>cache.set(k,v)}}
 const load=p=>finder.fetch(new Request('https://finder.example'+p),{LOOKUPS:{limit:async()=>({success})}},{waitUntil:p=>jobs.push(p)})
 globalThis.fetch=async url=>{
  if(url.hostname==='finder.example')return load(url.pathname)
  assert.equal(url.href,'https://mercury.invalid/storyboards/259909/s2_e9/thumbs.vtt')
  calls++;return new Response(sample)
 }
 const previousURL=process.env.PREVIEWS_FINDER
 process.env.PREVIEWS_FINDER='https://finder.example'
 t.after(()=>{globalThis.caches=previous;globalThis.fetch=oldFetch;if(previousURL)process.env.PREVIEWS_FINDER=previousURL;else delete process.env.PREVIEWS_FINDER})
 const read=()=>fetchTimeline('Mercury',{type:'tv',tmdb:259909,season:2,episode:9},{signal:AbortSignal.timeout(5000)})
 assert.equal((await read()).files.length,1)
 await Promise.all(jobs)
 assert.equal((await read()).cues[0].width,160)
 assert.equal(calls,1)
 assert.equal((await load('/v1/Mercury/movie/1?url=bad')).status,404)
 assert.equal((await load('/v1/Mercury/tv/259909/2/9')).headers.get('Cache-Control'),'public, max-age=3600')
 success=false
 const blocked=await load('/v1/Mercury/tv/259909/2/9')
 assert.equal(blocked.status,429);assert.equal(blocked.headers.get('Retry-After'),'60')
 await assert.rejects(read(),/rate limit/)
 assert.equal(calls,1)
 assert.equal(new Set(Object.values(labels)).size,9)
})
