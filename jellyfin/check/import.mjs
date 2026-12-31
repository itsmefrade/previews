// Import a generated video through the plugin's pipeline and inspect the sheets it writes.
import {service} from '../../server.mjs'
import {once} from 'node:events'
import {execFileSync} from 'node:child_process'
import {mkdtemp,mkdir,readFile,readdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import assert from 'node:assert/strict'
const [dotnet,check]=process.argv.slice(2),encoder=process.env.PREVIEWS_FFMPEG||'ffmpeg'
const ff=(...args)=>execFileSync('ffmpeg',['-v','error',...args],{maxBuffer:100000000})
const work=await mkdtemp(join(tmpdir(),'previews-check-'))
const mean=file=>[...ff('-i',file,'-vf','scale=1:1:flags=area+accurate_rnd+full_chroma_int+full_chroma_inp,format=rgb24','-f','rawvideo','pipe:1')]
try{
 // The sheet holds every second picture, five seconds late. The import must repeat each one and shift them back.
 const file=join(work,'example.mkv'),sprite=join(work,'sprite.jpg')
 ff('-f','lavfi','-i','nullsrc=s=160x90:r=1/5:d=1200,geq=lum=128+92*sin((floor(X/16)*31+floor(Y/10)*79+27)*(N+1)*1.859):cb=118:cr=138','-c:v','ffv1',file)
 ff('-i',file,'-vf',"select='eq(mod(n,2),1)',tile=12x10",'-frames:v','1',sprite)
 const sheets=[await readFile(sprite)]
 const server=service({PREVIEWS_MODE:'public'},async()=>({source:'Mercury',width:160,height:90,count:120,step:10,sheets,columns:12,rows:10})).listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
  for(const [budget,width] of [[300,320],[.01,160]]){
   const dir=join(work,String(width))
   await mkdir(dir)
   const env={...process.env,PREVIEWS_URL:'http://127.0.0.1:'+server.address().port}
   const {stdout}=await promisify(execFile)(dotnet,[check,'import',encoder,dir,file,'1200','1',String(budget)],{env,timeout:120000})
   const result=JSON.parse(stdout)
   console.log(result)
   assert.equal(result.Width,width)
   assert.equal(result.Count,240)
   assert.equal(result.Shift,5)
   const folder=join(dir,result.Folder)
   assert.equal((await readdir(folder)).length,3)
   if(width===160)continue
   // Same pictures in the same cells and the same colours as the unscaled sheets.
   for(const name of await readdir(folder)){
    const [large,small]=[mean(join(folder,name)),mean(join(dir,'out',name))]
    console.log(name,'mean colour',large.join(),'unscaled',small.join())
    // FFmpeg 6 converts 4:2:0 and 4:4:4 pictures up to 4 levels apart.
    assert(large.every((v,i)=>Math.abs(v-small[i])<=5),name+' '+large+' / '+small)
    const luma=(f,...scale)=>ff('-i',f,'-vf',[...scale,'scale=160:90:flags=area','format=gray'].join(','),'-f','rawvideo','pipe:1')
    const [a,b]=[luma(join(folder,name)),luma(join(dir,'out',name))]
    assert(a.reduce((n,v,i)=>n+Math.abs(v-b[i]),0)/a.length<3,name)
   }
  }
 }finally{server.close();server.closeAllConnections()}
}finally{await rm(work,{recursive:true,force:true})}
