import {setTimeout as sleep} from 'node:timers/promises'
import {indexCues,makeSheet} from './tilesource.mjs'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function chromiumPath() {
  const found = [
    process.env.CHROME_PATH,
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe')
  ].find(path => path && existsSync(path))
  if (!found) throw new Error('Chromium bulunamadı. CHROME_PATH ile çalıştırılabilir dosyayı belirtin.')
  return found
}

// Chromium reads DevTools messages on fd 3 and writes on fd 4. No TCP port or shared profile.
function openBrowser(executable, profile, onFailure) {
  const child = spawn(executable, [
    '--headless', '--mute-audio', '--autoplay-policy=user-gesture-required',
    '--remote-debugging-pipe', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true })
  const [input, output] = child.stdio.slice(3)
  const pending = new Map()
  let seq = 0, rest = '', stopped = false
  let sessionId, onEvent
  function stop(error) {
    stopped = true
    for (const q of pending.values()) q.reject(error)
    pending.clear()
    onFailure(error)
  }
  const closed = new Promise(done => child.once('close', () => {
    stop(new Error('Chromium beklenmedik şekilde kapandı.'))
    done()
  }))
  child.on('error', stop)
  input.on('error', stop)
  output.on('error', stop)
  function send(method, params = {}, targetSession) {
    if (stopped) return Promise.reject(new Error('Chromium bağlantısı kapandı.'))
    const id = ++seq
    const q = Promise.withResolvers()
    pending.set(id, q)
    input.write(JSON.stringify({ id, sessionId: targetSession, method, params }) + '\0')
    return q.promise
  }
  output.setEncoding('utf8')
  output.on('data', chunk => {
    const parts = (rest + chunk).split('\0')
    rest = parts.pop()
    for (const part of parts) {
      if (!part || stopped) continue
      try {
        const m = JSON.parse(part)
        if (m.id) {
          const q = pending.get(m.id)
          pending.delete(m.id)
          if (m.error) q?.reject(new Error(m.error.message))
          else q?.resolve(m.result)
        } else if (m.sessionId) {
          onEvent(m.method, m.params, m.sessionId)
        }
      } catch (error) { onFailure(error) }
    }
  })
  async function close() {
    if (!stopped) send('Browser.close').catch(() => {})
    const kill = setTimeout(() => child.kill('SIGKILL'), 3500)
    await closed
    clearTimeout(kill)
  }
  async function attach(listener) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const attached = await send('Target.attachToTarget', { targetId, flatten: true })
    sessionId = attached.sessionId
    onEvent = listener
  }
  return { attach, send, session: (method, params) => send(method, params, sessionId), close }
}



// Uranus sometimes lists a relative subdirectory twice. Only match images
// the same document already received alongside its VTT. Never guess a URL.
import {matchedImage,routes} from './timeline.mjs'
export {matchedImage,routes}
export async function isolated(run,timeout,outer){
  outer.throwIfAborted()
  const exe=chromiumPath()
  const profile=await mkdtemp(join(tmpdir(),'previews-'))
  let browser,timer
  const stop=Promise.withResolvers(),controller=new AbortController()
  const cancel=()=>stop.reject(outer.reason)
  try{
    outer.throwIfAborted()
    outer.addEventListener("abort",cancel,{once:true})
    browser=openBrowser(exe,profile,stop.reject)
    timer=setTimeout(()=>stop.reject(Error('Zaman aşımı')),timeout)
    return await Promise.race([run(browser,controller.signal),stop.promise])
  }finally{
    outer.removeEventListener("abort",cancel)
    clearTimeout(timer)
    controller.abort()
    await browser?.close()
    await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:120})
  }
}
const allowed=(hosts,host)=>hosts.includes(host)

// Only read VTT/preview responses the page itself received, including its embedded player.
async function watch(browser,source,url,hosts,timeout,signal){
  const root=browser.session,frames=new Set(),pending=new Map(),pictures=new Map()
  let timeline,reason,bytes=0,hovers=0,frame
  const began=Date.now()
  const send=(sid,method,params={})=>sid?browser.send(method,params,sid):root(method,params)
  const setup=async sid=>{
    await send(sid,'Network.enable',{maxTotalBufferSize:20000000,maxResourceBufferSize:8200000})
    await send(sid,'Target.setAutoAttach',{autoAttach:true,flatten:true,waitForDebuggerOnStart:false})
    await send(sid,'Network.setBlockedURLs',{urls:['*.ts','*.ts?*','*.m4s','*.m4s?*','*.mp4','*.mp4?*','*.webm','*.aac']})
  }
  const id=(sid,p)=>sid+'/'+p.requestId
  await browser.attach((method,p,sid)=>{
    if(method==='Target.attachedToTarget'&&p.targetInfo.type==='iframe'){
      frames.add(p.sessionId)
      setup(p.sessionId).catch(()=>{})
    }
    if(method==='Target.detachedFromTarget')frames.delete(p.sessionId)
    if(method==='Network.responseReceived'){
      const {url:address,status,mimeType:mime}=p.response
      if(!address.startsWith('https://'))return
      const u=new URL(address)
      if(!allowed(hosts,u.hostname)||u.username||u.password||u.port)return
      const hint=/thumb|preview|sprite|storyboard|\.vtt/i.test(u.pathname)
      const image=/^image\/(?:jpeg|webp)$/.test(mime)&&(hint||p.type==='Image')
      if(!image&&!hint&&mime!=='text/vtt')return
      if(status>=400&&hint){reason='Önizleme HTTP '+status;return}
      if(status!==200||pending.size>=90)return
      const scope=sid+'/'+p.frameId+'/'+p.loaderId
      if(!timeline||timeline.scope===scope)pending.set(id(sid,p),{image,u,scope})
    }
    if(method==='Network.loadingFailed')pending.delete(id(sid,p))
    if(method!=='Network.loadingFinished')return
    const meta=pending.get(id(sid,p))
    if(!meta)return
    pending.delete(id(sid,p))
    const {image,u,scope}=meta
    if(p.encodedDataLength>(image?8000000:2000000)||bytes>48000000)return
    send(sid,'Network.getResponseBody',{requestId:p.requestId}).then(({body,base64Encoded})=>{
      if(signal.aborted||(timeline&&scope!==timeline.scope))return
      const data=Buffer.from(body,base64Encoded?'base64':'utf8')
      if(image){
        if(data.length>8000000||bytes+data.length>48000000)return
        if(!pictures.has(scope))pictures.set(scope,new Map())
        const seen=pictures.get(scope)
        if(seen.size<80&&!seen.has(u.href)){seen.set(u.href,data);bytes+=data.length}
        return
      }
      if(timeline||data.length>2000000)return
      const text=data.toString()
      if(!text.includes('#xywh='))return
      try{
        const parsed=indexCues(text,u,[...hosts,u.hostname])
        if(parsed.files.length>64)throw Error('Çok fazla sayfa')
        timeline={...parsed,scope,url:u.href}
        frame=sid
      }catch(e){reason=e.message}
    }).catch(()=>{})
  })
  await setup()
  await root('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false})
  const nav=await root('Page.navigate',{url})
  if(nav.errorText)throw Error('Sayfa açılamadı')
  const pause=async ms=>{signal.throwIfAborted();await sleep(ms,undefined,{signal})}
  const move=(x,y)=>root('Input.dispatchMouseEvent',{type:'mouseMoved',x:Math.round(x),y:Math.round(y)})
  const view=async(sid,expr)=>(await send(sid,'Runtime.evaluate',{expression:expr,returnByValue:true})).result?.value
  const rail=async()=>{
    const expr="(()=>{const rails=[...document.querySelectorAll('.jw-slider-container,[class$=\'seek-track\'],[class$=\'timeline-track\'],input[type=range],[role=slider],div')].map(el=>el.getBoundingClientRect()).filter(r=>r.width>innerWidth*.5&&r.y>innerHeight*.65&&r.y<innerHeight&&r.height>0&&r.height<=10);const r=rails.find(r=>r.height>=2);if(!r)return null;const v=document.querySelector('video');return {x:r.x,y:r.y+r.height/2,w:r.width,d:v?.duration||0,ready:!!document.querySelector('.jwplayer .jw-icon-display')}})()"
    return view(frames.has(frame)?frame:null,expr).catch(()=>null)
  }
  const deadline=began+timeout-800
  let moved=false,nextHover=began+1900
  while(!timeline&&Date.now()<deadline){
    if(!moved&&Date.now()-began>3500){await move(581,363);moved=true}
    if(source==='Pluto'&&Date.now()>nextHover){
      nextHover=Date.now()+900
      const point=await rail()
      if(point)await move(point.x+point.w*(0.12+((nextHover-began)%4000)/6000),point.y)
      else await move(523,650)
    }
    if(reason&&Date.now()-began>6500)break
    await pause(150)
  }
  if(!timeline)throw Error(reason||'Önizleme listesi görülmedi')
  const {files,cues}=timeline
  const sheet=f=>matchedImage(f.url,timeline.url,pictures.get(timeline.scope)||new Map())
  const missing=()=>files.filter(f=>!sheet(f))
  for(let k=0;k<9&&missing().length;k++)await pause(130)
  let runtime
  if(missing().length){
    await move(580,354);await pause(350)
    let track=await rail()
    for(let k=0;k<24&&!track?.d&&Date.now()<deadline;k++){
      await pause(240);await move(590+k,380);track=await rail()
    }
    runtime=track?.d||undefined
    for(let pass=0;pass<2&&missing().length;pass++){
      for(const f of missing()){
        if(Date.now()>=deadline)break
        const duration=runtime||cues.at(-1).end
        const start=f.cells[0].start,end=Math.min(duration,f.cells.at(-1).end)
        if(start>=end||!track)continue
        const at=start+(end-start)*(pass?0.68:0.42)
        const x=track.x+track.w*at/duration
        await move(x-3,track.y);await pause(90);await move(x,track.y);hovers++
        for(let j=0;j<10&&!sheet(f)&&Date.now()<deadline;j++)await pause(150)
      }
    }
  }
  if(missing().length)throw Error('Eksik önizleme sayfaları '+(files.length-missing().length)+'/'+files.length)
  const sheets=files.map(f=>makeSheet(f,sheet(f)))
  return {source,cues,sheets,transport:'headless'}
}
export async function browserTiles(source,input,timeout,signal){
  const [,url,hosts]=routes(input).find(row=>row[0]===source)
  return isolated((browser,local)=>watch(browser,source,url,hosts,timeout,local),timeout,signal)
}
