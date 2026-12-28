import {service} from '../server.mjs'
import {providerFor} from '../lib/hosted.mjs'
import {once} from 'node:events'
import {prepare} from '../jellyfin/prepare.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const ff=(...args)=>execFileSync('ffmpeg',['-v','error',...args])
const work=await mkdtemp(join(tmpdir(),'previews-fixture-'))
try{
 const file=join(work,'example.mkv')
 ff('-f','lavfi','-i','nullsrc=s=160x90:r=1/5:d=240,geq=lum=128+92*sin((floor(X/16)*31+floor(Y/10)*79+27)*(N+1)*1.859):cb=128:cr=128','-c:v','ffv1',file)
 ff('-i',file,'-vf',"select='eq(mod(n,2),1)',tile=6x4",'-frames:v','1',join(work,'sprite.jpg'))
 const sheet=await readFile(join(work,'sprite.jpg'))
 const server=service({PREVIEWS_MODE:'public'},async()=>({source:'Mercury',width:160,height:90,count:24,step:10,sheets:[sheet],columns:6,rows:4})).listen(0,'127.0.0.1')
 await once(server,'listening')
 let result
 try{
  result=await prepare({work,file,end:240,title:{type:'movie',tmdb:'1'}},AbortSignal.timeout(45000),providerFor('http://127.0.0.1:'+server.address().port))
 }finally{server.close();server.closeAllConnections()}
 console.log(result)
 assert.equal(result?.shift,5)
 assert.equal(result.interval,5000)
 assert.equal(result.count,48)
 ff('-i',join(work,'out','0.jpg'),'-f','null','-')
 const invalid=await prepare({work,file,end:800},AbortSignal.timeout(15000),async()=>({source:'wrong duration',width:160,height:90,count:24,step:10,sheets:[sheet],columns:6,rows:4}))
 assert.equal(invalid,null)
 assert.equal(globalThis.PreviewsMatch.consensus([{shift:0},{shift:10},{shift:-20},{shift:35}]),null)
}finally{await rm(work,{recursive:true,force:true})}
