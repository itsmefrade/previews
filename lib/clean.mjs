// Estimate narrow, repeated mattes before the frames are tiled. Ignore dark shots.
export function detectInset(frames,w,h){
 const area=w*h
 if(!Number.isInteger(area)||area<=0||frames.length%area)return 0
 const limit=Math.max(1,Math.floor(h*.055)),samples=[]
 for(let p=0;p<frames.length;p+=area){
  const bright=y=>{
   let n=0
   for(let x=0;x<w;x++)if(frames[p+y*w+x]>52)n++
   return n>w*.08
  }
  const edge=(y,d)=>{
   let i=0
   while(i<=limit&&!bright(y+i*d))i++
   return i
  }
  const top=edge(0,1),bottom=edge(h-1,-1)
  if(top>limit&&bottom>limit)continue
  samples.push(Math.min(top,bottom))
 }
 if(samples.length<3)return 0
 samples.sort((a,b)=>a-b)
 return samples[Math.floor(samples.length*.25)]
}

export function cleanupFilter(frames,w,h){
 const inset=detectInset(frames,w,h)
 if(!inset)return ''
 const side=Math.round(w*inset/h)
 return ',crop='+[w-2*side,h-2*inset,side,inset].join(':')+':exact=1,scale='+w+':'+h+':flags=lanczos,setsar=1'
}
