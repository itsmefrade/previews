import test from 'node:test'
import assert from 'node:assert/strict'
import {detectInset,cleanupFilter} from '../lib/clean.mjs'
const sample=n=>Buffer.concat([Buffer.alloc(160*n),Buffer.alloc(160*(90-2*n),140),Buffer.alloc(160*n)])
test('thin mattes require a stable border on both sides',()=>{
 const frames=(...ns)=>Buffer.concat(ns.map(sample))
 assert.equal(detectInset(frames(2,2,2,3),160,90),2)
 assert.equal(detectInset(frames(0,2,0,0),160,90),0)
 assert.equal(cleanupFilter(frames(12,12,12,12),160,90),'')
 assert.equal(cleanupFilter(Buffer.alloc(160*90*32),160,90),'')
 assert.equal(cleanupFilter(frames(0,0,0),160,90),'')
})
