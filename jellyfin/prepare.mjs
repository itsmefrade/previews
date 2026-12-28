import {cleanupFilter} from '../lib/clean.mjs'
import {enrolled,sampleLoopback} from './local.mjs'
import {providerFor} from '../lib/hosted.mjs'
import '../lib/sync.cjs'
import {NoTiles} from '../lib/tilesource.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {stat,mkdir,writeFile} from 'node:fs/promises'
import {join,isAbsolute} from 'node:path'
import {pathToFileURL} from 'node:url'
const {describe,compare,consensus}=globalThis.PreviewsMatch
const run=promisify(execFile)
async function ff(args,signal){
 return (await run(process.env.PREVIEWS_FFMPEG||'ffmpeg',['-hide_banner','-v','error','-nostdin','-threads','2','-filter_threads','1',...args],{signal,timeout:40000,maxBuffer:100000000,encoding:'buffer'})).stdout
}
const area=96*54
function vecs(raw){return Array.from({length:Math.floor(raw.length/area)},(_,i)=>describe(raw.subarray(i*area,(i+1)*area),96,54))}
export async function prepare({file,work,end,title},signal,provider=providerFor(process.env.PREVIEWS_URL)){
 if(!isAbsolute(file)||!(await stat(file)).isFile()||!Number.isFinite(end)||end<=0)throw Error('local video required')
 const target=await enrolled(file)
 if(target===null)return null
 const processFile=async input=>{
 const t=await provider(title,signal)
 const {width,height,count,step,source}=t
 if(Math.abs(end-count*step)>Math.max(75,end*.04))return null
 const out=join(work,'out')
 await mkdir(out)
 for(const [i,b] of t.sheets.entries())await writeFile(join(work,'in'+String(i).padStart(5,'0')+'.jpg'),b)
 const sheets=['-framerate','1','-i',join(work,'in%05d.jpg')]
 const cut='format=yuv444p,untile='+t.columns+'x'+t.rows+',trim=end_frame='+count
 const raw=['-pix_fmt','gray','-f','rawvideo','pipe:1']
 const pics=vecs(await ff([...sheets,'-vf',cut+',scale=96:54',...raw],signal))
 const samples=[]
 for(const f of [.18,.78,.32,.62,.48,.88,.1,.7,.39,.56]){
  const n=Math.floor(count*f),a=pics[n]
  if(!a||pics.some((b,i)=>Math.abs(i-n)>1&&compare(a,b)>.91))continue
  let best={score:0,shift:0}
  const guess=consensus(samples,5,2)?.shift
  if(target){
   // Decode a short window once per anchor. The relay never follows redirects.
   const start=Math.max(0,n*step-6)
   const frames=vecs(await ff(['-ss',String(start),'-protocol_whitelist','http,tcp','-f','matroska','-i',input,'-map','0:v:0','-an','-sn','-frames:v','13','-vf','fps=1,scale=96:54',...raw],signal))
   for(const [j,b] of frames.entries()){
    const score=compare(a,b)
    const shift=start+j-n*step
    if(score>best.score)best={score,shift}
    if(shift===0&&score>.965){best={score,shift};break}
   }
  }else for(const shift of new Set([guess,0,5,10,-5,15,-10,20,-15,25,-20,30,-25,-30])){
   if(shift===undefined)continue
   const pos=n*step+shift
   if(pos<0||pos>=end)continue
   const frames=vecs(await ff(['-ss',String(pos),'-protocol_whitelist','file','-i',input,'-map','0:v:0','-an','-sn','-frames:v','1','-vf','scale=96:54',...raw],signal))
   const score=compare(a,frames[0])
   if(score>best.score)best={score,shift}
   if(score>.975)break
  }
  if(best.score>.87)samples.push({...best,f})
  if(!target&&samples.length>=6)break
  const agreed=target&&consensus(samples,2)
  if(agreed&&agreed.group.length>=4&&agreed.group.some(x=>x.f<.45)&&agreed.group.some(x=>x.f>.55))break
 }
 const match=consensus(samples,target?2:5)
 if(!match||!match.group.some(x=>x.f<.45)||!match.group.some(x=>x.f>.55))return null
 const shift=match.shift
 // A smaller uniform time grid can represent offsets between two original frames.
 let repeat=1
 if(shift%step!==0){
  const gcd=(a,b)=>b?gcd(b,a%b):a
  repeat=target?step/gcd(step,Math.abs(shift)):Math.min(6,Math.max(1,Math.round(step/5)))
 }
 const interval=Math.round(step*1000/repeat),move=Math.round(shift*1000/interval)
 const total=Math.min(count*repeat+move,Math.ceil(end*1000/interval))
 if(total<1||total>20000)return null
 const offset=move>0?'tpad=start='+move+':start_mode=clone':'trim=start_frame='+(-move)+',setpts=PTS-STARTPTS'
 const sample=await ff([...sheets,'-vf',cut,'-frames:v',String(Math.min(32,count)),'-fps_mode','passthrough',...raw],signal)
 const filter=cut+cleanupFilter(sample,width,height)+',settb=1/1,setpts=N,tpad=stop_mode=clone:stop=1,fps='+repeat+','+offset+',trim=end_frame='+total+',tile=10x10,format=yuvj444p'
 await ff([...sheets,'-vf',filter,'-fps_mode','passthrough','-c:v','mjpeg','-q:v','2','-start_number','0',join(out,'%d.jpg')],signal)
 let max=0
 for(let i=0;i<Math.ceil(total/100);i++)max=Math.max(max,(await stat(join(out,i+'.jpg'))).size)
 return {width,height,count:total,interval,bandwidth:Math.ceil(max*8000/(100*interval)),source,shift}
 }
 return target?sampleLoopback(target,signal,processFile):processFile(file)
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  let json=''
  for await(const chunk of process.stdin)json+=chunk
  const r=await prepare(JSON.parse(json),AbortSignal.timeout(180000))
  if(!r)process.exitCode=3
  else process.stdout.write(JSON.stringify(r))
 }catch(e){process.exitCode=e instanceof NoTiles?3:1}
}
