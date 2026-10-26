/* Progressive enhancement: content, citations and navigation work without animation. */
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const wide = matchMedia('(min-width: 801px)');
  const menu = document.querySelector('.menu-toggle');
  const nav = document.getElementById('mobile-nav');
  function closeMenu(returnFocus=false){nav.hidden=true;menu.setAttribute('aria-expanded','false');if(returnFocus)menu.focus();}
  menu.addEventListener('click',()=>{const open=menu.getAttribute('aria-expanded')!=='true';menu.setAttribute('aria-expanded',String(open));nav.hidden=!open;});
  nav.addEventListener('click',event=>{if(event.target.closest('a'))closeMenu();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!nav.hidden)closeMenu(true);});
  document.addEventListener('click',event=>{if(!nav.hidden&&!nav.contains(event.target)&&!menu.contains(event.target))closeMenu();});
  wide.addEventListener('change',()=>{if(wide.matches)closeMenu();});

  const steps=[...document.querySelectorAll('.tour-step')];
  const scenes=[...document.querySelectorAll('.tour-scene')];
  const links=[...document.querySelectorAll('[data-step-link]')];
  let active=-1,queued=false;
  function showStep(index){if(index===active)return;active=index;scenes.forEach((scene,i)=>scene.hidden=i!==index);links.forEach((link,i)=>{if(i===index)link.setAttribute('aria-current','step');else link.removeAttribute('aria-current');});document.getElementById('tour-counter').textContent=`0${index+1} / 03`;}
  function sync(){queued=false;const line=innerHeight*.48;let index=0;steps.forEach((step,i)=>{if(step.getBoundingClientRect().top<=line)index=i;});showStep(index);}
  function schedule(){if(!queued){queued=true;requestAnimationFrame(sync);}}
  addEventListener('scroll',schedule,{passive:true});addEventListener('resize',schedule,{passive:true});wide.addEventListener('change',sync);sync();
  reduced.addEventListener('change',()=>{document.documentElement.classList.toggle('reduce-motion',reduced.matches);});
})();

/* Native sticky-scroll research index. No wheel interception or forced scroll stops. */
(() => {
  const questions=[
    ['Will small agencies pay for invoice follow-up?','Start with the decision you need to make, and the audience it affects.'],
    ['What is missing from the alternatives people use today?','Compare current workarounds before assuming a new product is needed.'],
    ['Who has this problem often enough to act on it?','Separate an interesting complaint from a recurring, reachable need.'],
    ['What would give someone a reason to switch?','Investigate the trade-offs, existing habits, and cost of changing tools.'],
    ['Which technical assumptions still need to be tested?','Keep published findings, preprints, and unresolved questions distinct.']
  ];
  const section=document.getElementById('questions');
  const pin=section.querySelector('.question-pin');
  const buttons=[...section.querySelectorAll('[data-question]')];
  const stage=section.querySelector('.question-stage');
  const illustrations=[...stage.querySelectorAll('[data-question-art]')];
  const copy=section.querySelector('.question-copy');
  const marks=[...section.querySelectorAll('.question-progress span')];
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const wide=matchMedia('(min-width: 801px)');
  const travel=1000;
  let selected=0,pinned=false,queued=false;
  function select(index,focus=false,announce=false){
    const next=(index+questions.length)%questions.length;
    copy.setAttribute('aria-live',announce?'polite':'off');
    if(next!==selected){
      selected=next;
      buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===selected)));
      document.getElementById('question-line').textContent=questions[selected][0];
      document.getElementById('question-context').textContent=questions[selected][1];
      document.getElementById('question-number').textContent=String(selected+1).padStart(2,'0');
      marks.forEach((m,i)=>m.classList.toggle('is-current',i===selected));
      illustrations.forEach((art,i)=>art.toggleAttribute('hidden',i!==selected));
      if(!reduced.matches&&copy.animate)copy.animate([{opacity:.65,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:220,easing:'ease-out'});
    }
    if(focus)buttons[selected].focus({preventScroll:true});
  }
  function choose(index,focus=false){
    select(index,focus,true);
    if(pinned){const top=scrollY+section.getBoundingClientRect().top-16+(selected+.15)/questions.length*travel;scrollTo({top,behavior:'instant'});}
  }
  buttons.forEach((button,index)=>{
    button.addEventListener('click',()=>choose(index));
    button.addEventListener('keydown',event=>{let next;if(['ArrowDown','ArrowRight'].includes(event.key))next=index+1;if(['ArrowUp','ArrowLeft'].includes(event.key))next=index-1;if(event.key==='Home')next=0;if(event.key==='End')next=buttons.length-1;if(next!==undefined){event.preventDefault();choose(next,true);}});
  });
  const hero=document.querySelector('.hero');const screen=document.querySelector('.hero-case');
  function sync(){
    queued=false;
    if(pinned){const progress=Math.max(0,Math.min(1,(16-section.getBoundingClientRect().top)/travel));select(Math.min(4,Math.floor(progress*5)));}
    if(!reduced.matches&&wide.matches){const r=hero.getBoundingClientRect();const progress=Math.max(0,Math.min(1,-r.top/Math.max(1,r.height*.7)));screen.style.setProperty('--screen-pitch',(14-progress*5).toFixed(2)+'deg');}
  }
  function schedule(){if(!queued){queued=true;requestAnimationFrame(sync);}}
  function configure(){
    const height=pin.getBoundingClientRect().height;
    pinned=wide.matches&&!reduced.matches&&height+32<=innerHeight;
    section.style.setProperty('--question-pin-height',Math.ceil(height)+'px');
    section.classList.toggle('questions-scroll',pinned);
    schedule();
  }
  addEventListener('scroll',schedule,{passive:true});addEventListener('resize',configure,{passive:true});
  reduced.addEventListener('change',configure);wide.addEventListener('change',configure);
  if('ResizeObserver' in window)new ResizeObserver(configure).observe(pin);
  configure();
})();

/* Scroll reveals and report reading progress share one passive animation frame. */
(() => {
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const selectors='#hero-title em,#sample-title em,#questions-title,#tour-title em,.tour-copy h3 em,#sources-title em,#access-title em,#faq-heading em,.footer-main h2 em';
  const targets=[...document.querySelectorAll(selectors)].map(el=>{
    const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
    nodes.forEach(node=>{const fragment=document.createDocumentFragment();node.textContent.split(/(\s+)/).forEach(word=>{if(!word)return;if(/^\s+$/.test(word)){fragment.append(document.createTextNode(word));return;}const span=document.createElement('span');span.className='scroll-word';span.textContent=word;fragment.append(span);});node.replaceWith(fragment);});
    return {el,words:[...el.querySelectorAll('.scroll-word')],revealed:0};
  });
  const sheets=[...document.querySelectorAll('.report-sheet')];const links=[...document.querySelectorAll('[data-report-link]')];const summary=document.querySelector('.report-summary');let queued=false;
  const clamp=x=>Math.max(0,Math.min(1,x));
 function sync(){queued=false;const height=innerHeight;const maxScroll=Math.max(0,document.documentElement.scrollHeight-height);
    targets.forEach(target=>{
      const {el,words}=target;
      const box=el.getBoundingClientRect();
   const top=box.top+scrollY;
   const start=Math.max(0,Math.min(top-height*.86,maxScroll-height*.35));
   const end=Math.min(maxScroll,Math.max(start+1,top-height*.51));
   const position=end<=start?1:(scrollY-start)/(end-start);
   // The hero is readable immediately. Lower headings finish before the page ends.
   const progress=reduced.matches||el.closest('#hero-title')?1:Math.max(target.revealed,clamp(position));
      target.revealed=progress;
      words.forEach((word,i)=>word.style.setProperty('--word-fill',(clamp(progress*words.length-i)*100).toFixed(1)+'%'));
    });
    let current=0;sheets.forEach((sheet,i)=>{const box=sheet.getBoundingClientRect();if(box.top<=height*.5)current=i;const progress=clamp((height-box.top)/(height*.65));sheet.style.setProperty('--sheet-lift',reduced.matches?'0px':((1-progress)*22).toFixed(1)+'px');});
    sheets.forEach((sheet,i)=>sheet.classList.toggle('is-reading',i===current));links.forEach((link,i)=>{if(i===current)link.setAttribute('aria-current','step');else link.removeAttribute('aria-current');});
  }
  function schedule(){if(!queued){queued=true;requestAnimationFrame(sync);}}
 function measure(){if(summary)summary.style.setProperty('--report-summary-height',Math.ceil(summary.getBoundingClientRect().height)+'px');schedule();}
  addEventListener('scroll',schedule,{passive:true});addEventListener('resize',measure,{passive:true});reduced.addEventListener('change',schedule);
 if('ResizeObserver' in window&&summary)new ResizeObserver(measure).observe(summary);measure();
 document.fonts?.ready.then(measure);
})();

/* Calm, random intervals; no repeats, announcements, or hidden-tab timers. */
(() => {
  const label=document.getElementById('hero-eyebrow-text');const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const phrases=['A LITTLE LESS GUESSWORK','FOLLOW THE EVIDENCE','KEEP THE CURIOSITY','ASK A BETTER QUESTION'];let current=0,timer;
  function schedule(){clearTimeout(timer);if(document.hidden||reduced.matches)return;timer=setTimeout(()=>{current=(current+1+Math.floor(Math.random()*(phrases.length-1)))%phrases.length;label.textContent=phrases[current];if(label.animate)label.animate([{opacity:.45,transform:'translateY(3px)'},{opacity:1,transform:'translateY(0)'}],{duration:320,easing:'ease-out'});schedule();},4500+Math.random()*3500);}
  document.addEventListener('visibilitychange',schedule);reduced.addEventListener('change',schedule);addEventListener('pagehide',()=>clearTimeout(timer));schedule();
})();
