(() => {
  const layer = document.getElementById('splash');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (motion.matches) return window.close();
  const stop = new AbortController();
  const options = {signal:stop.signal};
  let frame, started, revealed = false;
  function skip() {
    stop.abort();
    cancelAnimationFrame(frame);
    window.close();
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') skip(); },options);
  motion.addEventListener('change',skip,options);
  const ident22 = customElements.get('worlds-motion');
  const canvas = layer.querySelector('canvas');
  const c = canvas.getContext('2d');
  if (!ident22 || !c) return skip();
  const revealStart=2500;
  const W=1140,H=729,gold='#d6b598'
  const clamp=x=>Math.min(1,Math.max(0,x)), ramp=(t,a,b)=>clamp((t-a)/(b-a))
  const ease=x=>x*x*(3-2*x)
  function block(color,x=-1600,y=-1200,w=3200,h=2400){
   c.fillStyle=color;c.fillRect(x,y,w,h)
  }
  function group(x,y,s,r,draw){
   c.save();c.translate(x,y);c.rotate(r);c.scale(s,s);draw();c.restore()
  }
  function type(str,x,y,w,h,color,outline=false,font='Impact, sans-serif'){
   c.save();c.font='100px '+font;c.textAlign='center';c.textBaseline='alphabetic'
   const m=c.measureText(str)
   c.translate(x,y);c.scale(w/m.width,h/(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent))
   const base=(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2
   if(outline){c.strokeStyle=color;c.lineWidth=.65;c.strokeText(str,0,base)}
   else{c.fillStyle=color;c.fillText(str,0,base)}
   c.restore()
  }
  const intro=document.createElement('canvas')
  intro.width=1536;intro.height=768
  function lettering(word,x,y,h,color,spacing=5){
   const glyphs=Array.from(word,ch=>ident22.letters[ch])
   const units=glyphs.reduce((sum,[w])=>sum+w+spacing,-spacing)
   group(x,y,h/100,0,()=>{
    c.translate(-units/2,-50)
    c.fillStyle=color
    for(const [w,path] of glyphs){
     c.fill(path,'evenodd')
     c.translate(w+spacing,0)
    }
   })
  }
  function report(t){
   const black='#181818',white='#f2f2f2'
   c.clearRect(-W/2,-H/2,W,H)
   // 加载组件前 87 帧，定格后沿中央铜条切入。
   if(t<1440){
    ident22.draw(intro,0,Math.min(87,Math.floor(t*.06)))
    const w=930+90*ease(ramp(t,1280,1740))
    c.drawImage(intro,-w/2,-w/4,w,w/2)
   }
   if(t<1440)return
   for(let i=0;i<3;i++){
    const center=i===1,start=center?1440:1530
    const x=(center?-1:1)*1160*((1-ramp(t,start,start+520))**2.4)
    group(x,(i-1)*243,1,0,()=>{
     block(center?gold:black,-571,-122,1142,244)
     if(center){
      lettering('WORLDS',-163,0,196,black,6)
      block(black,193,-91,3,182)
      lettering('22',353,0,196,black,9)
     }else{
      type('ONE & ONLY',0,0,986,172,white,true)
     }
    })
   }
  
   if(t<revealStart)return
   if (!revealed) {
     revealed = true;
     window.startup.reveal();
   }
   const column=W/9
   c.save();c.beginPath()
   for(let i=0;i<9;i++){
    const x=-570+i*column,start=revealStart+i*36
    const edge=-450+823*(1-(1-ramp(t,start,start+600))**2)
    block(gold,x,edge-1,column+.5,75)
    block(black,x,edge+74,column+.5,9)
    c.rect(x,-365,column+.5,Math.max(0,edge+365))
   }
   c.clip();c.clearRect(-W/2,-H/2,W,H);c.restore()
  }
  const duration=3390
  function resize() {
    const ratio = Math.min(devicePixelRatio,2);
    canvas.width = Math.round(layer.clientWidth * ratio);
    canvas.height = Math.round(layer.clientHeight * ratio);
    c.setTransform(canvas.width/W,0,0,canvas.height/H,canvas.width/2,canvas.height/2);
    if (started !== undefined) paint();
  }
  function paint() {
    cancelAnimationFrame(frame);
    const t = performance.now() - started;
    if (t >= duration) return skip();
    try {
      report(t);
      frame = requestAnimationFrame(paint);
    } catch (err) {
      console.error('启动动画绘制失败',err);
      skip();
    }
  }
  function start() {
    if (started !== undefined || stop.signal.aborted) return;
    started = performance.now();
    resize();
  }
  window.addEventListener('resize',resize,options);
  window.addEventListener('load',start,{...options,once:true});
})();
