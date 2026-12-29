/* Worlds 2022 — vector animation for waiting and results. */
(() => {
// Coordinates are in tiles. One tile is 100 design units. All times in 60 fps frames.
const ink='#181818',paper='#f2f2f2',bronze='#d6b598',blue='#321bdd';
const shields=[["M58 81h28l12-22 17 22h7l13-17 10 8q16-10 32 0l11-8 12 17h7l17-22 12 22h29q0 68-32 113l-6-5q30-44 30-101h-26l-8-14-12 14h-15l-10-13-8 6q-17-14-34 0l-8-6-10 13h-15L99 74l-8 14H66q1 62 30 106l-6 5Q58 151 58 81Z","M75 98h19l5-11q3 29 17 45-6-16-5-34h19q1-10 6-16l5 4q4 0 5 6q2-11 15-11t15 11l10-10q5 6 6 16h19q1 18-5 34 14-16 17-45l5 11h20q-3 51-27 84l-5-5 5-9-27-3 5-9c-13-20-15-53-38-53-22 0-24 33-38 53l10 12-26 3 5 7-10 9Q78 152 75 98Z","M135 156c4-13 10-32 18-32l8 4v-20c18 0 22 26 32 47l-9 14 27 3-4 5 31 28-10 1-31-25q-5-4-10-4h-26q11-14 27-21l-3-5q-14 6-24 24-13-19-26-19Zm14-23c0 10 5 10 7 20q5 3 10 0c2-10 7-10 7-20q-12 3-24 0Z","M161 183h30q4 0 7 3l34 31c14 12-1 33-15 22l-26-31v-11Zm0 0h-26q-4 0-7 3l-37 31c-14 12 1 33 15 22l26-31v-11Z","m138 200 23-13 23 13v26l-23 13-23-13Zm23-6-14 8 14 9Zm0 54 30-19q-20 20-30 47Z"],["M58 81h28l12-22 17 22h7l13-17 10 8q16-10 32 0l11-8 12 17h7l17-22 12 22h29q0 68-33 115l-8-7q26-43 28-97h-23l-6-13q-2 30-17 53 6-17 5-39h-18l-7-14-10 9q-15-17-30 0l-10-9-7 14h-18q-1 22 5 39-15-23-17-53l-6 13H71q2 57 29 97l11-10-5-9 27-3-10-12c14-23 15-53 38-53s24 29 38 53l-6 10 28 4-5 9 22 24-13 1 11 10c20 18-4 46-23 31l-20-24v8l-32 18v30q-9-26-32-56l-18 23c-19 17-44-12-24-30l13-10H84l9-8Q58 147 58 81Z\n M135 155q13 0 26 20 11-18 25-24l3 5q-14 5-25 20h27q6 0 12 6l23 16-19-21 4-5-27-3 9-14c-10-19-14-45-32-45v18q-15-11-26 27Z\n M161 182h-26q-5 0-9 4l-35 31c-13 13 2 32 16 21l25-32v-9Z\n M161 182h30q4 0 8 4l33 31c13 12-2 32-15 21l-26-32v-9Z\n M138 200l23-13 23 13v26l-23 13-23-13Z","M148 133q13 3 26 0c0 11-7 11-7 20q-6 4-12 0c0-9-7-9-7-20ZM161 194l-14 8 14 9Z"]].map(list=>list.map(d=>new Path2D(d)));
const letters={
W:[56,'M0 0H15L18 56L23 0H34L38 56L42 0H56L47 100H32L28 50L24 100H9Z'],
O:[39,'M0 19Q0 0 19.5 0T39 19V81Q39 100 19.5 100T0 81ZM15 16V84Q15 89 19.5 89T24 84V16Q24 11 19.5 11T15 16'],
R:[40,'M0 0H21Q39 0 39 18V37Q39 47 31 50Q39 52 39 63V93L40 100H24L23 93V60Q23 56 19 56L8 55L16 57V100H0ZM8 14L16 15V41L8 42L19 43Q23 43 23 39V16Q23 12 19 12Z'],
L:[30,'M0 0H15V86L8 88H30V100H0Z'],
D:[39,'M0 0H21Q39 0 39 18V82Q39 100 21 100H0ZM9 12L15 14V88Q24 88 24 83V17Q24 12 19 12Z'],
S:[38,'M38 35L23 37V16Q23 11 19 11T15 16V29C15 43 38 47 38 68V82Q38 100 19 100T0 82V66L15 64V84Q15 89 19 89T23 84V72C23 56 0 53 0 31V18Q0 0 19 0T38 18Z'],
2:[41,'M0 38V19C0 7 7 0 19 0S38 7 38 19V34Q38 41 33 52L19.5 83.5L10 85L20 86.5H41V100H0V90L20 45Q22.5 40 22.5 35V17Q22.5 12 19 12T15 17V35Z'],
1:[26,'M0 9L12 0H24V100H8V19H0Z'],
3:[39,'M0 34V18Q0 0 19 0T38 18V34Q38 46 30 49Q39 52 39 64V82Q39 100 19 100T0 82V65L15 62V83Q15 88 19 88T23 83V61Q23 55 18 55H12V42H18Q23 42 23 36V17Q23 12 19 12T15 17V31Z'],
4:[43,'M19 0H37V62H43V76H37V100H22V76H0V61ZM22 62V29L12 62Z'],
5:[40,'M2 0H39V14H16V40Q39 30 39 55V82Q39 100 20 100T0 82V67L15 64V83Q15 88 20 88T24 83V55Q24 46 15 53L1 55Z'],
6:[40,'M39 30L24 33V17Q24 12 20 12T15 17V43Q40 32 40 58V81Q40 100 20 100T0 81V19Q0 0 20 0T39 19ZM15 56V83Q15 88 20 88T24 83V57Q24 50 15 56Z'],
7:[40,'M0 0H40V13L18 100H2L24 14H0Z'],
8:[40,'M0 18Q0 0 20 0T40 18V34Q40 45 32 49Q40 53 40 64V82Q40 100 20 100T0 82V64Q0 53 8 49Q0 45 0 34ZM16 17V37Q16 42 20 42T24 37V17Q24 12 20 12T16 17ZM16 61V83Q16 88 20 88T24 83V61Q24 56 20 56T16 61Z'],
9:[40,'M1 70L16 67V83Q16 88 20 88T25 83V57Q0 68 0 42V19Q0 0 20 0T40 19V81Q40 100 20 100T1 81ZM25 44V17Q25 12 20 12T16 17V43Q16 50 25 44Z'],
E:[31,'M0 0H31V13H16V43H29V56H16V87H31V100H0Z'],
M:[52,'M0 0H19L26 64L33 0H52V100H38V37L31 100H21L14 37V100H0Z'],
I:[16,'M0 0H16V100H0Z'],
P:[39,'M0 0H21Q39 0 39 17V44Q39 62 21 62H16V100H0ZM16 12V50Q24 50 24 45V17Q24 12 16 12'],
U:[40,'M0 0H16V83Q16 88 20 88T24 83V0H40V81Q40 100 20 100T0 81Z']};
letters[0]=letters.O;
for(const k of Object.keys(letters))if(k!=='0') letters[k][1]=new Path2D(letters[k][1]);
function draw(canvas,id,f,number="22"){
 const c=canvas.getContext('2d'),light=id===1,bg=[ink,paper,blue][id],fg=light?ink:paper;
 const u=canvas.width/620;
 c.setTransform(u,0,0,u,canvas.width/2,canvas.height/2);
 function rect(x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h)}
 c.clearRect(-400,-500,800,1000);
 function clip(x,y,w,h,fn){if(w<=0||h<=0)return;c.save();c.beginPath();c.rect(x,y,w,h);c.clip();fn();c.restore()}
 function shield(x,y,size,color,reverse=color===paper){
  c.save();c.translate(x,y);c.scale(size/209,size/209);c.translate(-161.5,-168);c.fillStyle=color;
  for(const p of shields[+reverse])c.fill(p,'evenodd');c.restore()
 }
 function type(str,x,y,w,h,color){
  c.save();c.translate(x,y);c.scale(w/([...str].reduce((a,k)=>a+letters[k][0]+4,0)-4),h/100);c.fillStyle=color;
  for(const k of str){c.fill(letters[k][1],'evenodd');c.translate(letters[k][0]+4,0)}c.restore()
 }
 function tile(str,x,y,w,color=bg,txt=fg){
  if(color!==bg)rect(x,y,w,100,color);
  if(str==='WORLDS')return type(str,x+13,y+12,199,76,txt);
  const digits=str==='22'?number:str, h=id===2?66:76,advance=h*.424;
  let at=x+(w-advance*digits.length)/2;
  for(const [i,d] of [...digits].entries()){
    const top=y+(100-h)/2;
    if(d==='2'&&digits[i+1]==='2'){
      c.save();c.beginPath();c.moveTo(at,y);c.lineTo(at+advance,y);c.lineTo(at+advance,top+.86*h);c.lineTo(at+.37*h,top+h);c.lineTo(at,top+h);c.clip()
    }
    type(d,at,top,h*letters[d][0]/100,h,txt);
    if(d==='2'&&digits[i+1]==='2')c.restore();
    at+=advance
  }
 
 }
 function seal(x,y,color=fg,size=61){if(color!==bg)rect(x,y,100,100,color);shield(x+50,y+50,size,color===ink||color==="#242526"?paper:ink)}
 function strip(x,y,w){rect(x,y,w,50,bronze);text('ONE & ONLY',x+w/2,y+27,22,ink)}
 function text(str,x,y,size,color,align='center',max=400){c.fillStyle=color;c.font='bold '+size+'px Consolas,monospace';c.textAlign=align;c.textBaseline='middle';c.fillText(str,x,y,max)}
 function slice(x,y,w,h,cx,cy,size=248,color=fg){
   clip(x,y,w,h,()=>{rect(x,y,w,h,color);shield(cx,cy,size,color===ink?paper:ink)})
 }
 const ease=(v,a,b)=>{let t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t<.5?4*t**3:1-4*(1-t)**3};
 const p=(a,b)=>ease(f,a,b);
 if(id===2){
  const open=p(0,7)-p(151,159),wide=p(17,26)-p(127,137),split=p(26,36)-p(118,129),zoom=p(2,8)-p(24,34)+p(120,129)-p(145,157);
  const h=1-p(160,165)+p(187,192),x= -100*open-137*wide,y=50*split,bar=274*wide;
  clip(-250,-110,500,220,()=>{
   clip(x,-50-50*split,100*open,100,()=>tile('22',x,-50-50*split,100,"#242526",paper));
   clip(-bar/2,y-50,bar,100,()=>{
    rect(-bar/2,y-50,bar,100,paper);
    let k=p(26,34)-p(119,126),l=p(32,41)-p(115,121);
    if(l>0)text("TITLE NAME",-126,y-28+25*(1-l),17,"#242526",'left',246);
    if(k>0){const top=y-22+13*l+80*(1-k);type('LOREM',-126,top,92,44,"#242526");type('IPSUM',-26,top,90,44,"#242526")}
   });
   clip(bar/2,y-50,100*h,100,()=>seal(bar/2,y-50,"#242526",52+193*zoom))
  });return
 }
 // Each scene starts with a horizontal crop, then folds into a column.
 const start=light?[0,225,450,653]:[0,123,249,369];
 const scene=start.findLastIndex(t=>f>=t),pair=scene===2,alt=scene===3;
 const end=light?[145,368,593,794]:[99,216,347,481];
 const out=f-end[scene],t=f-start[scene],q=(a,b)=>ease(t,a,b),r=(a,b)=>ease(out,a,b);
 const x=pair?-100:alt?0:12.5;
 const fold=q(20,26),rise=q(12,17),drop=q(30,36),cut=q(37,43),small=q(47,52),lock=q(58,64);
 const panel=alt?paper:light?ink:bg,print=panel===paper?ink:paper;
 const tx=alt?62.5*r(-55,-49)-62.5*r(-2,2):0;
 const wordY=alt?-100*small+100*r(-2,2): -50*lock-25*r(0,3);
 const left=x-225+tx;
 if(!pair&&t>=18&&out<18){
  clip(left,wordY,225*q(18,22),100,()=>tile('WORLDS',left,wordY,225,panel,print))
 }
 if(t<26){
  const target=alt?0:62.5;
  const l=-162.5+(target+162.5)*fold,w=325-225*fold;
  const offset=pair?-162.5*q(19,25):alt?0:-50*q(19,25);
  slice(l+offset,-50-rise*50,w,100,-74+172*q(-3,11)+(target-48)*fold+offset,-45*rise,254,paper);
  if(alt&&light)rect(l+offset,-50-rise*50,Math.max(0,w-195),100,ink);
 }else if(t<52){
  const y=-100+100*cut;
  slice(x,y,100,100+100*(drop-cut),x+50,-42+50*cut,249,paper)
 }
 if(scene===0&&t>=21&&out<2){
   const y=100*drop-50*lock;
   clip(x,y,200*q(21,27)*(1-r(-1,2)),50,()=>strip(x,y,200))
 }
 if(alt){
   if(out>=-53&&out<2){
    const k=r(-54,-48)*(1-r(-2,2));
    clip(-162.5*k,0,162.5*k,50,()=>strip(-162.5,0,162.5))
   }
   const yy=100*drop-100*small-100*r(-2,2)+50*r(17,21);
   const xx=100*r(-2,2)-262.5*r(8,11)+62.5*r(17,21)+300*r(38,46);
   if(t>=27&&out<44)clip(xx,yy,162.5*q(27,31),100,()=>tile('2022',xx,yy,162.5,panel,print));
   const sx=tx-225*r(8,11)+62.5*r(17,21),sy=-100+50*r(17,21);
   if(t>=52&&out<26)seal(sx,sy,light?ink:bg);
   if(out>=26){
    const exit=light?r(40,61):r(40,44);
    slice(-162.5,-50,100+225*r(25,42),100,-95+21*r(28,33)+360*exit,0,110+144*r(24,29),paper);
    if(light)rect(-162.5,-50,325*r(38,47)*(1-r(52,60)),100,ink)
   }
   return
 }
 const slide=pair?112.5*r(1,5):225*r(9,12);
 const sy=-50*lock-(pair?0:75*r(0,3)-75*r(15,19)),sx=x-slide;
 const zoom=pair?6:19;
 const tail=out-zoom;
 const grow=ease(tail,0,6),expand=ease(tail,4,10);
 if(t>=52&&tail<0)seal(sx,sy,paper);
 if(tail>=0){
  const sweep=ease(tail,20,32);
  const cx=sx+50+24*grow+370*sweep;
  slice(sx,-50,130+100*expand,100,cx,0,62+192*grow,paper)
 }
 const bx=sx+100+115*expand,by=-100+50*lock+(sy+50*lock);
 if(t>=31&&tail<20){
   clip(bx,by,100*q(31,36),100+100*(1-lock)*small,()=>{
    if(light)rect(bx,by,100,200,ink);
    tile('22',bx,by,100,light?ink:bg,paper)
   })
 }
}

  // Keep the timeline on the element so leaving a view stops all work.
  class WorldsMotion extends HTMLElement {
    static draw = draw;
    static letters = letters;
    connectedCallback() {
      const variant = this.dataset.variant;
      const id = ['dark', 'light', 'blue'].indexOf(variant);
      const count = [525,859,192][id];
      const canvas = document.createElement('canvas');
      canvas.width = 1120;
      canvas.height = 560;
      this.replaceChildren(canvas);
      const reduced = matchMedia('(prefers-reduced-motion: reduce)');
      const digits = /^\d{1,2}$/.test(this.dataset.number) ? this.dataset.number : '22';
      const still = () => draw(canvas,id,87,digits);
      const once = this.hasAttribute('once');
      // The postgame overlay plays just the opening lockup, then reveals the results.
      const clock = canvas.animate([{},{}], {duration:once ? 1850 : count*1000/60, iterations:once ? 1 : Infinity});
      let last = -1;
      const paint = () => {
        const frame = Math.floor(clock.currentTime * .06) % count;
        if (frame !== last) {
          draw(canvas,id,frame,digits);
          last = frame;
        }
        this.request = requestAnimationFrame(paint);
      };
      const sync = () => {
        cancelAnimationFrame(this.request);
        if (document.hidden || reduced.matches) {
          clock.pause();
          if (reduced.matches) still();
        } else {
          last = -1;
          clock.play();
          paint();
        }
      };
      document.addEventListener('visibilitychange',sync);
      reduced.addEventListener('change',sync);
      this.dispose = () => {
        cancelAnimationFrame(this.request);
        clock.cancel();
        document.removeEventListener('visibilitychange',sync);
        reduced.removeEventListener('change',sync);
      };
      sync();
    }
    disconnectedCallback() { this.dispose?.(); }
  }
  customElements.define('worlds-motion', WorldsMotion);
})();
