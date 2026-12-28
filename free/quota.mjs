// One SQLite-backed instance serializes decisions across all edge locations.
export function check(times,now){
 const recent=times.filter(t=>t>now-3600)
 const wait=Math.max(0,(recent.at(-5)??-Infinity)+60-now,(recent.at(-100)??-Infinity)+3600-now)
 return {wait,recent}
}
export class Quota {
 constructor(ctx,env){
  this.db=ctx.storage.sql
  this.limits=JSON.parse(env.DAILY_BUDGET)
  this.db.exec('CREATE TABLE IF NOT EXISTS usage (key TEXT PRIMARY KEY, data TEXT, expires INTEGER)')
  this.reserve={}
 }
 read(key){
  const row=this.db.exec('SELECT data FROM usage WHERE key=?',key).toArray()[0]
  return row?JSON.parse(row.data):[]
 }
 write(key,data,expires){
  this.db.exec('INSERT OR REPLACE INTO usage VALUES(?,?,?)',key,JSON.stringify(data),expires)
 }
 // Reserve small batches before use. Eviction can only decrease capacity.
 take(kind,now){
  const day=Math.floor(now/86400), key=kind+day
  if(this.reserve[key]>0){this.reserve[key]--;return true}
  const used=this.read(key)[0]||0
  const n=Math.min(32,this.limits[kind]-used)
  if(!(n>0))return false
  this.write(key,[used+n],(day+1)*86400)
  if(used%256===0)this.db.exec('DELETE FROM usage WHERE key IN (SELECT key FROM usage WHERE expires<=? LIMIT 512)',now)
  this.reserve[key]=n-1
  return true
 }
 async fetch(req){
  const now=Math.floor(Date.now()/1000)
  const reject=wait=>new Response(null,{status:429,headers:{'Retry-After':String(wait)}})
  if(new URL(req.url).pathname==='/issue'){
   const key='issue:'+req.headers.get('Client')
   const proof='proof:'+req.headers.get('Proof')
   if(this.read(proof).length)return reject(300)
   const times=this.read(key).filter(t=>t>now-30*86400)
   const wait=Math.max(0,(times.at(-2)??-Infinity)+86400-now,(times.at(-3)??-Infinity)+30*86400-now)
   if(wait)return reject(wait)
   this.write(proof,[now],now+600)
   this.write(key,[...times,now],now+30*86400)
   return new Response(null,{status:204})
  }
  if(!this.take('all',now))return reject(60)
  const key=req.headers.get('Cold-Key')
  if(key){
   const {wait,recent}=check(this.read(key),now)
   if(wait)return reject(wait)
   const id=req.headers.get('Key-Id')
   if(id){
    const perKey=check(this.read('cold:'+id),now)
    if(perKey.wait)return reject(perKey.wait)
    if(!this.take('cold',now))return reject(60)
    this.write('cold:'+id,[...perKey.recent,now],now+3600)
   }else if(!this.take('cold',now))return reject(60)
   recent.push(now)
   this.write(key,recent,now+3600)
  }
  return new Response(null,{status:204})
 }
}
