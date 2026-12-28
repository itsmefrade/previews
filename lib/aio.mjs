import {createHash} from 'node:crypto'
import {Fault,requireThat,cleanID,titleOf,packed,packedID,same} from './ids.mjs'
import {resolveID} from './tilesource.mjs'

const key=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const baseName=s=>String(s||'').split(/[\\/]/).at(-1).normalize('NFC')
const client='MediaBrowser Client="Previews", Device="Provider", DeviceId="previews-v62", Version="6.2"'
const valid=x=>typeof x==='string'&&/^[a-z0-9_-]{1,160}$/i.test(x)
export function chooseVersion(sources,hint={}){
 let rows=sources.filter(x=>typeof x.Path==='string'&&/^https?:\/\//i.test(x.Path))
 if(hint.sourceId)rows=rows.filter(x=>same(x.Id,hint.sourceId))
 if(hint.filename)rows=rows.filter(x=>baseName(x.aiostreams?.filename||x.Name)===baseName(hint.filename))
 if(hint.videoSize)rows=rows.filter(x=>Number(x.Size)===Number(hint.videoSize))
 requireThat(rows.length===1,409,rows.length?'ambiguous_version':'version_not_found')
 requireThat(hint.sourceId||hint.filename||hint.videoSize||sources.length===1,409,'missing_version_hint')
 const v=rows[0], filename=v.aiostreams?.filename||v.Name
 const ext=String(v.Container||filename?.split('.').pop()||new URL(v.Path).pathname.split('.').pop()).toLowerCase()
 requireThat(['mkv','webm','mp4','mov','m4v'].includes(ext),422,'unsupported_media')
 const size=Number(v.Size)||undefined
 return {url:v.Path,format:['mkv','webm'].includes(ext)?'matroska':'mov',size,
   id:key([v.Id,filename,size,v.RunTimeTicks,key(v.Path)]),duration:Number(v.RunTimeTicks)/1e7||undefined}
}
function fromItem(item){
 if(!item?.Id)return
 const packedTitle=packed(item.Id)
 if(packedTitle)return packedTitle
 const episode=item.Type==='Episode'
 const p=episode?item.SeriesProviderIds:item.ProviderIds
 const id=p?.Tmdb||p?.TMDB||p?.Imdb||p?.IMDb
 if(!id)return
 return episode?titleOf('tv',id,item.ParentIndexNumber,item.IndexNumber):titleOf('movie',id)
}
async function match(t,a,signal){
 if(!a||a.type!==t.type||a.season!==t.season||a.episode!==t.episode)return false
 if(a.tmdb&&t.tmdb)return t.tmdb===a.tmdb
 if(a.imdb&&t.imdb)return t.imdb===a.imdb
 return await resolveID(t,signal)===await resolveID(a,signal)
}
export function aio(config){
 const base=config.AIO_URL?new URL(config.AIO_URL):null
 if(base)requireThat(!base.username&&!base.password&&(base.protocol==='https:'||['127.0.0.1','localhost','[::1]'].includes(base.hostname)),400,'insecure_aio_url')
 const canLogin=Boolean(config.AIO_UUID&&config.AIO_PASSWORD)
 let token=config.AIO_TOKEN,login
 const manifest=config.AIO_MANIFEST_URL?new URL(config.AIO_MANIFEST_URL):null
 if(manifest)requireThat((manifest.protocol==='https:'||manifest.protocol==='http:'&&['127.0.0.1','localhost'].includes(manifest.hostname))&&!manifest.username&&!manifest.password&&manifest.pathname.endsWith('/manifest.json'),400,'invalid_install_url')
 const signed=Boolean(base&&(token||(config.AIO_UUID&&config.AIO_PASSWORD)))
 const enabled=!!manifest||signed
 async function streams(title,hint){
  requireThat(title?.imdb&&hint.filename,409,'filename_and_imdb_required')
  const url=new URL(manifest)
  const id=title.imdb+(title.type==='series'?':'+title.season+':'+title.episode:'')
  url.pathname=url.pathname.slice(0,-'manifest.json'.length)+'stream/'+title.type+'/'+id+'.json'
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(18000)})
  requireThat(res.ok,502,'stream_list_unavailable')
  const body=await res.json()
  const sources=(body.streams||[]).filter(s=>s.url&&s.behaviorHints?.filename).map(s=>({
    Path:s.url,aiostreams:{filename:s.behaviorHints.filename},Size:s.behaviorHints.videoSize
  }))
  return {title,version:chooseVersion(sources,hint)}
 }
 async function call(path,body,auth=true,again=true){
  if(auth&&!token){
   login??=call('/Users/AuthenticateByName',{Username:config.AIO_UUID,Pw:config.AIO_PASSWORD},false)
     .then(x=>{requireThat(x.AccessToken,502,'aio_login_failed');token=x.AccessToken}).finally(()=>{login=null})
   await login
  }
  const sentToken=token
  const headers={'Content-Type':'application/json',Authorization:client+(auth?', Token="'+String(token).replace(/["\\\s]/g,'')+'"':'')}
  const res=await fetch(base.origin+'/jellyfin'+path,{headers,redirect:'error',signal:AbortSignal.timeout(8000),...(body?{method:'POST',body:JSON.stringify(body)}:{})})
  if(res.status===401){
   await res.body?.cancel()
   if(auth&&again&&canLogin){
    if(token===sentToken)token=null
    return call(path,body,true,false)
   }
   throw new Fault(401,auth?'aio_token_expired':'aio_invalid_credentials')
  }
  requireThat(res.ok,502,'aio_http_'+res.status)
  const data=await res.text()
  requireThat(data.length<16000000,502,'aio_response_too_large')
  return JSON.parse(data)
 }
 async function locate(title,hint={}){
  requireThat(enabled,503,'aio_not_configured')
  if(manifest&&hint.filename&&title?.imdb&&!hint.sourceId&&!hint.deviceId){
   try{return await streams(title,hint)}catch(e){if(!signed)throw e}
  }
  requireThat(signed,409,'session_login_required')
  const signal=AbortSignal.timeout(12000)
  let list=[]
  try{list=await call('/Sessions')}catch(e){if(!title||(!hint.filename&&!hint.sourceId))throw e}
  const candidates=[]
  for(const s of list){
   if(hint.deviceId&&s.DeviceId!==hint.deviceId)continue
   // AIOStreams omits NowPlayingItem if the episode metadata lookup failed.
   // Only its packed first-source ID identifies a title without a metadata row.
   const fallback=s.PlayState?.MediaSourceId
   const item=s.NowPlayingItem?.Id?s.NowPlayingItem:
     fallback&&/^a1(?:1101|4102)[0-9a-f]{26}$/i.test(cleanID(fallback))?{Id:fallback}:null
   if(!item)continue
   let t=fromItem(item)
   if(!t&&valid(item.Id)){
    const x=await call('/Items/'+item.Id)
    t=fromItem(x)
    if(!t&&x.Type==='Episode'&&valid(x.SeriesId)){
     const parent=await call('/Items/'+x.SeriesId)
     t=fromItem({...x,SeriesProviderIds:parent.ProviderIds})
    }
   }
   if(!t||title&&!(await match(title,t,signal)))continue
   const src=s.PlayState?.MediaSourceId||s.MediaSourceId||item.MediaSourceId
   if(hint.sourceId&&src&&!same(src,hint.sourceId))continue
   candidates.push({title:t,itemId:item.Id,sourceId:src})
  }
  requireThat(candidates.length<=1,409,'multiple_sessions')
  const picked=candidates[0]
  if(!picked)requireThat(title&&!hint.deviceId&&(hint.filename||hint.sourceId),409,'no_matching_session')
  const itemId=picked?.itemId||packedID(title)
  requireThat(itemId&&valid(itemId),409,'imdb_required_for_file_lookup')
  const info=await call('/Items/'+itemId+'/PlaybackInfo',{SkipSubtitles:true})
  const version=chooseVersion(info.MediaSources||[],{...hint,sourceId:hint.sourceId||picked?.sourceId})
  return {title:title||picked.title,version}
 }
 return {enabled,locate,origin:base?.origin||manifest?.origin}
}
