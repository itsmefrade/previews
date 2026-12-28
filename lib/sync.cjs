// Pure visual matcher, shared by the Jellyfin importer and the web extension.
globalThis.PreviewsMatch=(()=>{
 function describe(gray,w,h){
  let top=0,bottom=h
  const blank=y=>{let n=0;for(let x=0;x<w;x++)if(gray[y*w+x]>35)n++;return n<w*.04}
  while(top<bottom&&blank(top))top++
  while(bottom>top&&blank(bottom-1))bottom--
  if(bottom-top<h*.4)return null
  const a=[]
  for(let j=0;j<9;j++)for(let i=0;i<16;i++){
   const y0=top+Math.floor(j*(bottom-top)/9),y1=top+Math.floor((j+1)*(bottom-top)/9)
   const x0=Math.floor(i*w/16),x1=Math.floor((i+1)*w/16)
   let total=0
   for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)total+=gray[y*w+x]
   a.push(total/((y1-y0)*(x1-x0)))
  }
  const mean=a.reduce((s,x)=>s+x,0)/a.length
  const diff=a.map(x=>x-mean),norm=Math.hypot(...diff)
  return norm<130?null:diff.map(x=>x/norm)
 }
 function compare(a,b){if(!a||!b)return -1;let r=0;for(let i=0;i<a.length;i++)r+=a[i]*b[i];return r}
 function consensus(samples,tolerance=3,min=4){
  const group=samples.map(s=>samples.filter(x=>Math.abs(x.shift-s.shift)<=tolerance)).sort((a,b)=>b.length-a.length)[0]
  if(!group||group.length<min||group.length<.7*samples.length)return null
  const shifts=group.map(x=>x.shift).sort((a,b)=>a-b)
  return {shift:shifts[Math.floor(shifts.length/2)],group}
 }
 return {describe,compare,consensus}
})()
