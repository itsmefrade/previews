// Original layered landscapes, drawn locally. The hero is decorative.
const scene=document.querySelector('.scene'),front=document.querySelector('#frame')

const clamp=x=>Math.min(1,Math.max(0,x))
const ease=x=>(x=clamp(x),x*x*(3-2*x))
const mix=(a,b,f)=>a+(b-a)*f
const grain=document.createElement('canvas')
grain.width=640;grain.height=360
const noise=grain.getContext('2d'),pixels=noise.createImageData(640,360)
for(let i=0;i<pixels.data.length;i+=4){
 const v=Math.random()*255
 pixels.data.set([v,v,v,22],i)
}
noise.putImageData(pixels,0,0)
function draw(canvas,t,volcano=false){
 const c=canvas.getContext('2d'),k=canvas.width/640
 c.setTransform(k,0,0,k,0,0)
 let seed=37
 function rand(){seed=seed*16807%2147483647;return seed/2147483647}
 const dusk=ease((t-.15)/.32),green=ease((t-.55)/.34)
 const night=dusk*(1-green),lava=volcano?1:ease((t-.14)/.22)*(1-ease((t-.46)/.18))
 function color(day,mid,end){
  const rgb=[16,8,0].map(n=>Math.round(mix(mix(day>>n&255,mid>>n&255,dusk),end>>n&255,green)))
  return 'rgb('+rgb.join(',')+')'
 }
 function gradient(y,h,...colors){
  const g=c.createLinearGradient(0,y,0,h)
  colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v))
  return g
 }
 function disc(x,y,r,fill){
  c.fillStyle=fill;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()
 }
 function glow(x,y,r,rgb){
  const g=c.createRadialGradient(x,y,0,x,y,r)
  g.addColorStop(0,rgb+'ac');g.addColorStop(1,rgb+'00');disc(x,y,r,g)
 }
 function path(d,fill){c.fillStyle=fill;c.fill(new Path2D(d))}
 const sky=gradient(0,270,color(0x594135,0x060e26,0x265757),color(0xe59d67,0x273562,0x87b9a0),color(0xffdc9e,0xa47a93,0xffebae))
 c.fillStyle=sky;c.fillRect(0,0,640,360)
 c.globalAlpha=night
 for(let j=0;j<165;j++)disc(rand()*640,rand()*200,.35+rand()*1.35,'#fff9ebcc')
 c.globalAlpha=1
 const x=365+t*210,y=140+Math.sin(t*6.28)*66
 c.globalAlpha=1-dusk
 glow(x,y,215,'#ffbd68');disc(x,y,56,'#ffe6ae')
 c.globalAlpha=night
 glow(471-200*t,79,92,'#b4d9ff');disc(471-200*t,79,31,'#f0f5ff')
 c.globalAlpha=green
 glow(225,108,228,'#fff7b9');disc(225,108,39,'#fff6c9')
 c.globalAlpha=1
 function ridge(base,height,fill,phase){
  c.beginPath();c.moveTo(0,365)
  for(let i=0;i<=640;i+=8){
   const h=Math.sin(i*.017+phase)+.37*Math.sin(i*.043+phase)+.22*Math.sin(i*.104)
   c.lineTo(i,base+h*height+rand()*5)
  }
  c.lineTo(640,365);c.fillStyle=fill;c.fill()
 }
 ridge(212-70*green,12+night*25+green*22,color(0xd89358,0x526289,0x729477),t*2)
 c.globalAlpha=lava
 glow(154,122,181,'#f64514')
 path('M-10 246L94 164L141 122L173 123L215 165L350 246Z','#2d2231')
 glow(156,124,46,'#ff4b0a')
 path('M58 212L142 120L175 122L215 177L176 136L183 152L165 133L150 132L120 174L127 151Z','#ff6123')
 path('M79 192L145 121L174 123L183 137L167 128L147 127Z','#ffd464')
 for(let i=0;i<55;i++)disc(154+(rand()-.5)*80,120-rand()*92,rand()*2,'#ffac54')
 c.globalAlpha=1
 ridge(241-55*green,8+night*19+green*13,color(0xb76536,0x2c375d,0x447761),t*4)
 function pines(row,h,fill,offset){
  c.fillStyle=fill;c.beginPath()
  for(let i=-25;i<680;){
   const a=i-offset,y=row+18*Math.sin(a*.015),size=h*(.35+rand()*.85)*green*(.34+Math.abs(a-340)/305)
   c.moveTo(a,y-size)
   for(const sign of [-1,1]){
    c.moveTo(a,y-size)
    for(let j=1;j<=7;j++){
     c.lineTo(a+sign*size*j*.022,y-size+j*size*.125)
     c.lineTo(a+sign*size*j*.011,y-size+j*size*.116)
    }
    c.lineTo(a,y+3)
   }
   i+=h*.11+rand()*h*.11
  }
  c.fill()
 }
 pines(218,107,'#34634f',t*25)
 const shift=(t-.16)*80
 c.save();c.translate(-shift,0)
 path('M-40 210 Q125 275 360 219 T760 222 V380H-40Z',gradient(160,290,color(0xffab62,0x424f7c,0x397457),color(0x803b21,0x172743,0x163f32)))
 path('M-40 321 Q258 287 449 222 T760 270 V380H-40Z',color(0x834025,0x1a2545,0x285642))
 c.restore()
 c.globalAlpha=ease((t-.28)/.16)
 path('M0 231H640V360H0Z',gradient(231,360,color(0xe79450,0x687da2,0xa7c597),color(0x66352a,0x101932,0x163931)))
 for(let i=0;i<70;i++){
  c.fillStyle='#fff9c855';c.fillRect(456-200*t+(rand()-.5)*135,231+rand()*80,rand()*35,rand()*1.7)
 }
 c.globalAlpha=1
 pines(288,182,'#163e34',t*36)
 path('M0 171 Q96 177 246 245 Q472 348 640 264 V360H0Z',gradient(156,350,color(0x77432b,0x202440,0x164435),color(0x28171a,0x0a1023,0x0a231f)))
 path('M0 250 Q246 349 640 238V360H0Z',color(0x251819,0x0a1023,0x102b24))
 // A solitary walker anchors the foreground as the light changes.
 c.save();c.translate(246,244);c.scale(1.15,1.15)
 disc(0,-23,4,'#161419')
 path('M-4 -20L4 -20L9 1L4 0L3 5H0L-2 0L-10 -1Z','#161419')
 c.restore()
 path('M0 326 Q134 260 321 311 T640 305 V360H0Z',color(0x131114,0x060916,0x071b19))
 if(green>0){c.globalAlpha=green;pines(363,274,'#071b19',t*37);c.globalAlpha=1}
 c.drawImage(grain,0,0)
}
draw(scene.querySelector('.left'),.42,true)
draw(scene.querySelector('.right'),.96)
draw(front,.16)
const seek=document.querySelector('#seek'),still=document.querySelector('.still')
const time=s=>[Math.floor(s/60),s%60].map(n=>String(n).padStart(2,'0')).join(':')
const bubble=document.querySelector('.bubble'),cue=document.querySelector('#cue')
let ready=false,requested=false,drag=false,preview=null,touchTimer
function hide(){
 clearTimeout(touchTimer)
 preview=null
 bubble.classList.remove('open')
}
function showFrame(seconds){
 clearTimeout(touchTimer)
 preview=seconds
 if(!ready){loadFilm();return}
 const i=Math.min(146,Math.floor(seconds/5))
 const w=seek.clientWidth,x=7+(w-14)*seconds/seek.max
 bubble.style.left=Math.min(w-bubble.offsetWidth,Math.max(0,x-bubble.offsetWidth/2))+'px'
 still.style.backgroundPosition=(i%14*100/13)+'% '+(Math.floor(i/14)*100/10)+'%'
 cue.textContent=time(i*5)
 bubble.classList.add('open')
}
function commit(){
 const s=seek.valueAsNumber
 seek.style.setProperty('--progress',s/seek.max*100+'%')
 seek.setAttribute('aria-valuetext',time(s))
 document.querySelector('#position').textContent=time(s)
}
function point(e){
 const r=seek.getBoundingClientRect()
 if(!drag&&Math.abs(e.clientY-r.top-r.height/2)>11)return hide()
 showFrame(Math.round(seek.max*clamp((e.clientX-r.left-7)/(r.width-14))))
}
seek.addEventListener('input',()=>{commit();showFrame(seek.valueAsNumber)})
seek.addEventListener('pointerdown',e=>{drag=true;point(e)})
seek.addEventListener('pointermove',e=>{if(!drag&&e.pointerType==='mouse')point(e)})
seek.addEventListener('pointerleave',e=>{if(!drag&&e.pointerType!=='touch')hide()})
window.addEventListener('pointerup',e=>{
 if(!drag)return
 drag=false
 if(e.pointerType==='mouse'&&seek.matches(':hover'))point(e)
 else if(e.pointerType==='touch')touchTimer=setTimeout(hide,1100)
 else hide()
})
window.addEventListener('pointercancel',()=>{drag=false;hide()})
seek.addEventListener('focus',()=>{if(seek.matches(':focus-visible'))showFrame(seek.valueAsNumber)})
seek.addEventListener('blur',hide)
seek.addEventListener('keydown',e=>{if(e.key==='Escape')hide()})
window.addEventListener('resize',()=>{if(preview!==null)showFrame(preview)})
commit()
function loadFilm(){
 if(requested)return
 requested=true
 const image=new Image()
 image.onload=()=>{
  still.style.backgroundImage='url("'+image.src+'")'
  ready=true
  if(preview!==null)showFrame(preview)
 }
 image.onerror=()=>{requested=false;hide()}
 image.src='./steel.webp'
}
if('IntersectionObserver' in window){
 const observer=new IntersectionObserver(entries=>{
  if(entries.some(e=>e.isIntersecting)){observer.disconnect();loadFilm()}
 },{rootMargin:'200px'})
 observer.observe(seek)
}else loadFilm()

for(const button of document.querySelectorAll('[data-copy]')){
 const field=document.getElementById(button.dataset.copy)
 button.setAttribute('aria-live','polite')
 let reset
 button.addEventListener('click',async()=>{
  clearTimeout(reset)
  try{
   await navigator.clipboard.writeText(field.textContent)
   button.textContent='Copied'
  }catch{
   const range=document.createRange()
   range.selectNodeContents(field)
   const selection=getSelection()
   selection.removeAllRanges()
   selection.addRange(range)
   button.textContent='Selected'
  }
  reset=setTimeout(()=>{button.textContent='Copy'},2000)
 })
}
