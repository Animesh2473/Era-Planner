const paths = {
  sparkle:'<path d="m12 3 1.8 5.8L20 11l-6.2 2.2L12 19l-1.8-5.8L4 11l6.2-2.2L12 3Z"/><path d="m20 2 .7 2.3L23 5l-2.3.7L20 8l-.7-2.3L17 5l2.3-.7L20 2Z"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-14 4h2m4 0h2m-8 3h2"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="2"/>',
  list:'<path d="m3 6 2 2 3-4m-5 9 2 2 3-4m-5 8 2 2 3-4m3-10h10m-10 7h10m-10 6h10"/>',
  heart:'<path d="M20.8 8.5c0 4.5-8.8 11-8.8 11s-8.8-6.5-8.8-11a4.7 4.7 0 0 1 8.8-2.3 4.7 4.7 0 0 1 8.8 2.3Z"/>',
  chat:'<path d="M21 11.5a9 9 0 0 1-9 9 10 10 0 0 1-4-.9l-5 1.2 1.2-4.7A9 9 0 1 1 21 11.5Z"/>',
  right:'<path d="m9 6 6 6-6 6"/>',left:'<path d="m15 6-6 6 6 6"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',plus:'<path d="M12 5v14M5 12h14"/>',
  leaf:'<path d="M20 3C9 3 3 8 5 15c2 7 15 5 15-12Z"/><path d="M3 21c3-7 7-11 13-14"/>',
  edit:'<path d="m4 16 12-12 4 4L8 20l-5 1 1-5Zm10-10 4 4"/>'
};
const icon = name => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">'+(paths[name]||'')+'</svg>';
const esc = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key = d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const date = s => {const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d,12)};
const shift = (d,n) => new Date(d.getFullYear(),d.getMonth(),d.getDate()+n,12);
const monday = d => shift(d,-((d.getDay()+6)%7));
const fmt = (d,opts) => d.toLocaleDateString('en-US',opts);
const id = () => Math.random().toString(36).slice(2,11);
const actual = new Date();
const initialDate = key(actual);
const STORAGE = 'era-planner-premium-v1';
function sample(){
  const tasks={}, habits=[];
  const examples=[['Set my intentions for the year','09:00'],['Take a mindful walk','12:30'],['Plan next week’s priorities','16:00']];
  tasks[initialDate]=examples.map(([title,time],i)=>({id:id(),title,time,done:i===0}));
  ['Drink enough water','Move my body','Read for 15 minutes','Evening reset'].forEach((title,i)=>habits.push({id:id(),title,days:i===0?[initialDate]:[]}));
  return {name:'My space',sample:true,tasks,habits,goals:[{id:id(),title:'Build a sustainable routine',area:'Wellbeing',progress:25},{id:id(),title:'Make time for creative work',area:'Growth',progress:10}],reflections:{},chat:[]};
}
let state=initialPlannerState()||sample();
let selected=initialDate, weekStart=monday(date(selected)), page='today', toastTimer, modalHandler;
let lastLocalDay=initialDate;
setInterval(()=>{
  const today=key(new Date());
  if(today===lastLocalDay)return;
  if(selected===lastLocalDay){
    selected=today;weekStart=monday(date(today));
    if(page==='today'&&!$('#modal').open)render();
  }
  lastLocalDay=today;
},30000);
const $ = s => document.querySelector(s);
function save(){
  state.sample=false;
  try{localStorage.setItem(STORAGE,JSON.stringify(state));}
  catch(e){if(!plannerOnline)notify('Browser storage is unavailable.');}
  queuePlannerSave(state);
  updatePlannerSaveLabel();
}
function notify(msg){$('#toast').textContent=msg;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),2600)}
const sections=[['today','Today','sparkle'],['week','Week plan','calendar'],['goals','Goals','target'],['habits','Habits','list'],['reflection','Reflection','heart'],['tools','Daily tools','leaf'],['coach','AI coach','chat']];
function nav(){
  $('#navigation').innerHTML=sections.map(([p,label,ic])=>'<button class="nav-link '+(page===p?'active':'')+'" data-page="'+p+'" '+(page===p?'aria-current="page"':'')+'>'+icon(ic)+label+(p==='coach'?'<span class="badge">GUIDE</span>':'')+'</button>').join('');
  $('#crumbPage').textContent=page==='today'?'Today':sections.find(s=>s[0]===page)[1];
  const initial=(state.name||'M').trim().charAt(0).toUpperCase()||'M';
  document.querySelectorAll('.avatar').forEach(el=>el.textContent=initial);
  $('.profile b').textContent=state.name||'My space';
  $('#saveLabel').textContent=state.sample?'Sample plan':plannerStorageLabel();
}
function art(){return `<svg class="hero-art" viewBox="0 0 360 320" aria-hidden="true">
<defs><linearGradient id="orb" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f5bd98" stop-opacity=".64"/><stop offset="1" stop-color="#d78c91" stop-opacity=".28"/></linearGradient>
<radialGradient id="halo"><stop stop-color="#ffc691" stop-opacity=".2"/><stop offset="1" stop-color="#ffc691" stop-opacity="0"/></radialGradient></defs>
<circle cx="205" cy="157" r="142" fill="url(#halo)"/>
<g fill="none" stroke="#ffe1ba" stroke-opacity=".34"><ellipse cx="204" cy="160" rx="151" ry="91" transform="rotate(-28 204 160)"/><ellipse cx="204" cy="160" rx="146" ry="91" transform="rotate(32 204 160)"/></g>
<circle cx="205" cy="153" r="81" fill="url(#orb)" stroke="#ffe3c3" stroke-opacity=".45"/>
<text x="205" y="171" fill="#fff5e8" text-anchor="middle" font-family="Manrope,Segoe UI,sans-serif" font-size="42" font-weight="800" letter-spacing="-3">’27</text>
<g stroke="#ffe8ad" stroke-width="2.3" fill="none" stroke-linecap="round" stroke-linejoin="round">
<path d="m245 99 2.5 8 8 2.5-8 2.5-2.5 8-2.5-8-8-2.5 8-2.5Z"/>
<g transform="translate(31 69) rotate(-23 23 23)"><rect width="45" height="45" rx="14" fill="#ffffff13" stroke="#ffe1ba" stroke-opacity=".4" stroke-width="1"/><path d="M33 9C17 12 11 18 14 28c4 8 20 4 19-19ZM11 35c5-9 10-15 17-19"/></g>
<g transform="translate(48 227) rotate(29 22 18)"><rect width="43" height="36" rx="12" fill="#ffffff12" stroke="#ffe1ba" stroke-opacity=".4" stroke-width="1"/><path d="M12 20c7-8 14-8 21-7-3 12-12 15-21 7Zm-2 4 16-7"/></g></g></svg>`}
function heading(kicker,title,desc,action=''){return '<div class="page-heading"><div><div class="eyebrow">'+kicker+'</div><h1>'+title+'</h1><p class="subtitle">'+desc+'</p></div>'+action+'</div>'}
function btn(label,act,ic='plus',primary=false){return '<button class="button '+(primary?'primary':'')+'" data-act="'+act+'">'+(ic?icon(ic):'')+label+'</button>'}
function tasksFor(k){return [...(state.tasks[k]||[]),...PlannerRecurrence.forDay(state.recurringTasks,k)]}
function setTaskDone(k,tid,done){
  const t=tasksFor(k).find(x=>x.id===tid);if(!t)return;
  if(t.seriesId){
    const s=state.recurringTasks.find(x=>x.id===t.seriesId);
    s.overrides||={};s.overrides[t.occurrence]||={};s.overrides[t.occurrence].done=done;
  }else t.done=done;
}
function taskMeta(t){
  const goal=state.goals.find(g=>g.id===t.goalId);
  return [t.time,goal?(goal.kind==='intention'?'Intention':'Goal')+' · '+goal.title:'',t.seriesId?'Recurring':''].filter(Boolean).map(esc).join(' · ');
}
function taskGoalOptions(gid=''){
  return '<option value="">No goal or intention</option>'+state.goals.map(g=>'<option value="'+esc(g.id)+'" '+(g.id===gid?'selected':'')+'>'+esc((g.kind==='intention'?'Intention · ':'Goal · ')+g.title)+'</option>').join('');
}
function taskList(k){
  const items=tasksFor(k);
  return items.length?'<div class="list">'+items.map(t=>'<div class="task '+(t.done?'done':'')+'"><input type="checkbox" aria-label="Complete '+esc(t.title)+'" data-task="'+t.id+'" data-date="'+k+'" '+(t.done?'checked':'')+'><div class="task-text">'+esc(t.title)+(taskMeta(t)?'<small>'+taskMeta(t)+'</small>':'')+'</div><button class="icon-button" data-act="edit-task" data-id="'+t.id+'" data-date="'+k+'" aria-label="Edit task">'+icon('edit')+'</button></div>').join('')+'</div>':'<div class="empty">A clear page. Add a task when you’re ready.</div>';
}
function habitList(k){
  return state.habits.length?'<div class="list">'+state.habits.map(h=>'<div class="habit-row"><input type="checkbox" data-habit="'+h.id+'" data-date="'+k+'" aria-label="Complete '+esc(h.title)+'" '+(h.days.includes(k)?'checked':'')+'><div class="task-text">'+esc(h.title)+'</div><button class="icon-button" data-act="edit-habit" data-id="'+h.id+'" aria-label="Edit habit">'+icon('edit')+'</button></div>').join('')+'</div>':'<div class="empty">Add a daily ritual to begin.</div>';
}
function weekPanel(){
  const end=shift(weekStart,6);
  const range=fmt(weekStart,{month:'short',day:'numeric'})+' – '+fmt(end,{month:'short',day:'numeric'});
  return '<section class="panel week-panel"><div class="panel-head"><div><div class="eyebrow">Your week at a glance</div><h2>'+range+'</h2></div><div class="arrows"><button class="icon-button" data-act="prev" aria-label="Previous week">'+icon('left')+'</button><button class="icon-button" data-act="next" aria-label="Next week">'+icon('right')+'</button></div></div><div class="week-days">'+Array.from({length:7},(_,i)=>{const d=shift(weekStart,i),k=key(d);return '<button class="day-button '+(k===selected?'selected':'')+'" data-day="'+k+'" aria-pressed="'+(k===selected)+'"><span class="dow">'+fmt(d,{weekday:'short'})+'</span><strong>'+String(d.getDate()).padStart(2,'0')+'</strong><span class="month">'+fmt(d,{month:'short'})+'</span><i class="day-dot" style="opacity:'+(tasksFor(k).length?1:.25)+'"></i></button>'}).join('')+'</div></section>';
}
function todayView(){
  const done=state.habits.filter(h=>h.days.includes(selected)).length,total=state.habits.length,pct=total?Math.round(done/total*100):0;
  return '<div class="page-heading"><div><div class="eyebrow date-line">'+fmt(date(selected),{weekday:'long',month:'long',day:'numeric',year:'numeric'})+'</div><h1>My daily planner</h1><p class="subtitle">Make space for your priorities, habits and wellbeing.</p></div>'+btn('View my week','open-week','calendar')+'</div>'+
  weekPanel()+'<div class="dashboard-grid"><section class="panel"><div class="panel-head"><div><div class="eyebrow">Today, with room to breathe</div><h2>Your day plan</h2></div></div>'+taskList(selected)+'<button class="text-button" data-act="add-task">'+icon('plus')+' Add a task</button></section>'+
  '<section class="panel"><div class="panel-head"><div><div class="eyebrow">Little things, often</div><h2>My daily rituals</h2></div><button class="icon-button" data-page="habits" aria-label="Open habits">'+icon('arrow')+'</button></div><div class="progress"><span style="width:'+pct+'%"></span></div><div class="mini-stat"><span>Rituals complete</span><b>'+done+' of '+total+'</b></div><div style="height:14px"></div>'+habitList(selected)+'</section></div>';
}
function weekView(){return heading('Plan ahead','Your week plan','A flexible view of the days ahead.',btn('Back to today','open-today','left'))+weekPanel()+'<section class="panel" style="margin-top:20px"><div class="panel-head"><div><div class="eyebrow">Selected day</div><h2>'+fmt(date(selected),{weekday:'long',month:'long',day:'numeric'})+'</h2></div>'+btn('Add task','add-task')+'</div>'+taskList(selected)+'</section><section class="panel" style="margin-top:20px"><div class="eyebrow">Clear your mind</div><h2>Brain dump</h2><p class="muted">Write one thought per line. Turn each line into a task on the selected day.</p><form id="dumpForm"><label class="field">Your thoughts<textarea name="thoughts" required placeholder="What needs your attention?"></textarea></label><button class="button primary">Add to selected day</button></form></section>'}
function goalsView(){return heading('Your direction','Goals & intentions','Choose what matters and track your progress.',btn('New goal','add-goal','plus',true))+'<div class="cards-grid">'+(state.goals.length?state.goals.map(g=>'<section class="panel"><div class="panel-head"><div><div class="eyebrow">'+esc(g.area)+'</div><h2>'+esc(g.title)+'</h2></div><button class="icon-button" data-act="edit-goal" data-id="'+g.id+'" aria-label="Edit goal">'+icon('edit')+'</button></div><div class="progress"><span style="width:'+g.progress+'%"></span></div><div class="mini-stat"><span>Progress</span><b>'+g.progress+'%</b></div></section>').join(''):'<div class="empty">Add your first goal to get started.</div>')+'</div>'}
function habitsView(){return heading('Daily practice','Your habits','Build a rhythm through small, repeatable actions.',btn('New habit','add-habit','plus',true))+'<section class="panel"><div class="panel-head"><div><div class="eyebrow">Ritual checklist</div><h2>'+fmt(date(selected),{month:'long',day:'numeric'})+'</h2></div></div><label class="field">Check-in date<input type="date" id="habitDate" value="'+selected+'"></label>'+habitList(selected)+'</section>'}
function reflectionView(){const r=state.reflections[selected]||{};return heading('Pause & reflect','Your reflection','A quiet space to notice how you feel.')+'<section class="panel"><form id="reflectionForm"><label class="field">Date<input type="date" name="date" id="reflectionDate" value="'+selected+'" required></label><label class="field">How are you feeling?<select name="mood"><option value="">Choose a mood</option>'+['Low','Tired','Okay','Good','Great'].map(m=>'<option '+(r.mood===m?'selected':'')+'>'+m+'</option>').join('')+'</select></label><label class="field">What would you like to remember?<textarea name="note" placeholder="A win, a thought, a moment…">'+esc(r.note||'')+'</textarea></label><button class="button primary" type="submit">Save reflection</button></form></section>'}
function coachView(){return heading('Planning guide','Your planning coach','Explore guided prompts to turn a big idea into a manageable next step.')+'<section class="panel"><p class="muted">This guide uses built-in suggestions and runs locally. It does not connect to an AI service.</p><div class="chat-log">'+(state.chat.length?state.chat.map(m=>'<div class="bubble '+(m.role==='user'?'user':'coach')+'">'+esc(m.text)+'</div>').join(''):'<div class="bubble coach">What would you like to work on? Try “Plan my week” or “Break down a goal”.</div>')+'</div><form id="coachForm"><label class="field">Your message<input name="message" required maxlength="500" placeholder="What’s on your mind?"></label><button class="button primary" type="submit">Get guidance '+icon('arrow')+'</button></form></section>'}
let timerUntil=0,timerDuration=20*60,timerRemaining=20*60,timerInterval;
const quests=['Take a short walk without your phone','Make a playlist for your week','Try a new recipe','Write a note to someone you appreciate','Spend 15 minutes on a creative project'];
function timerText(){const seconds=timerUntil?Math.max(0,Math.ceil((timerUntil-Date.now())/1000)):timerRemaining;return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0')}
function checkin(){state.checkins||={};return state.checkins[selected]||=( {} )}
function tickTimer(){
  if(!timerUntil)return;
  if(Date.now()>=timerUntil){timerUntil=0;timerRemaining=0;clearInterval(timerInterval);notify('Workout timer complete.');if(page==='tools')render();}
  else if($('#timerDisplay'))$('#timerDisplay').textContent=timerText();
}
function toolsView(){
  const check=(state.checkins||{})[selected]||{},lists=state.quickList||[];
  const quest=quests[Math.floor(date(selected).getTime()/86400000)%quests.length];
  return heading('Everyday support','Daily tools','A few practical tools for your daily rhythm.')+'<div class="cards-grid">'+
  '<section class="panel"><div class="eyebrow">Check in</div><h2>Wellbeing</h2><p class="muted">'+fmt(date(selected),{month:'long',day:'numeric'})+'</p><label class="field">Mood<select id="toolMood"><option value="">Choose a mood</option>'+['Low','Tired','Okay','Good','Great'].map(m=>'<option '+(check.mood===m?'selected':'')+'>'+m+'</option>').join('')+'</select></label><label class="field">Energy <input id="toolEnergy" type="range" min="0" max="10" value="'+(check.energy??5)+'"></label><div class="panel-head"><b>Water · '+(check.water||0)+' glasses</b><button class="button" data-act="water">'+icon('plus')+' Glass</button></div></section>'+
  '<section class="panel"><div class="eyebrow">Move at your pace</div><h2>Workout timer</h2><div class="timer-display" id="timerDisplay">'+timerText()+'</div><label class="field">Duration<select id="timerMinutes" '+(timerUntil?'disabled':'')+'>'+[5,10,15,20,30,45,60].map(n=>'<option value="'+n+'" '+(n*60===timerDuration?'selected':'')+'>'+n+' minutes</option>').join('')+'</select></label><div class="arrows">'+btn(timerUntil?'Pause':'Start','timer-toggle','')+btn('Reset','timer-reset','')+'</div></section>'+
  '<section class="panel"><div class="eyebrow">A little adventure</div><h2>Side quest</h2><p class="subtitle" style="margin:14px 0">'+esc(quest)+'</p><button class="button" data-act="quest">'+(check.quest?'Completed ✓':'Mark complete')+'</button></section>'+
  '<section class="panel"><div class="eyebrow">Keep it handy</div><h2>Quick list</h2><div class="list" style="margin:12px 0">'+lists.map(l=>'<div class="task '+(l.done?'done':'')+'"><input type="checkbox" data-quick="'+l.id+'" '+(l.done?'checked':'')+' aria-label="Complete '+esc(l.title)+'"><span class="task-text">'+esc(l.title)+'</span><button class="icon-button" data-remove-quick="'+l.id+'" aria-label="Remove item">×</button></div>').join('')+'</div><form id="quickForm"><label class="field">New item<input name="title" required maxlength="120"></label><button class="button">Add item</button></form></section></div>';
}
function render(){
  nav();$('#main').innerHTML=({today:todayView,week:weekView,goals:goalsView,habits:habitsView,reflection:reflectionView,tools:toolsView,coach:coachView}[page])();
}
function go(p){if(p==='today'){selected=key(new Date());weekStart=monday(date(selected));}page=p;history.replaceState(null,'','#'+p);render();window.scrollTo({top:0,behavior:'auto'})}
function openModal(title,body,handler,action='Save',extra=''){
  $('#modalTitle').textContent=title;$('#modalBody').innerHTML=body;
  $('#modalActions').innerHTML=extra+'<button type="submit" class="button primary">'+action+'</button>';
  modalHandler=handler;$('#modal').showModal();
}
function field(label,name,value='',type='text',extra=''){return '<label class="field">'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>'}
function editTask(k,tid,defaultGoal='',seriesOverride=null,repeatDefault=false){
  const t=seriesOverride?{...PlannerRecurrence.instance(seriesOverride,seriesOverride.start),title:seriesOverride.title,time:seriesOverride.time,goalId:seriesOverride.goalId}:tasksFor(k).find(x=>x.id===tid);
  const series=seriesOverride||(t?.seriesId?state.recurringTasks.find(s=>s.id===t.seriesId):null);
  const scope=series?'<label class="field">Apply changes to<select name="scope"><option value="one" '+(seriesOverride?'disabled':'selected')+'>This occurrence</option><option value="all" '+(seriesOverride?'selected':'')+'>Entire series</option></select></label>':'';
  const repeat='<div id="repeatSchedule"><label class="field">Repeat<select name="frequency">'+
    (series?'':'<option value="none">Does not repeat</option>')+
    ['daily','weekly','monthly','yearly'].map(v=>'<option value="'+v+'" '+(series?.frequency===v||(!series&&repeatDefault&&v==='daily')?'selected':'')+'>'+v[0].toUpperCase()+v.slice(1)+'</option>').join('')+
    '</select></label><div id="repeatDetails">'+field('Repeat every (interval)','interval',series?.interval||1,'number','min="1" max="365" step="1"')+
    field('End date (optional)','end',series?.end||'','date')+'<p class="muted">Monthly and yearly repeats use the last valid day when needed.</p></div></div>';
  const body=scope+field('Task','title',t?.title||'','text','required maxlength="120"')+
    field('Date','date',k,'date','required')+field('Time (optional)','time',t?.time||'','time')+
    '<label class="field">Connect to a goal or intention<select name="goalId">'+taskGoalOptions(t?.goalId||defaultGoal)+'</select></label>'+repeat;
  const remove=series?(seriesOverride?'':'<button type="button" class="button delete" data-remove-repeat="'+esc(series.id)+'" data-source="'+t.occurrence+'">Skip occurrence</button>')+
    '<button type="button" class="button delete" data-remove-series="'+esc(series.id)+'">Delete series</button>':
    t?'<button type="button" class="button delete" data-remove-task="'+tid+'" data-date="'+k+'">Delete</button>':'';
  openModal(t?'Edit task':'Add a task',body,f=>{
    const title=f.get('title').trim(),dest=f.get('date'),time=f.get('time'),goalId=f.get('goalId')||'';
    if(!title||!dest)return;
    if(series&&f.get('scope')==='one'){
      series.overrides||={};series.overrides[t.occurrence]={...series.overrides[t.occurrence],title,time,goalId,date:dest,done:t.done};
    }else{
      const frequency=f.get('frequency'),interval=Number(f.get('interval'))||1,end=f.get('end')||'';
      if(frequency!=='none'&&end&&end<dest){notify('The repeat end date must follow the start date.');return false;}
      if(series){
        const old={...series},next={...series,title,time,goalId,start:dest,frequency,interval,end};
        next.overrides={};
        for(const [source,o] of Object.entries(old.overrides||{})){
          if(PlannerRecurrence.indexAt(next,source)>=0){
            const previous=PlannerRecurrence.instance(old,source);
            next.overrides[source]=o.done?{...o,title:previous.title,time:previous.time,goalId:previous.goalId}:o;
          }else if(!o.skipped&&(o.done||o.title!==undefined||o.date)){
            const previous=PlannerRecurrence.instance(old,source);
            (state.tasks[previous.date]||=[]).push({id:id(),title:previous.title,time:previous.time,goalId:previous.goalId,done:previous.done});
          }
        }
        Object.assign(series,next);
      }else{
        if(t)state.tasks[k]=(state.tasks[k]||[]).filter(x=>x.id!==tid);
        if(frequency&&frequency!=='none'){
          state.recurringTasks||=[];state.recurringTasks.push({id:tid||id(),title,time,goalId,start:dest,frequency,interval,end,
            overrides:t?.done?{[dest]:{done:true}}:{}});
        }else (state.tasks[dest]||=[]).push({id:tid||id(),title,time,goalId,done:t?.done||false});
      }
    }
    selected=dest;weekStart=monday(date(dest));save();render();notify('Task saved.');
  },'Save task',remove);
  const form=$('#modalForm'),frequency=form.elements.frequency,scopeInput=form.elements.scope;
  function syncRepeat(){
    const single=!!series&&scopeInput.value==='one';
    $('#repeatSchedule').hidden=single;
    $('#repeatDetails').hidden=frequency.value==='none';
    for(const el of $('#repeatSchedule').querySelectorAll('input,select'))el.disabled=single||(frequency.value==='none'&&el!==frequency);
  }
  frequency.onchange=syncRepeat;
  if(scopeInput)scopeInput.onchange=()=>{
    const all=scopeInput.value==='all',v=all?series:t;
    form.elements.title.value=v.title;form.elements.time.value=v.time||'';
    form.elements.goalId.value=v.goalId||'';form.elements.date.value=all?series.start:k;syncRepeat();
  };
  syncRepeat();
}
function editHabit(hid){
  const h=state.habits.find(x=>x.id===hid);
  openModal(h?'Edit habit':'New habit',field('Habit name','title',h?.title||'','text','required maxlength="100"'),f=>{
    const title=f.get('title').trim();if(!title)return;
    if(h){h.title=title;delete h.example;}else state.habits.push({id:id(),title,days:[]});
    save();render();notify('Habit saved.');
  },'Save habit',h?'<button type="button" class="button delete" data-remove-habit="'+hid+'">Delete</button>':'');
}
function editGoal(gid){
  const g=state.goals.find(x=>x.id===gid);
  openModal(g?'Edit goal':'New goal',field('Goal','title',g?.title||'','text','required maxlength="120"')+field('Area','area',g?.area||'Growth','text','required maxlength="40"')+field('Progress (%)','progress',g?.progress??0,'number','min="0" max="100" required'),f=>{
    const title=f.get('title').trim();if(!title)return;
    const value={id:gid||id(),title,area:f.get('area').trim(),progress:Number(f.get('progress'))};
    if(g)Object.assign(g,value);else state.goals.push(value);
    save();render();notify('Goal saved.');
  },'Save goal',g?'<button type="button" class="button delete" data-remove-goal="'+gid+'">Delete</button>':'');
}
function profile(){
  openModal('Your space',field('Space name','name',state.name,'text','required maxlength="30"')+'<p class="muted">Your planner is saved in this browser.</p>',f=>{state.name=f.get('name').trim()||'My space';save();render();notify('Profile saved.')});
}
function guide(){
  openModal('Welcome to Era Planner','<p class="muted">Your personal space for planning 2027. Choose a day, add tasks, set goals, and check off daily rituals. Your changes stay in this browser.</p><p class="muted" style="margin-top:12px">The initial plan contains examples you can edit or delete. Use the planning guide for locally generated prompts.</p>',()=>{},'Got it');
}
$('#modalForm').addEventListener('submit',e=>{e.preventDefault();const f=new FormData(e.currentTarget);if(modalHandler&&modalHandler(f)===false)return;$('#modal').close();modalHandler=null;});
$('#closeModal').onclick=()=>$('#modal').close();
$('#helpButton').onclick=guide;$('#profileButton').onclick=profile;$('#topProfile').onclick=profile;
$('#reminderIcon').innerHTML=icon('sparkle');$('#crumbArrow').innerHTML=icon('right');
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  const d=b.dataset;
  if(d.removeRepeat){
    const s=state.recurringTasks?.find(x=>x.id===d.removeRepeat);
    if(s){s.overrides||={};s.overrides[d.source]={...s.overrides[d.source],skipped:true};save();render();notify('Occurrence skipped.');}
    $('#modal').close();return;
  }
  if(d.removeSeries){
    if(!confirm('Delete this entire recurring series, including its recorded occurrences?'))return;
    state.recurringTasks=(state.recurringTasks||[]).filter(s=>s.id!==d.removeSeries);
    $('#modal').close();save();render();notify('Recurring series deleted.');return;
  }
  if(d.removeTask){state.tasks[d.date]=(state.tasks[d.date]||[]).filter(t=>t.id!==d.removeTask);$('#modal').close();save();render();notify('Task deleted.');return}
  if(d.removeHabit){state.habits=state.habits.filter(h=>h.id!==d.removeHabit);$('#modal').close();save();render();notify('Habit deleted.');return}
  if(d.removeGoal){
    state.goals=state.goals.filter(g=>g.id!==d.removeGoal);
    Object.values(state.tasks).flat().forEach(t=>{if(t.goalId===d.removeGoal)t.goalId='';});
    (state.recurringTasks||[]).forEach(s=>{
      if(s.goalId===d.removeGoal)s.goalId='';
      Object.values(s.overrides||[]).forEach(o=>{if(o.goalId===d.removeGoal)o.goalId='';});
    });
    if(state.extra){state.extra.milestones=state.extra.milestones.filter(m=>m.goalId!==d.removeGoal);state.extra.cards.forEach(c=>{if(c.goalId===d.removeGoal)c.goalId='';});}
    $('#modal').close();save();render();notify('Goal deleted.');return;
  }
  if(d.removeQuick){state.quickList=(state.quickList||[]).filter(l=>l.id!==d.removeQuick);save();render();return}
  if(d.page){go(d.page);return}
  if(d.day){selected=d.day;render();return}
  switch(d.act){
    case 'prev':case 'next':{const n=d.act==='prev'?-7:7;weekStart=shift(weekStart,n);selected=key(shift(date(selected),n));render();break}
    case 'open-week':go('week');break;
  case 'open-today':selected=key(new Date());weekStart=monday(date(selected));go('today');break;
    case 'intentions':go('goals');break;
    case 'add-task':editTask(selected);break;
    case 'edit-task':editTask(d.date,d.id);break;
    case 'add-habit':editHabit();break;
    case 'edit-habit':editHabit(d.id);break;
    case 'add-goal':editGoal();break;
    case 'edit-goal':editGoal(d.id);break;
    case 'water':checkin().water=(checkin().water||0)+1;save();render();break;
    case 'quest':checkin().quest=!checkin().quest;save();render();break;
    case 'timer-toggle':
      if(timerUntil){timerRemaining=Math.max(0,Math.ceil((timerUntil-Date.now())/1000));timerUntil=0;clearInterval(timerInterval);}
      else{if(!timerRemaining)timerRemaining=timerDuration;timerUntil=Date.now()+timerRemaining*1000;clearInterval(timerInterval);timerInterval=setInterval(tickTimer,250);}
      render();break;
    case 'timer-reset':timerUntil=0;timerRemaining=timerDuration;clearInterval(timerInterval);render();break;
  }
});
document.addEventListener('change',e=>{
  const el=e.target,d=el.dataset;
  if(d.task){setTaskDone(d.date,d.task,el.checked);save();render()}
  if(d.habit){const h=state.habits.find(x=>x.id===d.habit);if(h){h.days=h.days.filter(k=>k!==d.date);if(el.checked)h.days.push(d.date);save();render()}}
  if(d.quick){const l=(state.quickList||[]).find(x=>x.id===d.quick);if(l){l.done=el.checked;save();render()}}
  if(el.id==='toolMood'){checkin().mood=el.value;save()}
  if(el.id==='toolEnergy'){checkin().energy=Number(el.value);save()}
  if(el.id==='timerMinutes'){timerDuration=Number(el.value)*60;timerRemaining=timerDuration;render()}
  if(el.id==='habitDate'||el.id==='reflectionDate'){if(el.value){selected=el.value;weekStart=monday(date(selected));render()}}
});
document.addEventListener('submit',e=>{
  if(e.target.id==='dumpForm'){
    e.preventDefault();const lines=new FormData(e.target).get('thoughts').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(!lines.length)return;
    (state.tasks[selected]||=[]).push(...lines.map(title=>({id:id(),title:title.slice(0,120),time:'',done:false})));
    save();render();notify('Thoughts added to the selected day.');return;
  }
  if(e.target.id==='quickForm'){
    e.preventDefault();const title=new FormData(e.target).get('title').trim();if(!title)return;
    (state.quickList||=[]).push({id:id(),title,done:false});save();render();return;
  }
  if(e.target.id==='reflectionForm'){
    e.preventDefault();const f=new FormData(e.target);state.reflections[f.get('date')]={mood:f.get('mood'),note:f.get('note')};save();notify('Reflection saved.');
  }
  if(e.target.id==='coachForm'){
    e.preventDefault();const message=new FormData(e.target).get('message').trim();if(!message)return;
    const lower=message.toLowerCase();
    const reply=lower.includes('week')?'Start by choosing three priorities for the week. Give each one a day, then add one small task to that day in Week plan.':lower.includes('goal')?'Write your goal in one sentence. Choose a first step you can finish in 20 minutes, and set a progress milestone in Goals.':lower.includes('habit')?'Pick one action small enough to repeat daily. Attach it to an existing routine, then track it in Habits.':'Choose the one thing that would make today feel worthwhile. Break it into a small action and add it to your day plan. You can also ask about a week, goal, or habit.';
    state.chat.push({role:'user',text:message},{role:'coach',text:reply});save();render();
  }
});
const hash=location.hash.slice(1);if(sections.some(s=>s[0]===hash))page=hash;
window.addEventListener('hashchange',()=>{const p=location.hash.slice(1);if(sections.some(s=>s[0]===p)){page=p;render()}});
render();
