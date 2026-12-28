import {mkdir,readFile,writeFile,rename,unlink} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {homedir} from 'node:os'

const origin='https://previews.frade.workers.dev'
const valid=/^ins_[A-Za-z0-9_-]{24}\.(\d{10})\.[A-Za-z0-9_-]{43}$/
function usable(key){
  const match=valid.exec(key)
  return match && Number(match[1])>Date.now()/1000+60
}
export function installation(directory=process.env.PREVIEWS_STATE_DIR||join(homedir(),'.previews')){
  const file=join(directory,'discovery.key')
  let current,pending
  async function load(){
    await mkdir(directory,{recursive:true,mode:0o700})
    try{
      const key=await readFile(file,'utf8')
      if(usable(key))return key
    }catch(err){if(err.code!=='ENOENT')throw err}
    const response=await fetch(origin+'/install/aiostreams',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(10000)
    })
    if(!response.ok)throw Error('Installation HTTP '+response.status)
    const {key}=await response.json()
    if(typeof key!=='string'||!usable(key))throw Error('Invalid installation response')
    const tmp=file+'.'+randomUUID()
    try{
      await writeFile(tmp,key,{mode:0o600,flag:'wx'})
      await rename(tmp,file)
    }finally{await unlink(tmp).catch(()=>{})}
    return key
  }
  return async(path,signal)=>{
    if(!/^(movie\/\d+|tv\/\d+\/\d+\/\d+)$/.test(path))throw Error('Invalid lookup')
    signal.throwIfAborted()
    if(!usable(current)){
      pending??=load().finally(()=>{pending=undefined})
      current=await pending
    }
    // Never renew on 401. A revoked installation must remain blocked.
    return fetch(origin+'/discovery/'+path,{headers:{Authorization:'Bearer '+current},
      redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])})
  }
}
export const hostedDiscovery=installation()
