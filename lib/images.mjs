import {cleanupFilter} from './clean.mjs'
import './sync.cjs'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {withRanges} from './media.mjs'
import {requireThat} from './ids.mjs'
const {describe,compare,consensus}=globalThis.PreviewsMatch
const exec=promisify(execFile)
const flags=['-v','error','-nostdin','-threads','2','-filter_threads','1']
const jpeg=['-c:v','mjpeg','-q:v','2','-pix_fmt','yuvj444p','-f','image2pipe','pipe:1']
export function ffmpeg(buffers,args,signal){
 return new Promise((ok,fail)=>{
  const p=spawn('ffmpeg',[...flags,...args],{signal:AbortSignal.any([AbortSignal.timeout(30000),...signal?[signal]:[]]),stdio:['pipe','pipe','ignore']})
  const chunks=[];let len=0
  p.once('error',fail);p.stdin.on('error',()=>{})
  p.stdout.on('data',b=>{len+=b.length;if(len>64000000)p.kill();else chunks.push(b)})
  p.on('close',code=>code===0&&len>0&&len<=64000000?ok(Buffer.concat(chunks)):fail(Error('image_processing_failed')))
  for(const b of buffers)p.stdin.write(b)
  p.stdin.end()
 })
}
const pipe=(sheets,args,signal)=>ffmpeg(sheets,['-framerate','1','-f','image2pipe','-c:v','mjpeg','-i','pipe:0',...args],signal)
const untile=t=>'format=yuv444p,untile='+t.columns+'x'+t.rows+',trim=end_frame='+t.count+',setpts=PTS-STARTPTS'
export async function align(timeline,version,origin,signal){
 return withRanges(version,origin,signal,async url=>{
  const input=['-protocol_whitelist','http,tcp','-probesize','192k','-analyzeduration','100000','-f',version.format,'-i',url]
  const run=async(cmd,args,signalForRun=signal)=>(await exec(cmd,args,{signal:signalForRun,encoding:'buffer',timeout:28000,maxBuffer:2000000})).stdout
  const [t,duration]=await Promise.all([timeline,run('ffprobe',['-v','error',...input,'-show_entries','format=duration','-of','default=nw=1:nk=1'])])
  const end=Number(duration)
  requireThat(Number.isFinite(end)&&end>0&&Math.abs(end-t.step*t.count)<=Math.max(75,end*.04),409,'duration_mismatch')
  const gray=['-pix_fmt','gray','-f','rawvideo','pipe:1'],area=96*54
  const raw=await pipe(t.sheets,['-vf',untile(t)+',scale=96:54','-frames:v',String(t.count),...gray],signal)
  requireThat(raw.length===area*t.count,422,'invalid_sheet')
  const pics=Array.from({length:t.count},(_,i)=>describe(raw.subarray(i*area,(i+1)*area),96,54))
  // Compare each decoded frame with nearby cues instead of seeking for each offset.
  const anchors=[.18,.78,.32,.62,.48,.88,.1,.7,.39,.56]
  const good=m=>m&&m.group.some(x=>x.f<.45)&&m.group.some(x=>x.f>.55)
  // Each independent part of the movie can cast only one vote.
  function identify(frame,pos,f){
   const actual=describe(frame,96,54)
   if(!actual)return
   let best={score:0},runner=0
   for(let i=Math.max(0,Math.ceil((pos-30)/t.step));i<t.count&&i*t.step<=pos+30;i++){
    const score=compare(pics[i],actual)
    if(score>best.score){
     runner=best.score
     best={score,index:i,shift:pos-i*t.step,f}
    }else runner=Math.max(runner,score)
   }
   if(best.score>.87&&best.score-runner>.035&&!pics.some((p,i)=>Math.abs(i-best.index)>1&&compare(pics[best.index],p)>.91))return best
  }
  async function probe(n,mode,offset,signal){
   const pos=n*t.step+offset,f=n/t.count
   if(pos>=end)return
   const args=[...flags,'-ss',String(pos),...input,'-map','0:v:0','-an','-sn']
   if(mode==='single'){
    const frame=await run('ffmpeg',[...args,'-frames:v','1','-vf','scale=96:54',...gray],signal)
    return frame.length===area?identify(frame,pos,f):undefined
   }
   // Sample a short window with one seek. Read the decoded presentation times,
   // so variable frame rates and missing frames do not shift later samples.
   const spacing=mode==='midpoint' ? 0.5 : Math.min(5,t.step/4)
   const filter="select='gte(t,selected_n*"+spacing+")',scale=96:54,showinfo"
   const {stdout,stderr}=await exec('ffmpeg',[...args,'-v','info','-t',String(4*spacing),
    '-vf',filter,'-frames:v','4','-fps_mode','passthrough',...gray],
    {signal,encoding:'buffer',timeout:28000,maxBuffer:2000000})
   const pts=[...stderr.toString().matchAll(/showinfo.*?pts_time:\s*([0-9.eE+-]+)/g)]
   const matches=[]
   for(let i=0;i<Math.min(4,pts.length,Math.floor(stdout.length/area));i++){
    const at=pos+Number(pts[i][1])
    if(!Number.isFinite(at)||at>=end)continue
    const candidate=identify(stdout.subarray(i*area,(i+1)*area),at,f)
    if(candidate)matches.push(candidate)
   }
   matches.sort((a,b)=>b.score-a.score)
   const top=matches[0]
   // Static shots cannot locate a cut precisely.
   if(top&&!matches.some(m=>Math.abs(m.shift-top.shift)>2&&top.score-m.score<.02))return top
  }
  const slots=[...new Set(anchors.map(f=>Math.floor(t.count*f)))]
  const votes=new Map()
  let match
  // Most 10 s sheets sample either the midpoint or the start of each cue.
  // A predicted phase is only a seek hint. Require independent visual matches.
  const phases=t.step===10?[3.5,0]:[0]
  async function batch(list,mode,offset=0){
   const stop=new AbortController()
   const sampleSignal=AbortSignal.any([signal,stop.signal])
   const hits=await Promise.allSettled(list.map(async n=>{
    const hit=await probe(n,mode,offset,sampleSignal)
    if(!hit||stop.signal.aborted)return
    votes.set(n,hit)
    match=consensus([...votes.values()],2)
    if(good(match)&&match.group.every(v=>v.score>.93))stop.abort()
   }))
   signal.throwIfAborted()
   if(hits.every(x=>x.status==='rejected')&&!votes.size)throw hits[0].reason
  }
  for(const offset of phases){
   await batch(slots.slice(0,5),offset?'midpoint':'single',offset)
   if(good(match))break
   if(votes.size>=2){
    await batch(slots.slice(5,9),offset?'midpoint':'single',offset)
    if(good(match))break
   }
  }
  for(let i=0;!good(match)&&i<slots.length;i+=4){
   await batch(slots.slice(i,i+4),'wide')
  }
  requireThat(good(match),409,'no_visual_match')
  // Preserve half-second matches only when Jellyfin can represent the grid.
  const half=Math.round(match.shift*2)*500
  const interval=gcd(Math.round(t.step*1000),Math.abs(half))
  const offsetMs=interval>=1000&&Math.ceil(end*1000/interval)<=5000?half:Math.round(match.shift)*1000
  return {offsetMs,durationMs:Math.round(end*1000),matches:match.group.length}
 })
}
const gcd=(a,b)=>b?gcd(b,a%b):a
export async function render(t,sync,signal){
 const step=Math.round(t.step*1000),offsetMs=sync?.offsetMs||0
 const durationMs=sync?.durationMs||step*t.count
 const intervalMs=gcd(step,Math.abs(offsetMs)),repeat=step/intervalMs,move=offsetMs/intervalMs
 const count=Math.ceil(durationMs/intervalMs)
 requireThat(count>0&&count<=5000&&intervalMs>=1000&&repeat<=60,422,'grid_too_large')
 const cols=Math.ceil(Math.sqrt(count*9/16)),rows=Math.ceil(count/cols)
 const width=count<=2500?160:112,height=width*9/16
 const shift=move>0?'tpad=start='+move+':start_mode=clone':'trim=start_frame='+(-move)+',setpts=PTS-STARTPTS'
 const sample=await pipe([t.sheets[0]],['-vf',untile(t),'-frames:v',String(Math.min(t.count,32)),'-fps_mode','passthrough','-pix_fmt','gray','-f','rawvideo','pipe:1'],signal)
 const trim=cleanupFilter(sample,t.width,t.height)
 const vf=untile(t)+trim+',settb=1/1,setpts=N,tpad=stop_mode=clone:stop=1,fps='+repeat+','+shift+',tpad=stop_mode=clone:stop='+count+',trim=end_frame='+count+',scale='+width+':'+height+':force_original_aspect_ratio=decrease,pad='+width+':'+height+':(ow-iw)/2:(oh-ih)/2:black'
 const output=async(c,r,frames)=>pipe(t.sheets,['-vf',vf+',tile='+c+'x'+r,'-frames:v',String(frames),'-fps_mode','passthrough',...jpeg],signal)
 const [sprite,pages,strip]=await Promise.all([output(cols,rows,1),output(10,10,Math.ceil(count/100)),
  pipe(t.sheets,['-vf',vf,'-frames:v',String(count),'-fps_mode','passthrough',...jpeg],signal)])
 function split(pack){
 const tiles=[]
 for(let at=0;at<pack.length;){
  const i=pack.indexOf(Buffer.from([255,217]),at)
  requireThat(i>=0&&pack.readUInt16BE(at)===65496,422,'invalid_jpeg')
  tiles.push(pack.subarray(at,i+2));at=i+2
 }
 return tiles
 }
 const tiles=split(pages),frames=split(strip)
 requireThat(frames.length===count&&tiles.length===Math.ceil(count/100),422,'incomplete_tiles')
 return {sprite,tiles,frames,meta:{source:t.source,width,height,intervalMs,count,columns:cols,rows,durationMs,offsetMs,syncVerified:!!sync,matches:sync?.matches||0}}
}
export function frame(result,index){return result.frames[index]}
