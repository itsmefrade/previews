export class Fault extends Error{
 constructor(status,code){super(code);this.status=status}
}
export function requireThat(ok,status,code){if(!ok)throw new Fault(status,code)}
export function titleOf(type,id,s,e){
 const movie=type==='movie'
 requireThat((movie||type==='tv'||type==='series')&&/^(tt\d{7,12}|[1-9]\d{0,10})$/.test(String(id)),400,'invalid_title')
 requireThat(movie?s==null&&e==null:/^\d{1,4}$/.test(s)&&/^\d{1,4}$/.test(e)&&+e>0,400,'invalid_episode')
 return {type:movie?'movie':'series',...(String(id).startsWith('tt')?{imdb:id}:{tmdb:+id}),...(movie?{}:{season:+s,episode:+e})}
}
export const route=t=>t.type==='movie'?'/movie/'+(t.tmdb||t.imdb):'/tv/'+(t.tmdb||t.imdb)+'/'+t.season+'/'+t.episode
export const cleanID=value=>String(value??'').toLowerCase().replaceAll('-','')
export const same=(a,b)=>!!a&&!!b&&cleanID(a)===cleanID(b)
export function packed(id){
 const hex=cleanID(id)
 if(!/^a1(11|41)[0-9a-f]{28}$/.test(hex))return
 const b=Buffer.from(hex,'hex'),imdb='tt'+String(b.readUIntBE(3,6)).padStart(7,'0')
 return b[1]===17?titleOf('movie',imdb):titleOf('tv',imdb,b.readUInt16BE(9),b.readUInt16BE(11))
}
export function packedID(t){
 if(!t.imdb)return
 const b=Buffer.alloc(16)
 b[0]=161;b[1]=t.type==='movie'?17:65;b[2]=t.type==='movie'?1:2
 b.writeUIntBE(+t.imdb.slice(2),3,6);b.writeUInt16BE(t.season??65535,9);b.writeUInt16BE(t.episode??65535,11)
 return b.toString('hex')
}
