/* Low-resolution canvas clouds. No image downloads, scroll interception, or layout writes per frame. */
(()=>{
 function initFrame(hero){
  if(hero.querySelector('.sky-cloud-canvas'))return;
  const canvas=document.createElement('canvas');canvas.className='sky-cloud-canvas';canvas.setAttribute('aria-hidden','true');hero.prepend(canvas);
  const ctx=canvas.getContext('2d',{alpha:false});
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let width=1,height=1,active=true,last=0,time=0,raf=0;
  // Opaque, limited-palette cloud sprites keep their stepped pixel-art edges.
  function cloud(seed){
   const c=document.createElement('canvas');c.width=96;c.height=48;
   const g=c.getContext('2d');
   const lobes=[[17,30,15,10],[31,22,17,16],[49,17,18,16],[65,25,17,13],[79,32,14,8],[48,33,32,9]];
   const palette=['#ffffff','#f3fbff','#dfF3fc','#c5e5f5'];
   for(let y=0;y<48;y++)for(let x=0;x<96;x++){
    const inside=lobes.some(([cx,cy,rx,ry])=>((x-cx)/rx)**2+((y-cy)/ry)**2<1);
    if(!inside)continue;
    const shade=y+2*Math.sin(x*.16+seed)+Math.sin(x*.31);
    g.fillStyle=palette[shade<25?0:shade<31?1:shade<36?2:3];
    g.fillRect(x,y,1,1);
   }
   return c;
  }
  const sprites=[cloud(0),cloud(2),cloud(4)];
  function paint(){
   ctx.imageSmoothingEnabled=false;
   // A single opaque sky color avoids seams at every viewport height.
   const night=hero.classList.contains('site-footer');
   ctx.fillStyle=night?'#183747':'#b7dff0';ctx.fillRect(0,0,width,height);
   if(night){ctx.fillStyle='#8cb7ce';[[.08,.22],[.91,.19],[.15,.67],[.86,.63],[.48,.08]].forEach(([x,y])=>{ctx.fillRect(Math.round(x*width),Math.round(y*height),3,3)});}
   const clouds=[[-.12,.12,.65,22,0],[.78,.30,.55,-18,1],[.04,.76,.65,24,2]];
   for(const [x0,y,scale,speed,index]of clouds){
    const pixel=Math.max(2,Math.min(5,width/260))*scale;
    const cw=96*pixel,ch=48*pixel,period=width+cw*2;
    const x=(((x0*width+time*speed*(night?.7:1)+cw)%period+period)%period)-cw;
    ctx.globalAlpha=night?.18:.85;ctx.drawImage(sprites[index],Math.round(x),Math.round(y*height),cw,ch);ctx.globalAlpha=1;
   }
  }
  function tick(now){raf=0;if(!active||motion.matches)return;if(last)time+=Math.min((now-last)/1000,.05);last=now;paint();raf=requestAnimationFrame(tick)}
  function start(){last=0;if(active&&!motion.matches&&!raf)raf=requestAnimationFrame(tick);else paint()}
  function resize(){const r=hero.getBoundingClientRect();width=Math.round(r.width);height=Math.round(r.height);canvas.width=width;canvas.height=height;paint()}
  new ResizeObserver(resize).observe(hero);
  new IntersectionObserver(([e])=>{active=e.isIntersecting;if(!active){cancelAnimationFrame(raf);raf=0}else start()},{rootMargin:'80px'}).observe(hero);
  motion.addEventListener('change',()=>{cancelAnimationFrame(raf);raf=0;start()});
  document.addEventListener('visibilitychange',()=>{active=!document.hidden&&hero.getBoundingClientRect().bottom>0;if(!active){cancelAnimationFrame(raf);raf=0}else start()});
  resize();start();
 }
 function init(){document.querySelectorAll('.sky-frame').forEach(initFrame)}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();