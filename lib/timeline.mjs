import {hosts as endpoints,origin} from './providers.mjs'
export function matchedImage(file,vtt,images){
  if(images.has(file.href))return images.get(file.href)
  const base=new URL('.',vtt)
  const name=file.pathname.split('/').pop()
  if(base.hostname!==endpoints.UranusImages||file.origin!==base.origin||
      !/^sprite-\d+\.jpg$/.test(name)||new URL('../',file).href!==base.href)return
  const candidates=[...images].filter(([address])=>{
    const u=new URL(address)
    return !u.search&&new URL('.',u).href===base.href&&u.pathname.endsWith('/'+name)
  })
  if(candidates.length===1)return candidates[0][1]
}


export function routes({tmdb:id,season:s,episode:e,type}){
  const tv=type==='tv'
  const path=tv?'tv/'+id+'/'+s+'/'+e:'movie/'+id
  return [
    ['Pluto',origin('Pluto')+'/'+path,[endpoints.UranusImages]],
    ['Saturn',origin('Saturn')+'/watch/'+path,[endpoints.SaturnImages,endpoints.NeptuneImages]],
    ['Uranus',origin('Uranus')+'/'+path,[endpoints.UranusImages]],
    ['Neptune',origin('Neptune')+'/embed/'+(tv?'tv/'+id+'?s='+s+'&e='+e:path),[endpoints.NeptuneImages]],
  ]
}
export function asset(s,base,kind){
  if(typeof s!=='string'||s.length>2048||/[\u0000-\u0020\\]/.test(s))throw new Error('Desteklenmeyen önizleme adresi.')
  let u
  try{u=new URL(s,base)}catch{throw new Error('Önizleme adresi geçersiz.')}
  const suffix=kind==='vtt'?/\/thumbnails?\.vtt$/i:/\/img[0-9]{1,5}\.jpe?g$/i
  if(u.origin!==origin('MarsImages')||u.username||u.password||u.search||u.hash||!suffix.test(u.pathname))
    throw new Error('Beklenen imzasız önizleme adresi bulunamadı.')
  return u
}
function timecode(t){
  const m=t.match(/^(?:(\d{1,4}):)?([0-5]\d):([0-5]\d(?:\.\d{1,3})?)$/)
  if(!m)throw new Error('VTT zamanı geçersiz.')
  return Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3])
}
export function indexCues(text,base,hosts){
  const lines=text.replace(/^\uFEFF/,'').replaceAll('\r','').split('\n')
  if(!/^WEBVTT(?:\s|$)/.test(lines[0]))throw new Error('WEBVTT başlığı bulunamadı.')
  const cues=[],files=new Map()
  for(let i=1;i<lines.length-1;i++){
    const match=lines[i].trim().match(/^(\S+)\s+-->\s+(\S+)(?:\s.*)?$/)
    if(!match)continue
    const def=lines[i+1].trim().match(/^(.+?)#xywh=(?:pixel:)?(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5})$/i)
    if(!def)throw new Error('Önizleme kesiti bulunamadı.')
    const start=timecode(match[1]),end=timecode(match[2])
    const [x,y,width,height]=def.slice(2).map(Number)
    if(end<=start||!width||!height||cues.length>=20000||cues.length&&start<cues.at(-1).end)
      throw new Error('Geçersiz veya çakışan VTT kaydı.')
    const u=hosts?new URL(def[1],base):asset(def[1],base,'jpg')
    if(hosts&&(!hosts.includes(u.hostname)||u.protocol!=='https:'||u.port||u.username||u.password||u.hash||u.search||
      !/\.(?:jpe?g|webp)$/i.test(u.pathname)))throw Error('Desteklenmeyen görsel adresi')
    if(!files.has(u.href))files.set(u.href,{number:files.size+1,url:u,cells:[]})
    const file=files.get(u.href),cell={start,end,x,y,width,height,sheet:file.number}
    file.cells.push(cell)
    cues.push(cell)
  }
  if(!cues.length)throw new Error('VTT içinde önizleme yok.')
  return {cues,files:[...files.values()]}
}
