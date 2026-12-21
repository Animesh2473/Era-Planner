// Per-page layout preferences and user-created blocks.
state.extra.layouts ||= {};
let customizing=false;
let blockCatalog=[];
const blockWidths={2:'Third',3:'Half',4:'Two thirds',6:'Full width'};
function layoutFor(p=page){
  const l=state.extra.layouts[p]||={enabled:false,order:[],hidden:[],widths:{},titles:{},blocks:[],colors:{}};
  l.colors||={};return l;
}
function blockSlug(s){return String(s||'block').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,65)||'block'}
function panelIdentity(el,i){
  if(el.dataset.customBlock)return 'custom-'+el.dataset.customBlock;
  if(el.classList.contains('hero'))return 'hero';
  if(el.classList.contains('week-panel'))return 'week-overview';
  if(el.parentElement?.id.startsWith('month-'))return el.parentElement.id;
  if(page==='week')return 'week-block-'+i;
  if(page==='board')return 'board-column-'+i;
  if(page==='habits')return 'habit-checklist';
  if(page==='goals'){
    const j=Array.from($('#main').querySelectorAll('.panel')).indexOf(el);
    if(state.goals[j])return 'goal-'+state.goals[j].id;
  }
  const kicker=el.querySelector('.eyebrow')?.textContent;
  const title=el.querySelector('h2,h3')?.textContent;
  return blockSlug(kicker)+'-'+blockSlug(title);
}
function panelLabel(el){
  return el.classList.contains('hero')?'Welcome banner':el.querySelector('h2,h3')?.textContent.trim()||'Block';
}
function defaultWidth(el){
  if(el.closest('.insight-grid'))return el.classList.contains('insight-wide')?6:3;
  if(el.classList.contains('hero')||el.classList.contains('week-panel')||el.classList.contains('year-strip'))return 6;
  const p=el.parentElement;
  if(p?.id.startsWith('month-'))return 2;
  if(p?.classList.contains('dashboard-grid'))return p.firstElementChild===el?4:2;
  if(p?.classList.contains('month-grid')||p?.classList.contains('week-grid')||p?.classList.contains('board-grid'))return 2;
  if(p?.classList.contains('cards-grid'))return 3;
  return 6;
}
function customBlockElement(b){
  const el=document.createElement('section');
  el.className='panel user-block';
  el.dataset.customBlock=b.id;
  el.innerHTML='<div class="eyebrow">Personal block</div><h2>'+esc(b.title)+'</h2>'+
    (b.type==='checklist'?'<div class="list">'+(b.items||[]).map((x,i)=>
      '<label class="check-line"><input type="checkbox" data-custom-check="'+b.id+'" data-index="'+i+'" '+(x.done?'checked':'')+'> '+esc(x.text)+'</label>').join('')+'</div>':
      '<p class="custom-note">'+esc(b.text||'')+'</p>');
  return el;
}
function renderLayouts(){
  const main=$('#main'),layout=layoutFor();
  const toggle=$('#customizeToggle');
  toggle.textContent=customizing?'Done editing':'Customize';
  toggle.setAttribute('aria-pressed',String(customizing));
  document.body.classList.toggle('layout-editing',customizing);
  if(!customizing&&!layout.enabled){blockCatalog=[];return;}
  const elements=Array.from(main.querySelectorAll('.panel,.hero')).filter(el=>!el.parentElement.closest('.panel,.hero'));
  layout.blocks.forEach(b=>{if(!elements.some(el=>el.dataset.customBlock===b.id))elements.push(customBlockElement(b));});
  const used=new Set();
  const catalog=elements.map((el,i)=>{
    let id=panelIdentity(el,i),base=id,n=1;
    while(used.has(id))id=base+'-'+(++n);
    used.add(id);
    return {id,el,label:panelLabel(el),width:defaultWidth(el),custom:!!el.dataset.customBlock};
  });
  blockCatalog=catalog;
  const ordered=[...layout.order.map(id=>catalog.find(b=>b.id===id)).filter(Boolean),...catalog.filter(b=>!layout.order.includes(b.id))];
  const grid=document.createElement('div');grid.className='custom-layout-grid';
  const first=elements.find(el=>main.contains(el));
  let anchor=first;
  while(anchor&&anchor.parentElement!==main)anchor=anchor.parentElement;
  main.insertBefore(grid,anchor||null);
  ordered.forEach((b,index)=>{
    const el=b.el,hidden=layout.hidden.includes(b.id);
    if(hidden){el.remove();return;}
    el.classList.add('arranged-block');
    if(el.parentElement?.id.startsWith('month-'))el.id=el.parentElement.id;
    el.dataset.blockId=b.id;
    el.dataset.blockWidth=String(layout.widths[b.id]||b.width);
    el.style.setProperty('--block-span',String(layout.widths[b.id]||b.width));
    const tint=layout.colors[b.id];
    if(tint){
      el.classList.add('tinted-block');el.style.setProperty('--block-tint',tint);
      if(!el.classList.contains('hero')){
        const rgb=[1,3,5].map(i=>parseInt(tint.slice(i,i+2),16));
        if(rgb[0]*.299+rgb[1]*.587+rgb[2]*.114<135)el.classList.add('dark-tint');
      }
    }
    if(layout.titles[b.id]){
      const h=el.querySelector('h2,h3');if(h)h.textContent=layout.titles[b.id];
    }
    if(customizing){
      const bar=document.createElement('div');bar.className='block-controls';
      bar.innerHTML='<button type="button" class="drag-handle" draggable="true" data-drag-block="'+esc(b.id)+'" aria-label="Drag '+esc(b.label)+'">⠿</button>'+
        '<button type="button" data-layout-action="up" data-id="'+esc(b.id)+'" aria-label="Move up">↑</button>'+
        '<button type="button" data-layout-action="down" data-id="'+esc(b.id)+'" aria-label="Move down">↓</button>'+
        '<select data-layout-width="'+esc(b.id)+'" aria-label="Block width">'+Object.entries(blockWidths).map(([v,label])=>
          '<option value="'+v+'" '+(Number(layout.widths[b.id]||b.width)===Number(v)?'selected':'')+'>'+label+'</option>').join('')+'</select>'+
        '<button type="button" data-layout-action="edit" data-id="'+esc(b.id)+'">Edit</button>'+
        '<button type="button" data-layout-action="hide" data-id="'+esc(b.id)+'">Hide</button>';
      el.prepend(bar);
    }
    grid.append(el);
  });
  main.querySelectorAll('.dashboard-grid,.cards-grid,.feature-grid,.month-grid,.week-grid,.board-grid').forEach(el=>{
    if(!el.children.length&&!el.textContent.trim())el.remove();
  });
  main.querySelectorAll('[id^="month-"]').forEach(el=>{if(!el.children.length&&!el.textContent.trim())el.remove();});
  if(customizing){
    const toolbar=document.createElement('div');toolbar.className='layout-toolbar';
    toolbar.innerHTML='<div><b>Customize this panel</b><small>Drag blocks or use the arrows. Change their width, title, or visibility.</small></div>'+
      '<div class="filter-row"><button class="button primary" data-layout-action="add">+ Add block</button>'+
      '<button class="button" data-layout-action="hidden">Hidden blocks</button><button class="button" data-layout-action="reset">Reset layout</button></div>';
    main.prepend(toolbar);
  }
}
const renderBeforeLayouts=render;
render=function(){renderBeforeLayouts();renderLayouts();};
function commitLayout(){const l=layoutFor();l.enabled=true;save();render();}
function currentOrder(){
  const l=layoutFor(),ids=blockCatalog.map(b=>b.id);
  return [...l.order.filter(id=>ids.includes(id)),...ids.filter(id=>!l.order.includes(id))];
}
function moveBlock(id,target){
  const l=layoutFor(),order=currentOrder(),from=order.indexOf(id),to=order.indexOf(target);
  if(from<0||to<0||from===to)return;
  order.splice(from,1);order.splice(to,0,id);l.order=order;commitLayout();
}
function editLayoutBlock(id){
  const l=layoutFor(),entry=blockCatalog.find(b=>b.id===id);
  if(!entry)return;
  const b=entry.custom?l.blocks.find(x=>'custom-'+x.id===id):null;
  const original=entry.el.querySelector('h2,h3')?.innerText?.replace(/\s+/g,' ').trim()||entry.label;
  let body=field('Block title','title',l.titles[id]||b?.title||original,'text','required maxlength="160"');
  body+='<label class="check-line"><input type="checkbox" name="useColor" '+(l.colors[id]?'checked':'')+'> Use a custom color</label>'+
    field('Block color','color',l.colors[id]||'#f4dfe5','color');
  if(b){
    body+='<label class="field">Block type<select name="type"><option value="note" '+(b.type==='note'?'selected':'')+'>Note</option><option value="checklist" '+(b.type==='checklist'?'selected':'')+'>Checklist</option></select></label>'+
      '<label class="field">Content<textarea name="content" maxlength="5000">'+esc(b.type==='checklist'?b.items.map(x=>x.text).join('\n'):b.text||'')+'</textarea></label>'+
      '<p class="muted">For a checklist, use one line per item.</p>';
  }
  openModal('Edit block',body,f=>{
    const title=f.get('title').trim();if(!title)return;
    if(title===original)delete l.titles[id];else l.titles[id]=title;
    if(f.get('useColor'))l.colors[id]=f.get('color');else delete l.colors[id];
    if(b){
      b.title=title;
      const content=f.get('content');
      b.type=f.get('type');
      if(b.type==='checklist'){
        const old=b.items||[];
        b.items=content.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).map(text=>({text,done:old.find(x=>x.text===text)?.done||false}));
      }else b.text=content;
    }
    commitLayout();
  },'Save',b?'<button type="button" class="button delete" data-layout-action="delete" data-id="'+esc(id)+'">Delete block</button>':'');
}
function addLayoutBlock(){
  const body=field('Block title','title','','text','required maxlength="80"')+
    '<label class="field">Block type<select name="type"><option value="note">Note</option><option value="checklist">Checklist</option></select></label>'+
    '<label class="field">Content<textarea name="content" placeholder="For a checklist, write one item per line." maxlength="5000"></textarea></label>';
  openModal('Add a block',body,f=>{
    const title=f.get('title').trim();if(!title)return;
    const type=f.get('type'),content=f.get('content'),l=layoutFor();
    l.blocks.push({id:id(),title,type,text:type==='note'?content:'',items:type==='checklist'?content.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).map(text=>({text,done:false})):[]});
    commitLayout();notify('Block added.');
  },'Add block');
}
function hiddenBlocks(){
  const l=layoutFor(),hidden=blockCatalog.filter(b=>l.hidden.includes(b.id));
  if(!hidden.length){openModal('Hidden blocks','<p class="muted">There are no hidden blocks on this panel.</p>',()=>{},'Done');return;}
  openModal('Restore blocks','<p class="muted">Choose the blocks to show again.</p><div class="list">'+hidden.map(b=>
    '<label class="check-line"><input type="checkbox" name="restore" value="'+esc(b.id)+'"> '+esc(l.titles[b.id]||b.label)+'</label>').join('')+'</div>',f=>{
      const ids=f.getAll('restore');l.hidden=l.hidden.filter(id=>!ids.includes(id));commitLayout();
    },'Restore selected');
}
$('#customizeToggle').onclick=()=>{customizing=!customizing;render();};
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-layout-action]');if(!button)return;
  const {layoutAction:a,id}=button.dataset,l=layoutFor();
  if(a==='add'){addLayoutBlock();return;}
  if(a==='hidden'){hiddenBlocks();return;}
  if(a==='edit'){editLayoutBlock(id);return;}
  if(a==='delete'){
    $('#modal').close();
    openModal('Delete this personal block?','<p class="muted">This removes the block and its contents from this panel.</p>',()=>{
      l.blocks=l.blocks.filter(b=>'custom-'+b.id!==id);
      l.order=l.order.filter(x=>x!==id);l.hidden=l.hidden.filter(x=>x!==id);
      delete l.widths[id];delete l.titles[id];delete l.colors[id];commitLayout();notify('Block deleted.');
    },'Delete block');return;
  }
  if(a==='hide'){if(!l.hidden.includes(id))l.hidden.push(id);commitLayout();return;}
  if(a==='reset'){
    openModal('Reset this layout','<p class="muted">Restore the default order, widths and titles. Your personal blocks and planner data will be kept.</p>',()=>{
      l.order=[];l.hidden=[];l.widths={};l.titles={};l.colors={};l.enabled=l.blocks.length>0;commitLayout();
      if(!l.blocks.length){l.enabled=false;save();render();}
    },'Reset layout');return;
  }
  const order=currentOrder(),i=order.indexOf(id),target=order[i+(a==='up'?-1:1)];
  if(target)moveBlock(id,target);
});
document.addEventListener('change',e=>{
  const el=e.target,d=el.dataset,l=layoutFor();
  if(d.layoutWidth){l.widths[d.layoutWidth]=Number(el.value);commitLayout();}
  if(d.customCheck){
    const b=l.blocks.find(x=>x.id===d.customCheck),item=b?.items[Number(d.index)];
    if(item){item.done=el.checked;save();}
  }
});
let draggedBlock='';
document.addEventListener('dragstart',e=>{
  const handle=e.target.closest('[data-drag-block]');if(!handle)return;
  draggedBlock=handle.dataset.dragBlock;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',draggedBlock);
});
document.addEventListener('dragover',e=>{
  if(draggedBlock&&e.target.closest('[data-block-id]')){e.preventDefault();e.dataTransfer.dropEffect='move';}
});
document.addEventListener('drop',e=>{
  const target=e.target.closest('[data-block-id]');if(!draggedBlock||!target)return;
  e.preventDefault();moveBlock(draggedBlock,target.dataset.blockId);draggedBlock='';
});
document.addEventListener('dragend',()=>{draggedBlock='';});
render();
