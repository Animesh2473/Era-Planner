// Keep the desktop preference separate from the temporary mobile drawer.
(() => {
  const app=document.querySelector('.app'),rail=document.querySelector('#plannerSidebar');
  const toggle=document.querySelector('#sidebarToggle'),close=document.querySelector('#drawerClose');
  const backdrop=document.querySelector('#sidebarBackdrop'),workspace=document.querySelector('.workspace');
  const mobile=window.matchMedia('(max-width: 800px)');
  let collapsed=false,open=false;
  try{collapsed=localStorage.getItem('era-sidebar-collapsed')==='true';}catch(e){}
  const tip=document.createElement('div');
  tip.className='sidebar-tooltip';tip.setAttribute('role','tooltip');tip.hidden=true;document.body.append(tip);
  let tipTarget=null;
  function hideTip(){tip.hidden=true;tipTarget=null;}
  function showTip(el){
    if(!collapsed||mobile.matches||!el||!el.dataset.sidebarLabel)return;
    const r=el.getBoundingClientRect();
    if(r.bottom<0||r.top>innerHeight)return;
    tipTarget=el;tip.textContent=el.dataset.sidebarLabel;tip.hidden=false;
    tip.style.left=(r.right+10)+'px';
    tip.style.top=Math.max(6,Math.min(innerHeight-tip.offsetHeight-6,r.top+(r.height-tip.offsetHeight)/2))+'px';
  }
  function sync(){
    hideTip();
    const drawer=mobile.matches&&open,small=!mobile.matches&&collapsed;
    app.classList.toggle('sidebar-collapsed',small);
    app.classList.toggle('drawer-open',drawer);
    document.body.classList.toggle('drawer-open',drawer);
    backdrop.setAttribute('aria-hidden',String(!drawer));
    backdrop.inert=!drawer;
    rail.inert=mobile.matches&&!drawer;
    workspace.inert=drawer;
    if(mobile.matches)rail.setAttribute('aria-hidden',String(!drawer));else rail.removeAttribute('aria-hidden');
    if(drawer){rail.setAttribute('role','dialog');rail.setAttribute('aria-modal','true');}
    else{rail.removeAttribute('role');rail.removeAttribute('aria-modal');}
    toggle.setAttribute('aria-expanded',String(mobile.matches?drawer:!small));
    toggle.setAttribute('aria-label',mobile.matches?'Open navigation':small?'Expand sidebar':'Collapse sidebar');
    app.classList.add('sidebar-ready');
    document.documentElement.classList.remove('sidebar-remembered');
  }
  function closeDrawer(restore=true){
    if(!open)return;
    open=false;sync();
    if(restore)toggle.focus();
  }
  toggle.addEventListener('click',()=>{
    if(mobile.matches){
      open=true;sync();close.focus();
    }else{
      collapsed=!collapsed;
      try{localStorage.setItem('era-sidebar-collapsed',String(collapsed));}catch(e){}
      sync();
    }
  });
  close.addEventListener('click',()=>closeDrawer());
  backdrop.addEventListener('click',()=>closeDrawer());
  rail.addEventListener('click',e=>{
    if(mobile.matches&&e.target.closest('[data-page],.brand,.profile,.support-link'))closeDrawer(false);
  });
  document.addEventListener('keydown',e=>{
    if(!mobile.matches||!open)return;
    if(e.key==='Escape'){e.preventDefault();closeDrawer();return;}
    if(e.key==='Tab'){
      const items=Array.from(rail.querySelectorAll('a[href],button:not([disabled])')).filter(el=>el.getClientRects().length);
      if(!items.length)return;
      if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items[items.length-1].focus();}
      else if(!e.shiftKey&&document.activeElement===items[items.length-1]){e.preventDefault();items[0].focus();}
    }
  });
  rail.addEventListener('pointerover',e=>{const el=e.target.closest('[data-sidebar-label]');if(el)showTip(el);});
  rail.addEventListener('pointerout',e=>{if(tipTarget&&!tipTarget.contains(e.relatedTarget))hideTip();});
  rail.addEventListener('focusin',e=>showTip(e.target.closest('[data-sidebar-label]')));
  rail.addEventListener('focusout',hideTip);
  rail.addEventListener('scroll',hideTip,true);
  window.addEventListener('resize',hideTip);
  const changed=()=>{open=false;sync();};
  if(mobile.addEventListener)mobile.addEventListener('change',changed);else mobile.addListener(changed);
  sync();
})();
