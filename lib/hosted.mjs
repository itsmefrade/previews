import {route,titleOf} from './ids.mjs'
import {imageInfo,fetchTiles,checkDiscovery} from './tilesource.mjs'
import {labels} from './providers.mjs'
export function providerFor(origin){
 if(!origin||origin==='https://previews.frade.workers.dev')return fetchTiles
 const base=new URL(origin)
 if(base.origin!==origin||!(base.protocol==='https:'||base.protocol==='http:'&&base.hostname==='127.0.0.1'))throw Error('Invalid PREVIEWS_URL')
 return async(title,signal,options)=>{
  const path=route(titleOf(title.type,title.tmdb||title.imdb,title.season,title.episode))
  const read=async(url,max)=>{
   const response=await fetch(origin+url,{signal,redirect:'error'})
   if(!response.ok)throw Error('Previews HTTP '+response.status)
   let size=0
   const chunks=[]
   for await(const b of response.body){
    if((size+=b.length)>max)throw Error('Response too large')
    chunks.push(b)
   }
   return Buffer.concat(chunks)
  }
  const m=JSON.parse(await read(path,16384))
  // The free Worker resolves public sources only. Keep all downloads on the
  // existing vetted provider path without accepting arbitrary remote URLs.
  if(m.delivery==='client'&&m.syncVerified===false){
   if(m.discoveryVersion!==3)return fetchTiles(title,signal,options)
   const tv=title.type!=='movie'
   if(m.type!==(tv?'tv':'movie')||String(title.tmdb)!==m.tmdb||
      (tv&&(String(title.season)!==m.season||String(title.episode)!==m.episode))||
      !Array.isArray(m.sources))throw Error('Invalid discovery response')
   const candidates=checkDiscovery(m)
   if(!candidates.length)throw Error('No validated sources')
   return fetchTiles(title,signal,{...options,candidates})
  }
  const {source,width,height,columns,rows,count,intervalMs,version}=m
  if(!Object.values(labels).includes(source)||![width,height,columns,rows,count,intervalMs].every(x=>Number.isInteger(x)&&x>0)
    ||width>160||height>90||count>5000||columns>64||rows!==Math.ceil(count/columns)||intervalMs>60000
    ||!/^[a-f0-9-]{36}$/.test(version)||m.sprite!==path+'/sprite.jpg?v='+version||m.syncVerified!==false)throw Error('Invalid preview metadata')
  const sheet=await read(m.sprite,64000000),info=imageInfo(sheet)
  if(info.ext!=='jpg'||info.width!==width*columns||info.height!==height*rows)throw Error('Invalid sprite')
  return {source,width,height,columns,rows,count,step:intervalMs/1000,sheets:[sheet]}
 }
}
