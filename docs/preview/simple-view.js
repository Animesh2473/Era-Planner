// A focused presentation of the same planner tools.
const simpleNavOriginal=nav;
let moreSectionsOpen=false;
let lastSidebarPage='';
const simpleOpenSections=new Set();
const simplePrimary=['today','week','goals','insights'];
const simpleGroups=[
  ['Planning',['months','board','recurring','recap']],
  ['Wellbeing',['habits','vibes','reflection','tools']],
  ['Support',['coach']]
];
function simpleNavButton(section){
  const [p,label,ic]=section;
  return '<button type="button" class="nav-link '+(page===p?'active':'')+'" data-page="'+p+'" data-sidebar-label="'+esc(label)+'" aria-label="'+esc(label)+'" '+(page===p?'aria-current="page"':'')+'>'+icon(ic)+'<span class="nav-text">'+esc(label)+'</span>'+(p==='coach'?'<span class="badge" aria-label="Guide">GUIDE</span>':'')+'</button>';
}
nav=function(){
  simpleNavOriginal();
  const root=$('#navigation');
  const activeInMore=!simplePrimary.includes(page);
  if(lastSidebarPage!==page&&activeInMore)moreSectionsOpen=true;
  lastSidebarPage=page;
  root.classList.toggle('nav-sections-open',moreSectionsOpen);
  root.innerHTML=simplePrimary.map(p=>sections.find(s=>s[0]===p)).filter(Boolean).map(simpleNavButton).join('')+
    '<button type="button" class="more-nav-toggle" aria-expanded="'+moreSectionsOpen+'">More sections <span aria-hidden="true">⌄</span></button><div class="sidebar-groups">'+
    simpleGroups.map(([label,ids])=>'<div class="simple-nav-group"><div>'+label+'</div>'+
      ids.map(p=>sections.find(s=>s[0]===p)).filter(Boolean).map(simpleNavButton).join('')+'</div>').join('')+'</div>';
};
document.addEventListener('click',e=>{
  if(e.target.closest('.more-nav-toggle')){
    moreSectionsOpen=!$('#navigation').classList.contains('nav-sections-open');
    nav();
  }
});
const simpleTodayOriginal=todayView;
todayView=function(){
  if(customizing||layoutFor('today').enabled)return simpleTodayOriginal();
  const template=document.createElement('template');
  template.innerHTML=simpleTodayOriginal();
  const content=template.content;
  const panels=Array.from(content.querySelectorAll('.panel')).filter(el=>
    !el.closest('.dashboard-grid')&&!el.classList.contains('week-panel'));
  const groups=[
    ['Wellbeing and movement','Water, mind check-in and movement tools.',['Water','My mind today','Move my body','Today’s rings']],
    ['Ideas and lists','Daily quotes, side quests, lists and brain dump.',['Side quest','Daily quote','My lists','Brain dump']],
    ['Goals and the year','Year overview and goal progress.',['Goal progress']]
  ];
  const assigned=new Set(),disclosures=[];
  function group(label,description,items){
    if(!items.length)return;
    const details=document.createElement('details');details.className='simple-disclosure';
    details.dataset.simpleSection=label;details.open=simpleOpenSections.has(label);
    details.innerHTML='<summary><span><b>'+esc(label)+'</b><small>'+esc(description)+'</small></span><i aria-hidden="true">⌄</i></summary>';
    const grid=document.createElement('div');grid.className='cards-grid simple-disclosure-grid';
    items.forEach(el=>{assigned.add(el);grid.append(el);});
    details.append(grid);disclosures.push(details);
  }
  for(const [label,description,titles] of groups){
    group(label,description,panels.filter(el=>titles.includes(el.querySelector('h2')?.textContent.trim())));
  }
  group('More planner details','Additional dashboard panels.',panels.filter(el=>!assigned.has(el)));
  content.querySelectorAll('.cards-grid,.feature-grid').forEach(el=>{if(!el.children.length)el.remove();});
  const extraArea=document.createElement('section');extraArea.className='simple-extra';
  extraArea.innerHTML='<div class="eyebrow">Explore when you need it</div><h2>More from your planner</h2>';
  disclosures.forEach(d=>extraArea.append(d));content.append(extraArea);
  const heading=content.querySelector('.page-heading');
  if(heading){
    const actions=document.createElement('div');actions.className='simple-heading-actions';
    const week=heading.querySelector('button');if(week)actions.append(week);
    const focus=document.createElement('button');focus.className='button primary';focus.type='button';
    focus.dataset.simpleFocus='';focus.textContent='Start focus';actions.prepend(focus);heading.append(actions);
  }
  return template.innerHTML;
};
document.addEventListener('click',e=>{
  if(e.target.closest('[data-simple-focus]'))setupFocus();
});
document.addEventListener('toggle',e=>{
  const el=e.target;if(!el.matches?.('[data-simple-section]')||!el.isConnected)return;
  if(el.open)simpleOpenSections.add(el.dataset.simpleSection);else simpleOpenSections.delete(el.dataset.simpleSection);
},true);
render();
