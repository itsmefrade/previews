import {ffmpeg} from './images.mjs'
import {fileURLToPath} from 'node:url'
import {availableParallelism} from 'node:os'
// 2xLiveActionV1_SPAN takes one fixed size. Smaller pictures are padded and cropped again. See models/NOTICE.
const W=160,H=90,model=fileURLToPath(new URL('../models/2x-live-action-span-fp16.onnx',import.meta.url))
const bits=new Uint16Array(256),levels=new Uint8Array(65536)
for(let i=1;i<256;i++){
 const v=i/255,e=Math.floor(Math.log2(v))
 bits[i]=(e+15<<10)+Math.round((v/2**e-1)*1024)
}
for(let i=0;i<65536;i++){
 const e=i>>10&31,m=i&1023,v=e?2**(e-15)*(1+m/1024):m/2**24
 levels[i]=i>>15?0:Math.min(255,Math.round(v*255))
}
export async function engine(){
 const {InferenceSession,Tensor}=await import('onnxruntime-node').then(m=>m.default)
 const session=await InferenceSession.create(model,{executionProviders:['cpu'],intraOpNumThreads:Math.max(1,Math.min(4,availableParallelism()>>1)),interOpNumThreads:1})
 return async(jpeg,{width,height})=>{
  const rgb=await ffmpeg([jpeg],['-f','image2pipe','-c:v','mjpeg','-i','pipe:0','-vf','pad='+W+':'+H+':0:0,format=rgb24','-f','rawvideo','pipe:1'])
  if(rgb.length!==W*H*3)throw Error('unexpected_picture')
  const input=new Uint16Array(rgb.length),area=W*H
  for(let i=0;i<area;i++)for(let c=0;c<3;c++)input[c*area+i]=bits[rgb[i*3+c]]
  const tensor=new Tensor('float16',input,[1,3,H,W])
  // On Node 24 and later the package wraps FP16 data in a Float16Array that its own binding cannot read.
  tensor.cpuData=input
  const {output}=await session.run({input:tensor})
  const half=new Uint16Array(output.data.buffer,output.data.byteOffset,output.data.length),large=Buffer.alloc(half.length)
  for(let i=0;i<area*4;i++)for(let c=0;c<3;c++)large[i*3+c]=levels[half[c*area*4+i]]
  return ffmpeg([large],['-f','rawvideo','-pix_fmt','rgb24','-s',W*2+'x'+H*2,'-i','pipe:0','-vf','crop='+width*2+':'+height*2+':0:0','-c:v','mjpeg','-q:v','2','-pix_fmt','yuvj420p','-f','image2pipe','pipe:1'])
 }
}
// Returns the upscaled picture, or undefined when the caller should send the original.
export function upscaler({load=engine,wait=1500,queue=4,keep=128}={}){
 const done=new Map(),jobs=new Map()
 let run,off=false,tail=Promise.resolve()
 async function work(jpeg,size){
  run??=load().catch(e=>{
   off=true
   if(e.code!=='ERR_MODULE_NOT_FOUND')console.warn('Upscaling disabled:',e.message)
   throw e
  })
  return (await run)(jpeg,size)
 }
 return async(key,jpeg,size)=>{
  if(off||size.width>W||size.height>H)return
  const ready=done.get(key)
  if(ready){done.delete(key);done.set(key,ready);return ready}
  let job=jobs.get(key)
  if(!job){
   if(jobs.size>=queue)return
   job=tail.then(()=>work(jpeg,size)).then(picture=>{
    if(done.size>=keep)done.delete(done.keys().next().value)
    done.set(key,picture)
    return picture
   },()=>{}).finally(()=>jobs.delete(key))
   tail=job
   jobs.set(key,job)
  }
  let timer
  try{return await Promise.race([job,new Promise(ok=>{timer=setTimeout(ok,wait)})])}
  finally{clearTimeout(timer)}
 }
}
