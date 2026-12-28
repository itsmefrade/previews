import {launch} from '@cloudflare/playwright'
import {timingSafeEqual} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {indexCues,matchedImage,routes} from '../lib/timeline.mjs'
const fail=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}})
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))

async function collect(browser,[source,url,hosts],deadline,budget){
 const page=await browser.newPage({viewport:{width:1280,height:720}})
 const pictures=new Map()
 let timeline,closed=false
 try{
  await page.route('**/*',r=>{
   const req=r.request()
   return req.resourceType()==='media'||/\.(m4s|ts|mp4|aac|webm)(\?|$)/i.test(req.url())?r.abort():r.continue()
  })
  page.on('popup',p=>p.close().catch(()=>{}))
  page.on('response',async response=>{
   try{
    if(response.status()!==200||closed)return
    const u=new URL(response.url())
    if(u.protocol!=='https:'||u.username||u.password||u.port||!hosts.includes(u.hostname))return
    const mime=response.headers()['content-type']||''
    const image=/^image\/(jpeg|webp)/.test(mime)
    if(!image&&!/\.vtt$|thumb|sprite|storyboard/i.test(u.pathname)&&!mime.startsWith('text/vtt'))return
    const frame=response.frame()
    const max=image?8000000:2000000
    if(Number(response.headers()['content-length'])>max||budget.left<=0)return
    const b=await response.body()
    if(closed||b.length>max||b.length>budget.left)return
    if(image){
     if(!pictures.has(frame))pictures.set(frame,new Map())
     const map=pictures.get(frame)
     if(!map.has(u.href)){map.set(u.href,b);budget.left-=b.length}
    }else if(!timeline){
     const vtt=b.toString('utf8')
     const {files,cues}=indexCues(vtt,u,hosts)
     if(files.length<=64&&cues.length>=20)timeline={frame,files,cues,vtt,url:u.href}
    }
   }catch{}
  })
  await page.goto(url,{waitUntil:'commit',timeout:6000})
  while(Date.now()<deadline&&!page.isClosed()){
   let fraction=.35
   if(timeline){
    const {frame,files,cues,vtt,url:address}=timeline
    const sheets=files.map(f=>matchedImage(f.url,address,pictures.get(frame)||new Map()))
    const missing=sheets.findIndex(x=>!x)
    if(missing<0){
     const header=Buffer.from(JSON.stringify({source,url:address,vtt,sizes:sheets.map(s=>s.length)}))
     const size=Buffer.alloc(4);size.writeUInt32BE(header.length)
     return new Response(new Blob([size,header,...sheets]),{headers:{'Content-Type':'application/octet-stream','Cache-Control':'no-store'}})
    }
    fraction=(files[missing].cells[0].start+.1)/cues.at(-1).end
   }
   await page.mouse.move(600,360)
   for(const frame of timeline?[timeline.frame]:page.frames()){
    const rail=frame.locator('.jw-slider-container,[class$=\'seek-track\'],[class$=\'timeline-track\'],[role=slider],input[type=range]').first()
    const box=await rail.boundingBox({timeout:160}).catch(()=>null)
    if(box&&box.width>300)await page.mouse.move(box.x+box.width*fraction,box.y+box.height/2)
   }
   await sleep(300)
  }
  throw Error('no complete timeline')
 }finally{closed=true;await page.close().catch(()=>{})}
}
export default {
 async fetch(req,env){
  const u=new URL(req.url)
  if(req.method!=='GET'||u.search)return fail(400)
  if(!env.BROWSER_KEY||env.BROWSER_KEY.length<32)return fail(503)
  const expected=Buffer.from('Bearer '+env.BROWSER_KEY),auth=Buffer.from(req.headers.get('Authorization')||'')
  if(expected.length!==auth.length||!timingSafeEqual(auth,expected))return fail(401)
  const m=/^\/(movie|tv)\/([1-9]\d{0,10})(?:\/(\d{1,4})\/([1-9]\d{0,3}))?$/.exec(u.pathname)
  if(!m||(m[1]==='tv')!==!!m[3])return fail(404)
  if(!(await env.STARTS.limit({key:'account'})).success)return fail(429)
  const sources=routes({type:m[1],tmdb:m[2],season:m[3],episode:m[4]})
  let browser
  try{
   browser=await launch(env.BROWSER)
   const budget={left:26000000}
   for(let i=0;i<sources.length;i+=2){
    const end=Date.now()+11000
    try{return await Promise.any(sources.slice(i,i+2).map(route=>collect(browser,route,end,budget)))}catch{}
   }
   return fail(404)
  }catch{return fail(503)}
  finally{await browser?.close().catch(()=>{})}
 }
}
