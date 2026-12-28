// Only explicitly enrolled, unchanged loopback .strm files can be sampled.
import {readFile,stat} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {createServer,request} from 'node:http'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
export async function enrolled(file){
 if(!/\.strm$/i.test(file))return false
 const policy=await readFile(new URL('../local-streams.json',import.meta.url),'utf8').then(JSON.parse).catch(()=>null)
 if(!policy?.files?.[file]||(await stat(file)).size>2048)return null
 const bytes=await readFile(file)
 if(createHash('sha256').update(bytes).digest('hex')!==policy.files[file])return null
 const u=new URL(bytes.toString().trim())
 if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.origin!==policy.origin||u.username||u.password||!u.pathname.startsWith('/play/'))return null
 return u
}
export async function sampleLoopback(target,signal,run){
 const path='/'+randomUUID()
 const server=createServer((q,r)=>{
  if(q.url!==path||q.method!=='GET'||!/^bytes=\d+-\d*$/.test(q.headers.range||'')){r.writeHead(403);return r.end()}
  const upstream=request(target,{signal,headers:{Range:q.headers.range}},res=>{
   if(res.statusCode!==206){res.destroy();r.writeHead(502);return r.end()}
   r.writeHead(206,{'accept-ranges':'bytes','content-range':res.headers['content-range']||'','content-type':'video/x-matroska',...(res.headers['content-length']?{'content-length':res.headers['content-length']}:{})})
   res.on('error',()=>r.destroy());res.pipe(r)
  })
  upstream.on('error',()=>r.destroy());r.on('close',()=>upstream.destroy());upstream.end()
 })
 server.listen(0,'127.0.0.1');await once(server,'listening')
 try{return await run('http://127.0.0.1:'+server.address().port+path)}
 finally{server.close();server.closeAllConnections()}
}
