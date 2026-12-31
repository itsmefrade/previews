import {providerFor} from './lib/hosted.mjs'
import {createServer} from 'node:http'
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {NoTiles,resolveID} from './lib/tilesource.mjs'
import {align,render,frame} from './lib/images.mjs'
import {upscaler} from './lib/upscale.mjs'
import {Fault,requireThat,titleOf,route} from './lib/ids.mjs'
import {aio} from './lib/aio.mjs'
const stamp=ms=>new Date(ms).toISOString().slice(11,23)
const equal=(x,y)=>Buffer.byteLength(x)===Buffer.byteLength(y)&&timingSafeEqual(Buffer.from(x),Buffer.from(y))
function publicVersion(path,r){
 const hash=createHash('sha256').update('previews-1').update(path).update(JSON.stringify(r.meta)).update(r.sprite)
 for(const b of [...r.tiles,...r.frames])hash.update(b)
 const id=hash.digest('hex').slice(0,32)
 return [id.slice(0,8),id.slice(8,12),id.slice(12,16),id.slice(16,20),id.slice(20)].join('-')
}
function outputs(r,reason){
 const {meta:m,id,path}=r,link=name=>path+'/'+name+'?v='+id
 return {...m,syncStatus:reason||(m.syncVerified?'verified':'basic'),offsetApplied:m.syncVerified,
  version:id,vtt:link('thumbnails.vtt'),sprite:link('sprite.jpg'),timeline:link('timeline.json'),
  thumbnail:link('frame/{positionMs}.jpg'),trickplay:link('trickplay.json'),tile:link('tiles/{index}.jpg')}
}
function cells(m){
 return Array.from({length:m.count},(_,i)=>({startMs:i*m.intervalMs,endMs:Math.min(m.durationMs,(i+1)*m.intervalMs),
 x:i%m.columns*m.width,y:Math.floor(i/m.columns)*m.height,width:m.width,height:m.height}))
}
function trickplay(r){
 const {width:Width,height:Height,count:ThumbnailCount,intervalMs:Interval}=r.meta
 return {source:r.meta.source,MediaSourceId:r.id,Trickplay:{[r.id]:{[Width]:{Width,Height,TileWidth:10,TileHeight:10,ThumbnailCount,Interval,
  Bandwidth:Math.ceil(Math.max(...r.tiles.map(b=>b.length))*8000/(100*Interval))}}},tile:outputs(r).tile}
}
function parseTitle(path){
 const match=/^\/(movie|tv)\/(tt\d{7,12}|\d+)(?:\/(\d+)\/(\d+))?(?:\/(.*))?$/.exec(path)
 requireThat(match,404,'route_not_found')
 const [,kind,id,s,e,part='']=match
 requireThat(/^(?:|timeline\.json|sprite\.jpg|thumbnails\.vtt|trickplay\.json|frame\/\d{1,12}\.jpg|tiles\/\d{1,5}\.jpg)$/.test(part),404,'route_not_found')
 return {title:titleOf(kind,id,s,e),part}
}
async function readJSON(req){
 let data=''
 for await(const chunk of req){data+=chunk;requireThat(data.length<=4096,413,'body_too_large')}
 try{return JSON.parse(data)}catch{throw new Fault(400,'invalid_json')}
}
export function service(config=process.env,provider=providerFor(config.PREVIEWS_URL),upscale=upscaler()){
 const shared=config.PREVIEWS_MODE==='public'
 // A public host shares its CPU between viewers.
 const upscaling=!shared&&config.PREVIEWS_UPSCALE!=='0'
 if(!['private','public'].includes(config.PREVIEWS_MODE||'private'))throw Error('Invalid PREVIEWS_MODE')
 if(shared&&config.PREVIEWS_URL)throw Error('Public origin must use direct sources')
 if(shared&&Object.keys(config).some(k=>(k.startsWith('AIO_')||k==='ADDON_KEY')&&config[k]))throw Error('Remove personal credentials from the public service')
 const sessions=aio(shared?{}:config),cache=new Map(),jobs=new Map(),versions=new Map()
 const bearer=config.PROVIDER_KEY||'',allowed=new Set((config.CORS_ORIGINS||'').split(',').filter(Boolean))
 const hookKey=config.ADDON_KEY||'', hints=new Map(),warming=new Set()
 if(hookKey&&!/^[a-zA-Z0-9_-]{32,128}$/.test(hookKey))throw Error('ADDON_KEY must be at least 32 URL-safe characters')

 const failures=new Map()
 const current=(k)=>{
  const r=cache.get(k)
  if(r&&r.expires>Date.now())return r
  if(r){cache.delete(k);versions.delete(r.id)}
 }
 async function get(title,version,mark=()=>{}){
  const path=route(title),k=path+'@'+(version?.id||'basic')
  const cached=current(k)
  if(cached){mark("HIT");cache.delete(k);cache.set(k,cached);return cached}
  if(jobs.has(k)){mark("COALESCED");return jobs.get(k)}
  mark("MISS")
  if(shared&&failures.get(k)>Date.now())throw new Fault(404,'no_previews')
  requireThat(jobs.size<3,429,'busy')
  const job=(async()=>{
   const signal=AbortSignal.timeout(180000)
   const timeline=provider(title,signal,{headless:!shared&&config.IRIS_TILES_HEADLESS!=='0'})
   const verification=version?align(timeline,version,sessions.origin,signal).catch(e=>{
    if(e instanceof Fault)throw e
    if(e.signal||e.name==='TimeoutError')throw new Fault(504,'sync_timeout')
    throw new Fault(502,'media_unavailable')
   }):undefined
   const [t,sync]=await Promise.all([timeline,verification])
   const result=await render(t,sync,signal)
   const r={...result,path,id:shared?publicVersion(path,result):randomUUID(),expires:Date.now()+(shared?86400000:3600000),documents:new Map(),size:result.frames.reduce((n,p)=>n+p.length,0)+result.sprite.length+result.tiles.reduce((n,p)=>n+p.length,0)}
   requireThat(r.size<=126*1024*1024,413,"preview_too_large")
   while(cache.size&&(cache.size>=24||[...cache.values()].reduce((n,x)=>n+x.size,r.size)>128*1024*1024)){
    const oldest=cache.keys().next().value;versions.delete(cache.get(oldest).id);cache.delete(oldest)
   }
   cache.set(k,r);versions.set(r.id,k)
   return r
  })()
  jobs.set(k,job)
  try{return await job}catch(e){
   if(shared&&e instanceof NoTiles){
    if(failures.size>=512)failures.delete(failures.keys().next().value)
    failures.set(k,Date.now()+30000)
   }
   throw e
  }finally{jobs.delete(k)}
 }
 function remember(k,r){
  const old=hints.get(k)
  const now=Date.now()
  if(hints.size>=128)hints.delete(hints.keys().next().value)
  hints.set(k,{until:now+300000,id:old&&old.until>now&&old.id!==r.id?null:r.id})
 }
 async function warm(t,h){
  const k=route(t)
  if(warming.size>=2||warming.has(k))return
  warming.add(k)
  try{
   const match=await sessions.locate(t,h)
   const result=await get(t,match.version)
   remember(k,result)
   const tmdb=await resolveID(t,AbortSignal.timeout(5000))
   remember(route({...t,tmdb}),result)
  }finally{warming.delete(k)}
 }
 const srv=createServer(async(req,res)=>{
  const start=performance.now(),mark=value=>res.setHeader('X-Previews-Cache',value)
  function send(code,body,mime='application/json; charset=utf-8'){
   const bytes=Buffer.isBuffer(body)?body:Buffer.from(typeof body==='string'?body:JSON.stringify(body))
   res.setHeader('Server-Timing','origin;dur='+(performance.now()-start).toFixed(2))
   if(shared&&code===200)res.setHeader('X-Previews-Mode','public')
   res.writeHead(code,{'Content-Type':mime,'Content-Length':bytes.length})
   res.end(req.method==='HEAD'?undefined:bytes)
  }
  try{
   res.setHeader('Cache-Control','private, no-store')
   res.setHeader('X-Content-Type-Options','nosniff')
   if(!bearer)requireThat(/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host||''),403,'invalid_host')
   const u=new URL(req.url,'http://localhost'),path=u.pathname,q=u.searchParams
   if(shared){
    requireThat(/^\/(movie|tv)\//.test(path)||path==='/health',404,'route_not_found')
    requireThat([...q.keys()].every(k=>k==='v'||k==='sync'&&q.get(k)==='off')&&q.getAll('v').length<=1,400,'invalid_query')
   }
   const addon=/^\/addon\/([a-zA-Z0-9_-]+)\/(.+)$/.exec(path)
   if(addon&&hookKey&&equal(addon[1],hookKey)){
    res.setHeader('Access-Control-Allow-Origin','*')
    if(req.method==='OPTIONS'){res.writeHead(204);return res.end()}
    requireThat(req.method==='GET',405,'method_not_allowed')
    if(addon[2]==='manifest.json')return send(200,{id:'local.previews.warm',version:'0.1.0',name:'Previews · Preview warm-up',description:'Matches the playing file and prepares previews. No subtitles or player UI.',resources:['subtitles'],types:['movie','series'],idPrefixes:['tt'],catalogs:[]})
    const m=/^subtitles\/(movie|series)\/([^/]+)(?:\/(.*))?\.json$/.exec(addon[2])
    requireThat(m,404,'route_not_found')
    const [id,s,e]=decodeURIComponent(m[2]).split(':')
    const title=titleOf(m[1],id,s,e)
    const extra=new URLSearchParams(m[3]||q)
    const filename=extra.get('filename'),videoSize=extra.get('videoSize')
    if(sessions.enabled&&title.imdb&&filename&&filename.length<=512&&(!videoSize||/^\d{1,16}$/.test(videoSize))){
      warm(title,{filename,videoSize}).catch(()=>{})
    }
    return send(200,{subtitles:[],cacheMaxAge:0})
   }
   const origin=req.headers.origin
   if(origin){
    requireThat(allowed.has(origin)||origin==='http://'+req.headers.host||origin==='https://'+req.headers.host,403,'origin_not_allowed')
    res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin')
    res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type')
    res.setHeader('Access-Control-Allow-Methods','GET, HEAD, POST, OPTIONS')
   }
   if(req.method==='OPTIONS'){res.writeHead(204);return res.end()}
   if(bearer)requireThat(equal(req.headers.authorization||'','Bearer '+bearer),401,'unauthorized')
   requireThat(['GET','HEAD'].includes(req.method)||req.method==='POST'&&path==='/sync',405,'method_not_allowed')
   if(path==='/health')return send(200,{ok:true,aiostreams:sessions.enabled,cache:cache.size,pending:jobs.size,warming:warming.size,addon:!!hookKey})
   if(path==='/')return send(200,{name:'Previews',examples:['/movie/969681','/tv/259909/2/9','/now','/health'],sync:'POST /sync'})
   let title,part='',hint={},r,reason
   const mode=shared?"off":path==='/sync'||path==='/now'?'required':(q.get('sync')||'auto')
   requireThat(['required','auto','off'].includes(mode),400,'invalid_sync_mode')
   if(path==='/sync'){
    requireThat(req.method==='POST',405,'post_required')
    const b=await readJSON(req)
    requireThat(b&&typeof b==='object',400,'invalid_body')
    if(b.id)title=titleOf(b.type,b.id,b.season,b.episode)
    for(const name of ['filename','videoSize','deviceId','sourceId'])if(b[name]!=null){
     requireThat(['string','number'].includes(typeof b[name])&&String(b[name]).length<=512,400,'invalid_hint')
     hint[name]=b[name]
    }
    requireThat(!b.url&&!b.path&&!b.file,400,'urls_not_accepted')
   }else if(path!=='/now')({title,part}=parseTitle(path))
   if(q.has('v')){
    r=current(versions.get(q.get('v')))
    if(r){
     mark('HIT')
     const k=versions.get(r.id)
     cache.delete(k);cache.set(k,r)
    }
    requireThat(r&&title&&r.path===route(title),410,'version_expired')
    requireThat(mode!=='required'||r.meta.syncVerified,409,'unverified_version')
   }else{
    if(mode!=='off'&&(sessions.enabled||mode==='required')){
     try{
      const found=await sessions.locate(title,{deviceId:q.get('deviceId')||config.AIO_DEVICE_ID,...hint})
      title=found.title;r=await get(title,found.version,mark)
     }catch(err){
      const failure=err instanceof Fault?err:new Fault(502,'aio_unavailable')
      const last=title&&hints.get(route(title))
      if(req.method==='GET'&&!hint.deviceId&&!q.get('deviceId')&&!config.AIO_DEVICE_ID&&
         ['no_matching_session','session_login_required'].includes(failure.message)&&last?.until>Date.now()&&last.id)
         r=current(versions.get(last.id))
      if(!r&&mode==='required')throw failure
      if(!r&&['no_visual_match','duration_mismatch','media_changed'].includes(failure.message))throw failure
      if(!r)reason=failure.message
     }
    }
    if(!r)r=await get(title,null,mark)
   }
   const m=r.meta,info=outputs(r,reason)
   res.setHeader('X-Preview-Source',m.source);res.setHeader('X-Sync-Status',info.syncStatus)
   function document(make,mime){
    if(reason)return send(200,make(),mime)
    if(!r.documents.has(part)){
     const value=make()
     r.documents.set(part,Buffer.from(typeof value==='string'?value:JSON.stringify(value)))
    }
    return send(200,r.documents.get(part),mime)
   }
   if(!part)return document(()=>info)
   if(part==='timeline.json')return document(()=>({...info,cues:cells(m)}))
   if(part==='trickplay.json')return document(()=>trickplay(r))
   if(part==='sprite.jpg')return send(200,r.sprite,'image/jpeg')
   if(part==='thumbnails.vtt')return document(()=>'WEBVTT\n\nNOTE source: '+m.source+'\n\n'+cells(m).map(c=>stamp(c.startMs)+' --> '+stamp(c.endMs)+'\n'+info.sprite+'#xywh='+[c.x,c.y,c.width,c.height].join(',')+'\n').join('\n'),'text/vtt; charset=utf-8')
   const n=Number(part.split('/')[1].split('.')[0])
   if(part.startsWith('tiles/')){
    requireThat(r.tiles[n],404,'tile_not_found')
    return send(200,r.tiles[n],'image/jpeg')
   }
   requireThat(n<m.durationMs,416,'position_outside_timeline')
   const index=Math.floor(n/m.intervalMs),original=frame(r,index)
   const large=upscaling?await upscale(r.id+'/'+index,original,m):undefined
   res.setHeader('X-Preview-Upscaled',large?'1':'0')
   return send(200,large||original,'image/jpeg')
  }catch(e){
   const x=e instanceof Fault?e:e instanceof NoTiles?new Fault(404,'no_previews'):new Fault(502,'preview_unavailable')
   if(!res.headersSent)send(x.status,{error:x.message,syncVerified:false})
  }
 })
 return srv
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||48361)
 if(host!=='127.0.0.1'&&(process.env.PROVIDER_KEY||'').length<32)throw Error('Set a strong PROVIDER_KEY before remote access')
 service().listen(port,host,()=>console.log('Previews http://'+host+':'+port))
}
