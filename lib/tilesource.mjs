import {Agent, get as httpsGet} from 'node:https'
import {Readable} from 'node:stream'
// Follow strict-origin-when-cross-origin on the HTTPS transport too.
// Never put credentials, fragments or cross-origin path/query data on the wire.
export function mediaHeaders(target,options){
 const headers=new Headers(options.headers)
 headers.delete('referer')
 if(options.referrerPolicy==='strict-origin-when-cross-origin'&&options.referrer){
  const from=new URL(options.referrer)
  if(from.protocol==='https:'&&target.protocol==='https:'){
   from.hash='';from.username='';from.password=''
   headers.set('referer',from.origin===target.origin?from.href:from.origin+'/')
  }
 }
 return Object.fromEntries(headers)
}
let proxyAgent
export async function mediaRequest(url,options){
 const proxy=process.env.PREVIEWS_IMAGE_PROXY
 if(!proxy)return fetch(url,options)
 const [major,minor]=process.versions.node.split('.').map(Number)
 if(!(major>=25||major===24&&minor>=5||major===22&&minor>=21))throw Error('Media proxy requires Node 22.21+ or 24.5+')
 const target=new URL(url)
 if(target.protocol!=='https:'||target.username||target.password||target.port)throw Error('Expected HTTPS media')
 proxyAgent??=new Agent({keepAlive:false,maxSockets:6,maxTotalSockets:12,timeout:16000,proxyEnv:{HTTPS_PROXY:proxy}})
 // Retry once only for transient transport failures before any HTTP response.
 for(let attempt=0; ;attempt++){
  try{
   return await new Promise((resolve,reject)=>{
    const headers={...mediaHeaders(target,options),connection:'close','accept-encoding':'identity'}
    const req=httpsGet(target,{agent:proxyAgent,signal:options.signal,headers},r=>{
     if(r.statusCode!==200)r.destroy()
     resolve(new Response(r.statusCode===200?Readable.toWeb(r):null,{status:r.statusCode,headers:r.headers}))
    })
    req.setTimeout(12000,()=>req.destroy(Object.assign(Error(),{code:'ETIMEDOUT'})))
    req.on('error',reject)
   })
  }catch(err){
   options.signal?.throwIfAborted()
   const transient=['ECONNRESET','ETIMEDOUT','EPIPE','EAI_AGAIN','ECONNREFUSED'].includes(err.code)
   if(!transient||attempt)throw Error('Media proxy unavailable'+(transient?' ('+err.code+')':''))
   await new Promise(r=>setTimeout(r,250))
   options.signal?.throwIfAborted()
  }
 }
}
import {createHash} from 'node:crypto'
import {labels, discoveryURL, httpCandidates,hosts as endpoints,origin as hostOrigin,configured} from './providers.mjs'
// v6 Trickplay. Public title identifiers only. No user login or playback URLs.
import {spawn} from 'node:child_process'
// Keep the existing Mars/IMDb contract when TMDB resolution is unavailable.


const TIMEOUT_MS = 16_000;
const SHEETS_AT_ONCE = 6;
const MOST_SHEETS = 400;

/** There is no such set for this title: lasting, unlike a request that failed. */
export class NoTiles extends Error {}
/** None so far: a new episode is listed at the source before its pictures are made. */
export class NoTilesYet extends NoTiles {}

async function legacyGet(url, accept, limit, signal) {
    let answer;
    for (let attempt = 0; ; attempt++) {
        answer = await mediaRequest(url, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
        if (answer.status < 500 || attempt === 2) break;
        await answer.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1)));
        signal.throwIfAborted();
    }
    const kind = (answer.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (answer.status !== 200 || !accept.test(kind)) {
        await answer.body?.cancel();
        if (answer.status === 404) throw new NoTilesYet('no previews at the source');
        throw new Error(`preview source answered ${answer.status} ${kind}`);
    }
    const parts = [];
    let size = 0;
    for await (const part of answer.body) {
        size += part.length;
        if (size > limit) throw new Error('preview source sent too much');
        parts.push(part);
    }
    return Buffer.concat(parts);
}

function address(value, base, name) {
    if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value, base)) throw new Error('preview address not understood');
    const url = new URL(value, base);
    if (url.origin !== hostOrigin('MarsImages') || url.username || url.password || url.search || url.hash || !name.test(url.pathname)) throw new Error('preview address not expected');
    return url;
}

const seconds = text => {
    const parts = /^(?:(\d{1,4}):)?([0-5]\d):([0-5]\d(?:\.\d{1,3})?)$/.exec(text);
    if (!parts) throw new Error('preview time not understood');
    return Number(parts[1] || 0) * 3600 + Number(parts[2]) * 60 + Number(parts[3]);
};

/** The VTT as an even grid: { step, width, height, columns, rows, count, sheets: [URL] }. Throws when it is not one. */
export function readTimeline(text, base) {
    const cues = [...text.replace(/^\uFEFF/, '').replaceAll('\r', '')
        .matchAll(/^(\S+) +--> +(\S+).*\n(.+?)#xywh=(?:pixel:)?(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5})$/gm)]
        .map(([, from, , file, ...cell]) => ({ at: seconds(from), file, cell: cell.map(Number) }));
    if (cues.length < 20 || cues.length > 20_000) throw new Error(`${cues.length} previews listed`);
    const step = cues[1].at - cues[0].at, [, , width, height] = cues[0].cell;
    const sheets = [...new Set(cues.map(cue => cue.file))];
    const first = cues.filter(cue => cue.file === cues[0].file);
    const columns = new Set(first.map(cue => cue.cell[0])).size, rows = new Set(first.map(cue => cue.cell[1])).size, each = columns * rows;
    const even = cues.every(({ at, file, cell: [x, y, w, h] }, n) => {
        const place = n % each;
        return Math.abs(at - cues[0].at - n * step) < 0.5 && file === sheets[Math.floor(n / each)] && w === width && h === height
            && x === place % columns * width && y === Math.floor(place / columns) * height;
    });
    if (!even || !(step >= 1 && step <= 60) || cues[0].at > 0.5 || width < 80 || width > 640 || height < 30 || height > 480 || sheets.length > MOST_SHEETS) {
        throw new Error('previews are not laid out as expected');
    }
    return { step, width, height, columns, rows, count: cues.length, sheets: sheets.map(file => address(file, base, /\/img\d{1,5}\.jpe?g$/i)) };
}

export function jpegSize(data) {
    if (data.length > 12 && data.readUInt16BE(0) === 0xffd8) {
        for (let at = 2; at + 9 < data.length && data[at] === 0xff;) {
            const tag = data[at + 1];
            if (tag >= 0xc0 && tag <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(tag)) return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
            at += 2 + data.readUInt16BE(at + 2);
        }
    }
    throw new Error('a preview sheet is not a JPEG');
}

/** `title`: { type, imdb, season?, episode? } (twin.mjs `titleOfKey`). The timeline with each sheet's bytes. */
async function legacyTiles(title, signal) {
    const ask = new URL('/api.php',hostOrigin('Mars'));
    ask.searchParams.set('type', title.type === 'movie' ? 'movie' : 'tv');
    ask.searchParams.set('imdb', title.imdb);
    if (title.type !== 'movie') { ask.searchParams.set('season', title.season); ask.searchParams.set('episode', title.episode); }
    const body = JSON.parse((await legacyGet(ask, /^application\/json$/, 600_000, signal)).toString('utf8'));
    const said = body?.data;
    if (Number(body?.status_code) !== 200 || !said || !body.thumbnails_url) throw new NoTilesYet('no previews at the source');
    if (said.imdb_id && said.imdb_id !== title.imdb) throw new NoTiles('previews of another title');
    if (title.type !== 'movie' && (Number(said.season) !== title.season || Number(said.episode) !== title.episode)) throw new NoTiles('previews of another episode');
    const list = address(body.thumbnails_url, undefined, /\/thumbnails?\.vtt$/i);
    const timeline = readTimeline((await legacyGet(list, /^text\/(vtt|plain)$/, 2_000_000, signal)).toString('utf8'), list);
    const sheets = new Array(timeline.sheets.length);
    let next = 0;
    await Promise.all(Array.from({ length: SHEETS_AT_ONCE }, async () => {
        while (next < sheets.length) {
            const n = next++;
            sheets[n] = await legacyGet(timeline.sheets[n], /^image\/jpeg$/, 4_500_000, signal);
            const { width, height } = jpegSize(sheets[n]);
            if (width !== timeline.columns * timeline.width || height !== timeline.rows * timeline.height) throw new Error('a preview sheet has another size');
        }
    }));
    return { ...timeline, sheets };
}

function integer(x,label,minimum=1) {
  if(!['number','string'].includes(typeof x)||!/^(0|[1-9][0-9]{0,9})$/.test(String(x))||Number(x)<minimum)
    throw new TypeError(label+' için geçerli bir tam sayı belirtin.')
  return Number(x)
}
function argsFor(tmdbId,options){
  if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('Geçersiz seçenekler.')
  const {season,episode,at=0,timeoutMs=16000}=options
  const id=integer(tmdbId,'TMDB')
  if((season==null)!==(episode==null))throw new TypeError('Sezon ve bölümü birlikte belirtin.')
  const input=season==null?{type:'movie',tmdb:id}:{type:'tv',tmdb:id,season:integer(season,'Sezon',0),episode:integer(episode,'Bölüm')}
  if(!['number','string'].includes(typeof at)||!/^\d{1,9}(?:\.\d+)?$/.test(String(at))||!Number.isFinite(Number(at)))throw new TypeError('Zamanı saniye cinsinden belirtin.')
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000)throw new RangeError('Zaman aşımı 1 ile 120000 ms arasında olmalı.')
  const timeout=AbortSignal.timeout(timeoutMs)
  const signal=options.signal?AbortSignal.any([options.signal,timeout]):timeout
  return {input,at:Number(at),signal}
}
async function get(url,stage,accept,limit,signal,referrer){
  signal.throwIfAborted()
  const r=await mediaRequest(url,{signal,redirect:'manual',credentials:'omit',referrer,referrerPolicy:referrer?'strict-origin-when-cross-origin':'no-referrer'})
  const mime=(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()
  if(r.status!==200||!r.body||!accept.test(mime)||r.headers.get('cf-mitigated')==='challenge'){
    await r.body?.cancel().catch(()=>{})
    if(r.status===404)throw new NoTilesYet('no previews yet')
    throw new Error(stage+' için beklenmeyen yanıt, HTTP '+r.status+' ('+(mime||'tür yok')+').')
  }
  let size=0
  const chunks=[],reader=r.body.getReader()
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      size+=value.length
      if(size>limit)throw new Error(stage+' boyut sınırını aştı.')
      chunks.push(value)
    }
  }finally{await reader.cancel().catch(()=>{})}
  return Buffer.concat(chunks)
}
import {asset,indexCues,routes} from './timeline.mjs'
export {indexCues}
function strictJpegSize(b){
  if(b.length<12||b.readUInt16BE(0)!==0xffd8||b.readUInt16BE(b.length-2)!==0xffd9)throw new Error('Eksik JPEG.')
  let i=2
  while(i+8<=b.length){
    if(b[i++]!==0xff)break
    while(b[i]===0xff)i++
    if(i+3>b.length)break
    const tag=b[i++]
    if(tag===0xda||tag===0xd9)break
    if(tag===0x01||tag>=0xd0&&tag<=0xd7)continue
    const len=b.readUInt16BE(i)
    if(len<2||i+len>b.length)break
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(tag)&&len>=8){
      const height=b.readUInt16BE(i+3),width=b.readUInt16BE(i+5)
      if(!width||!height||height*width>40000000)break
      return {width,height}
    }
    i+=len
  }
  throw new Error('JPEG boyutu okunamadı.')
}
async function locate(tmdbId,options){
  const {input,at,signal}=argsFor(tmdbId,options)
  const body=await metadata(input,signal)
  return await lookup(body,input,at,signal)
}
export async function metadata(input,signal){
  const endpoint=new URL(httpCandidates(input).find(s=>s.source==='Mars').metadataUrl)
  const data=await get(endpoint,'JSON',/^application\/(?:[a-z0-9.+-]+\+)?json$/,600000,signal)
  let body
  try{body=JSON.parse(data.toString('utf8'))}catch{throw new Error('Önizleme JSON yanıtı geçersiz.')}
  if(Number(body?.status_code)!==200||!body?.data)throw new NoTilesYet('no previews yet')
  if(body.data.tmdb_id!=null&&String(body.data.tmdb_id)!==String(input.tmdb))throw new Error('TMDB kimliği farklı.')
  if(input.type==='tv'&&(Number(body.data.season)!==input.season||Number(body.data.episode)!==input.episode||body.data.season==null||body.data.episode==null))throw new Error('İstenen bölüm ile yanıt farklı.')
  if(body.thumbnails_url&&!configured)trustHost('MarsImages',body.thumbnails_url)
  return body
}
async function lookup(body,input,at,signal){
  const vtt=asset(body.thumbnails_url,undefined,'vtt')
  const text=await get(vtt,'VTT',/^text\/(?:vtt|plain)$/,2000000,signal)
  const {cues,files}=indexCues(text.toString('utf8'),vtt)
  const cue=cues.find(c=>at>=c.start&&at<c.end)
  if(!cue)throw new RangeError('Bu saniyeyi kapsayan bir önizleme yok. VTT sonu '+cues.at(-1).end+' sn.')
  const file=files[cue.sheet-1]
  const attr=body.data.stream_urls_api_host
  let declaredStreamHost=null
  if(typeof attr==='string'&&/^(?:https:\/\/)?[a-z0-9.-]+\.[a-z]{2,20}\/?$/i.test(attr)){
    const raw=attr.replace(/^https:\/\//i,'').replace(/\/$/,'')
    if(raw.length<=160&&raw.split('.').every(p=>p.length>0&&p.length<64))declaredStreamHost=raw.toLowerCase()
  }
  const info={input,declaredStreamHost,checkedAt:new Date().toISOString(),previewHost:vtt.hostname,
    title:typeof body.data.title==='string'?body.data.title.replace(/[\u0000-\u001f]/g,' ').slice(0,140):null,
    imageName:file.url.pathname.split('/').at(-1),sheetCount:files.length,cueCount:cues.length,endSeconds:cues.at(-1).end,
    at,cell:cue,cellsOnSheet:file.cells.length}
  return {file,info,cues,signal,files}
}
export function imageInfo(b){
  if(b.length>=30&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'){
    if(b.readUInt32LE(4)+8!==b.length)throw Error('Eksik WebP')
    let width,height
    switch(b.toString('ascii',12,16)){
      case 'VP8 ':
        width=b.readUInt16LE(26)&16383;height=b.readUInt16LE(28)&16383;break
      case 'VP8X':
        width=1+b.readUIntLE(24,3);height=1+b.readUIntLE(27,3);break
      case 'VP8L':{
        const v=b.readUInt32LE(21);width=(v&16383)+1;height=((v>>>14)&16383)+1;break
      }
    }
    if(!width||!height||width*height>40000000)throw Error('WebP boyutu geçersiz')
    return {width,height,ext:'webp'}
  }
  return {...strictJpegSize(b),ext:'jpg'}
}
export function makeSheet(file,bytes){
  const size=imageInfo(bytes)
  if(file.cells.some(c=>c.x+c.width>size.width||c.y+c.height>size.height))throw Error('Geçersiz kare sınırları')
  return {...size,bytes,number:file.number,host:file.url.hostname}
}
export async function httpPreview(input,timeoutMs,external){
  const {files,cues,signal}=await locate(input.tmdb,{...input,timeoutMs,signal:external})
  if(files.length>64)throw Error('Çok fazla önizleme sayfası')
  const sheets=[]
  let size=0
  async function load(file){
    const data=await get(file.url,'JPEG',/^image\/jpeg$/,8000000,signal)
    size+=data.length
    if(size>48000000)throw Error('Önizleme boyut sınırı')
    sheets[file.number-1]=makeSheet(file,data)
  }
  await Promise.all(files.map(load))
  return {cues,sheets,transport:'HTTP',hovers:0}
}

const catalogueBase=hostOrigin('Jupiter')+'/en'
export async function catalogue(path,signal){
  const html=(await get(catalogueBase+path,'Katalog',/^text\/html$/,4000000,signal)).toString()
  const raw=html.match(/data-page="([^"]+)"/)?.[1]
  if(!raw)throw Error('Katalog okunamadı')
  const entities={quot:'"',amp:'&',lt:'<',gt:'>','#039':"'"}
  return JSON.parse(raw.replace(/&(quot|amp|lt|gt|#039);/g,(_,key)=>entities[key])).props
}
export async function cataloguePage(input,title,signal){
  let name=title
  if(!name){
    try{
      const url=httpCandidates(input).find(s=>s.source==='Jupiter').detailsUrl
      const details=JSON.parse((await get(url,'Başlık',/^application\/json$/,2500000,signal)).toString())
      if(Number(details.id)===input.tmdb)name=input.type==='tv'?details.name:details.title
    }catch{signal.throwIfAborted()}
    if(!name)name=(await metadata(input,signal)).data.title?.replace(/\s+\d{4}$/,'')
  }
  if(!name)throw Error('Başlık bulunamadı')
  const {titles}=await catalogue('/search?q='+encodeURIComponent(name),signal)
  for(const t of titles.filter(x=>x.type===input.type).slice(0,3)){
    if(!Number.isSafeInteger(t.id)||!/^[-a-z0-9]+$/.test(t.slug))continue
    const tv=input.type==='tv'
    const data=await catalogue('/titles/'+t.id+'-'+t.slug+(tv?'/season-'+input.season:''),signal)
    if(Number(data.title?.tmdb_id)!==input.tmdb||data.title?.id!==t.id)continue
    if(!tv)return catalogueBase+'/watch/'+t.id
    const s=data.loadedSeason
    if(s?.number!==input.season||s.title_id!==t.id)continue
    const ep=s.episodes?.find(ep=>ep.number===input.episode)
    if(Number.isSafeInteger(ep?.id))return catalogueBase+'/watch/'+t.id+'?e='+ep.id
  }
  throw Error('Katalogda kimlik doğrulanamadı')
}
export const directSources=['Mercury','Jupiter','Venus','Earth','Mars']
const htmlMime=/^text\/html$/
const vttMime=/^(?:text\/(?:plain|vtt)|application\/octet-stream)$/
const bad=()=>new Error('Beklenmeyen önizleme adresi')
const https=u=>u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash

export const storyboardURL=input=>discoveryURL('Mercury',input)
export const gridURL=input=>discoveryURL('Venus',input)

async function edgeVTT(source,input,signal){
  const origin=process.env.PREVIEWS_FINDER
  if(process.env.PREVIEWS_IMAGE_PROXY||!origin||!['Venus','Mercury'].includes(source))return
  const label=labels[source]
  const key=input.type==='tv'?'tv/'+input.tmdb+'/'+input.season+'/'+input.episode:'movie/'+input.tmdb
  const endpoint=new URL('/v1/'+label+'/'+key,origin)
  if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password)throw bad()
  let response
  try{
    response=await fetch(endpoint,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(1200)])})
    if(response.status===404)throw new NoTilesYet('no previews yet')
    if(response.status===429)throw Error('finder rate limit')
    if(!response.ok)return
    const body=await response.json()
    if(body.source===label&&typeof body.vtt==='string'&&body.vtt.length<=2000000)return body.vtt
  }catch(e){
    signal.throwIfAborted()
    if(e instanceof NoTilesYet||response?.status===429)throw e
  }
}

export function playerURL(doc){
  const src=doc.match(/<iframe\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]
  if(!src)throw Error('Önizleme oynatıcısı bulunamadı')
  const url=new URL(src.replaceAll('&amp;','&'))
  if(!https(url)||url.hostname!==endpoints.JupiterEmbed||!/^\/embed\/\d+$/.test(url.pathname))throw bad()
  return url
}

export function thumbnailURL(doc){
  const path=doc.match(/\bwindow\.thumbnailsUrl\s*=\s*["']([^"'\r\n]+)["']/)?.[1]
  if(!path)throw Error('Oynatıcıda önizleme bilgisi yok')
  const url=new URL(path.replaceAll('\\/','/'))
  if(!https(url)||url.search||!/^sc-[a-z0-9-]{2,30}$/.test(url.hostname.split('.')[0])||url.hostname.split('.').slice(1).join('.')!==endpoints.JupiterMedia||
    !url.pathname.endsWith('/thumbnails/thumbnails.vtt'))throw bad()
  return url
}

async function findCatalogue(input,title,signal){
  const page=new URL(await cataloguePage(input,title,signal))
  const p=await catalogue(page.pathname.slice(3)+page.search,signal)
  const tv=input.type==='tv'
  if(p.title?.type!==input.type||Number(p.title?.tmdb_id)!==input.tmdb||
     page.pathname!=='/en/watch/'+p.title.id||
     (tv&&(p.episode?.number!==input.episode||p.episode?.season?.number!==input.season||
        String(p.episode.id)!==page.searchParams.get('e'))))throw Error('Katalog ve bölüm eşleşmedi')
  const iframe=new URL(p.embedUrl)
  if(!https(iframe)||iframe.origin!==page.origin||iframe.pathname!=='/en/iframe/'+p.title.id||
    (tv?(iframe.searchParams.getAll('episode_id').length!==1||
      iframe.searchParams.get('episode_id')!==String(p.episode.id)||
      [...iframe.searchParams.keys()].some(k=>!['episode_id','next_episode'].includes(k))):iframe.search!==''))throw bad()
  const shell=await get(iframe,'İç sayfa',htmlMime,1000000,signal,page.href)
  const player=playerURL(shell.toString())
  // Follow the actual embedding page, including its standard cross-origin referrer policy.
  const doc=await get(player,'Oynatıcı sayfası',htmlMime,1800000,signal,iframe.href)
  return thumbnailURL(doc.toString())
}

export async function fetchTimeline(source,input,{title,signal}){
  if(!['Jupiter','Mercury','Venus','Earth'].includes(source))throw Error('Doğrudan kaynak bilinmiyor')
  const useEmbed=source==='Earth',venus=source==='Venus'||useEmbed
  let referrer,path
  if(useEmbed&&!endpoints.EarthPage.endsWith('.invalid')){
    path=input.type==='tv'?'tv/'+input.tmdb+'/'+input.season+'/'+input.episode:'movie/'+input.tmdb
    referrer=hostOrigin('EarthPage')+'/embed/'+path
    const page=await get(new URL(referrer),'Earth sayfası',htmlMime,1000000,signal)
    if(!/src=["']\/assets\/index-[\w-]+\.js["']/.test(page.toString()))throw bad()
  }
  const url=useEmbed?discoveryURL('Earth',input):venus?gridURL(input):source==='Mercury'?storyboardURL(input):await findCatalogue(input,title,signal)
  const body=await edgeVTT(source,input,signal)??await get(url,'Önizleme VTT',vttMime,2000000,signal,referrer)
  const {files,cues}=indexCues(body.toString('utf8'),url,venus?[endpoints.Earth]:[url.hostname])
  const dir=new URL('.',venus?files[0].url:url).href
  const fileName=venus?/^[a-z0-9_-]{1,100}\.jpe?g$/i:/^sprite-\d+\.(jpg|webp)$/i
  for(const f of files){
    if(new URL('.',f.url).href!==dir||!fileName.test(f.url.pathname.split('/').pop()))throw bad()
  }
  if(files.length>64)throw Error('Çok fazla önizleme sayfası')
  return {files,cues,referrer}
}

export async function directPreview(source,tmdb,options={}){
  const {input,signal}=argsFor(tmdb,{...options,timeoutMs:options.timeoutMs??28000})
  if(source==='Mars')return {...await httpPreview(input,options.timeoutMs??28000,signal),source}
  const stop=new AbortController()
  const combined=AbortSignal.any([signal,stop.signal])
  try{
    const {files,cues,referrer}=await fetchTimeline(source,input,{title:options.title,signal:combined})
    const sheets=new Array(files.length)
    let next=0,total=0
    const worker=async()=>{
      while(next<files.length){
        const i=next++,file=files[i]
        const bytes=await get(file.url,'Önizleme resmi',/^image\/(?:jpeg|webp)$/,8000000,combined,referrer)
        total+=bytes.length
        if(total>48000000)throw Error('Önizleme boyut sınırı')
        sheets[i]=makeSheet(file,bytes)
      }
    }
    await Promise.all(files.map(worker))
    return {source,cues,sheets,transport:'HTTP',hovers:0,direct:{vtt:'ok',firstSheet:'ok',verifiedSheets:sheets.length}}
  }catch(e){
    if(e.name==='TimeoutError')throw Error('HTTP zaman aşımı')
    if(e instanceof TypeError||e instanceof SyntaxError||/https?:\/\//i.test(e.message))
      throw Error('Önizleme verisi okunamadı')
    throw e
  }finally{stop.abort()}
}

function ff(args,bytes,max,signal){
  return new Promise((ok,fail)=>{
    const proc=spawn(process.env.PREVIEWS_FFMPEG||'ffmpeg',['-v','error','-xerror','-nostdin','-threads','1','-filter_threads','1',...args,'pipe:1'],{signal,stdio:['pipe','pipe','ignore']})
    const chunks=[]
    let n=0
    proc.once('error',fail)
    proc.stdin.on('error',()=>{})
    proc.stdout.on('data',b=>{
      n+=b.length
      if(n>max)proc.kill('SIGKILL')
      else chunks.push(b)
    })
    proc.once('close',code=>code===0&&n&&n<=max?ok(Buffer.concat(chunks)):fail(Error('FFmpeg görseli işleyemedi')))
    proc.stdin.end(bytes)
  })
}

// Keep HTTP and browser requests independent from the Jellyfin session.
const browsers=['Saturn','Uranus','Neptune','Pluto']
const mappings=new Map()
export async function resolveID(title,signal){
  if(title.tmdb!=null)return integer(title.tmdb,'TMDB')
  if(!/^tt[0-9]{7,12}$/.test(title.imdb))throw new NoTiles('invalid IMDb identifier')
  const kind=title.type==='movie'?'movie':'series'
  const key=kind+'/'+title.imdb
  const cached=mappings.get(key)
  if(cached?.until>Date.now())return cached.id
  const url=new URL('https://v3-cinemeta.strem.io/meta/'+key+'.json')
  const bytes=await get(url,'ID',/^application\/json$/,6000000,AbortSignal.any([signal,AbortSignal.timeout(4500)]))
  const {meta}=JSON.parse(bytes)
  if(meta?.id!==title.imdb||meta.type!==kind||(meta.imdb_id&&meta.imdb_id!==title.imdb))throw Error('unverified identifier')
  const id=integer(meta.moviedb_id,'TMDB')
  if(mappings.size>=1000)mappings.delete(mappings.keys().next().value)
  mappings.set(key,{id,until:Date.now()+86400000})
  return id
}

export async function asTiles(data,signal){
  const {cues,sheets:pages,source}=data
  if(cues.length<20||cues.length>20000||!pages.length||pages.length>64)throw Error('invalid preview count')
  const {width,height}=cues[0],step=cues[1].start-cues[0].start
  const columns=pages[0].width/width,rows=pages[0].height/height,each=columns*rows
  if(!(step>=1&&step<=60)||width<80||width>640||height<30||height>480||
     ![columns,rows].every(x=>Number.isInteger(x)&&x>=1&&x<=100)||
     pages.length!==Math.ceil(cues.length/each)||each*pages.length*width*height>96000000)
    throw Error('unsupported preview grid')
  for(const [n,c] of cues.entries()){
    if(Math.abs(c.start-n*step)>.5||c.end<=c.start||(n&&Math.abs(c.start-cues[n-1].end)>.5)||
       c.width!==width||c.height!==height||c.sheet!==1+Math.floor(n/each)||
       c.x!==n%columns*width||c.y!==Math.floor(n%each/columns)*height)throw Error('irregular timeline')
  }
  // Decode full JPEG grids in one process. A missing or broken frame rejects the whole candidate.
  if(pages.every(p=>p.ext==='jpg'&&p.width===width*columns&&p.height===height*rows)){
    const sheets=pages.map(p=>p.bytes)
    const raw=await ff(['-f','image2pipe','-c:v','mjpeg','-i','pipe:0','-vf','scale=1:1','-pix_fmt','gray','-f','rawvideo'],
      Buffer.concat(sheets),sheets.length,signal)
    if(raw.length!==sheets.length)throw Error('incomplete JPEG grid')
    return {source,step,width,height,columns,rows,count:cues.length,sheets}
  }
  const sheets=[]
  for(const [i,p] of pages.entries()){
    signal.throwIfAborted()
    const W=width*columns,H=height*rows
    if(p.width!==W||p.height>H||p.height%height||p.height<Math.ceil(Math.min(each,cues.length-i*each)/columns)*height)
      throw Error('invalid preview dimensions')
    // Full JPEG sheets stay byte-identical. Validate the entropy-coded image before it wins.
    const keep=p.ext==='jpg'&&p.height===H
    const input=['-f','image2pipe','-c:v',p.ext==='webp'?'webp':'mjpeg','-i','pipe:0','-frames:v','1']
    const output=keep?['-vf','scale=1:1','-pix_fmt','gray','-f','rawvideo']:
      ['-vf','format=yuv444p,pad='+W+':'+H+':0:0:black','-pix_fmt','yuvj444p','-c:v','mjpeg','-q:v','2','-f','image2pipe']
    const result=await ff([...input,...output],p.bytes,8000000,signal)
    const bytes=keep?p.bytes:result
    const dim=strictJpegSize(bytes)
    if(dim.width!==W||dim.height!==H)throw Error('unexpected sheet size')
    sheets.push(bytes)
  }
  return {source,step,width,height,columns,rows,count:cues.length,sheets}
}

// Resolve a stage only after validation. All children observe parent and winner cancellation.
export async function selectTiles(load,signal,{headless=true}={}){
  const errors=[]
  for(const group of [['Mercury'],directSources.slice(1),...(headless?[browsers]:[])]){
    signal.throwIfAborted()
    const stop=new AbortController()
    const child=AbortSignal.any([signal,stop.signal])
    const jobs=group.map(async source=>{
      const result=await load(source,child)
      child.throwIfAborted()
      return result
    })
    try{
      const winner=await Promise.any(jobs)
      signal.throwIfAborted()
      return winner
    }catch(e){
      signal.throwIfAborted()
      if(!(e instanceof AggregateError))throw e
      errors.push(...e.errors)
      if(errors.some(x=>x.code==='ENOENT'))throw Error('FFmpeg unavailable')
    }finally{
      stop.abort()
      if(group===browsers)await Promise.allSettled(jobs)
    }
  }
  if(errors.every(e=>e instanceof NoTiles))throw new NoTilesYet('previews not available yet')
  throw Error('no complete preview source responded')
}

export async function fetchTiles(title,signal=new AbortController().signal,options={}){
  signal.throwIfAborted()
  if(!['movie','series','tv'].includes(title.type))throw new NoTiles('unknown title type')
  const tv=title.type!=='movie'
  const episode=tv?{season:integer(title.season,'season',0),episode:integer(title.episode,'episode')}:{}
  let id
  try{id=await resolveID(title,signal)}
  catch(e){
    signal.throwIfAborted()
    if(title.tmdb!=null||e instanceof NoTiles&&!(e instanceof NoTilesYet))throw e
    return {...await legacyTiles({...title,...episode},signal),source:labels.Mars}
  }
  const input={type:tv?'tv':'movie',tmdb:id,...episode}
  if(!configured&&!options.candidates){
    const path=tv?'tv/'+id+'/'+episode.season+'/'+episode.episode:'movie/'+id
    const req=await fetch('https://previews.frade.workers.dev/'+path,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])})
    if(!req.ok)throw Error('Discovery HTTP '+req.status)
    const m=await req.json()
    if(m.discoveryVersion!==3||!Array.isArray(m.sources)||m.tmdb!==String(id)||m.type!==input.type||
      (tv&&(m.season!==String(episode.season)||m.episode!==String(episode.episode))))throw Error('Invalid discovery response')
    options={...options,candidates:checkDiscovery(m)}
  }
  const load=async(source,child)=>{
    if(endpoints[source]?.endsWith('.invalid'))throw new NoTilesYet('Unconfigured source')
    const browser=browsers.includes(source)
    if(!browser&&options.candidates&&!options.candidates.some(s=>s.source===labels[source]))throw new NoTilesYet('Source unavailable')
    const proxied=!!process.env.PREVIEWS_IMAGE_PROXY
    const primary=options.primaryMs??(proxied?12000:6000)
    const fallback=options.fallbackMs??(proxied?45000:16000)
    const ms=browser?(options.browserMs??30000):source==='Mercury'?primary:fallback
    const local=new AbortController()
    const active=AbortSignal.any([child,local.signal,AbortSignal.timeout(ms)])
    try{
      const data=browser?await (await import('./tiles-headless.mjs')).browserTiles(source,input,ms,active):
        await directPreview(source,id,{...episode,signal:active,timeoutMs:ms})
      return await asTiles(data,active)
    }finally{local.abort()}
  }
  const remote=process.env.PREVIEWS_BROWSER_URL
  let result
  try{
    result=await selectTiles(load,signal,{headless:!remote&&(options.headless??process.env.IRIS_TILES_HEADLESS!=='0')})
  }catch(e){
    if(!remote||signal.aborted||e.message==='FFmpeg unavailable')throw e
    result=await cloudBrowser(remote,process.env.PREVIEWS_BROWSER_KEY,input,signal)
  }
  return {...result,source:labels[result.source]}
}

// A single remote browser session covers the entire fallback group.
export async function cloudBrowser(origin,key,input,signal){
  if(!/^https:\/\/[a-z0-9.-]+$/i.test(origin)||!key||key.length<32)throw Error('invalid browser configuration')
  const path=input.type==='tv'?'/tv/'+input.tmdb+'/'+input.season+'/'+input.episode:'/movie/'+input.tmdb
  const res=await fetch(origin+path,{redirect:'error',headers:{Authorization:'Bearer '+key},signal:AbortSignal.any([signal,AbortSignal.timeout(33000)])})
  if(!res.ok)throw new NoTilesYet('browser unavailable')
  const parts=[]
  let size=0
  for await(const b of res.body){
    if((size+=b.length)>32000000)throw Error('browser response too large')
    parts.push(b)
  }
  const buf=Buffer.concat(parts)
  let pos=buf.readUInt32BE(0)+4
  if(pos>2100000||pos>size)throw Error('invalid browser header')
  const {source,vtt,url,sizes}=JSON.parse(buf.toString('utf8',4,pos))
  const hosts=routes(input).find(row=>row[0]===source)?.[2]
  if(!hosts?.includes(new URL(url).hostname))throw Error('invalid browser source')
  const {files,cues}=indexCues(vtt,url,hosts)
  if(files.length>64||files.length!==sizes.length)throw Error('invalid browser sheets')
  const sheets=files.map((f,i)=>{
    const len=sizes[i]
    if(!Number.isInteger(len)||len<1||len>8000000||pos+len>size)throw Error('invalid sheet length')
    const bytes=buf.subarray(pos,pos+len);pos+=len
    return makeSheet(f,bytes)
  })
  if(pos!==size)throw Error('extra browser data')
  return asTiles({source,sheets,cues},signal)
}

// Pin network destinations independently of discovery responses. Never trust
// arbitrary URLs from remote installations, and never load executable code.
const pins=Object.freeze({
  "Mercury": "a205dd9e1b4389f24b1a9b9d592b69e0d65e140f87c1f23af7ee37a0db2582bc",
  "Venus": "ab58aca95da4a223a6f4a7e17ba6907374b9e1b53c23a1ae0a688f7c8c61c8b4",
  "Earth": "5cd86b7bb52397b9d76a0b427afa6b7a5634713db3202d109a2363c3c7a525f0",
  "Mars": "15e5f88d7f30485c5edf77e7da7f61a61399df1e20a6d26f0d0e0956241f1c10",
  "MarsImages": "258a70b0f792dc46f6e32b4d81a483d9bdeee9613b70517d46d41501c7d6b9e8"
})
function trustHost(key,address){
 if(!Object.hasOwn(pins,key)||typeof address!=='string')return
 const url=URL.parse(address)
 if(!url||url.protocol!=='https:'||url.port||url.username||url.password)return
 if(createHash('sha256').update(url.hostname).digest('hex')===pins[key])endpoints[key]=url.hostname
}
export function checkDiscovery(m){
 if(!configured)for(const x of m.sources){
  if(x&&['Mercury','Venus','Earth','Mars'].includes(x.source))trustHost(x.source,x.vttUrl??x.metadataUrl)
 }
 return httpCandidates(m).filter(entry=>m.sources.some(s=>s&&Object.entries(entry).every(([k,v])=>s[k]===v)))
}
