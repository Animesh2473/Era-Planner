// Extended planning tools
sections.splice(2,0,['recap','Year recap','edit']);
sections.splice(4,0,['months','Month plan','calendar'],['board','To-do board','list']);
sections.splice(sections.findIndex(s=>s[0]==='board')+1,0,['recurring','Recurring tasks','calendar']);
sections.splice(sections.findIndex(s=>s[0]==='tools'),0,['vibes','Habits & vibes','heart']);
const freshExtras=!state.extra;
state.extra ||= {};
const extra = state.extra;
extra.recap ||= {wins:'',lessons:'',leave:'',carry:'',word:'',ratings:{}};
extra.recaps ||= {'2026':extra.recap};
function recapFor(year){
  const r=extra.recaps[year]||=( {wins:'',lessons:'',leave:'',carry:'',word:'',ratings:{}} );
  r.ratings ||= {};
  return r;
}
let planningYear=date(selected).getFullYear();
const goBeforeYear=go;
go=function(p){
  if(['recap','months','vibes'].includes(p)&&!['recap','months','vibes'].includes(page))planningYear=date(selected).getFullYear();
  goBeforeYear(p);
};
const milestoneYear=m=>m.year??2027;
const yearPicker=()=>'<label class="field">Planning year<input type="number" min="1900" max="9999" data-planning-year value="'+planningYear+'"></label>';
extra.milestones ||= [];
extra.cards ||= [];
extra.affirms ||= [
  {id:id(),text:'I am allowed to take up space.',example:true},
  {id:id(),text:'Soft life, strong mind.',example:true},
  {id:id(),text:'Romanticise the small stuff.',example:true}
];
extra.moods ||= {};
extra.lists ||= {inbox:[],groceries:[],home:[],ideas:[]};
extra.move ||= {goal:3,stepGoal:7500,days:{}};
extra.waterGoal ||= 6;
extra.birthday ||= '';
extra.dump ||= '';
extra.questIndex ||= 0;
extra.questDone ||= {};
extra.questCount ||= 0;
extra.mind ||= {};
extra.water ||= {};
extra.coaches ||= {food:[],fit:[],quest:[],plan:[]};
if(freshExtras&&state.sample){
  state.goals.forEach(g=>g.example=true);
  state.habits.forEach(h=>h.example=true);
  Object.values(state.tasks).flat().forEach(t=>t.example=true);
  if(state.goals[0]){
    extra.milestones.push({id:id(),goalId:state.goals[0].id,year:date(selected).getFullYear(),month:0,text:'Choose a first small routine',done:false,example:true});
    extra.cards.push({id:id(),goalId:state.goals[0].id,text:'Write down my next step',col:'todo',example:true});
  }
}
const areas={health:'Health & wellbeing',money:'Money',work:'Career & study',people:'Relationships',mind:'Mind',joy:'Fun & travel',Growth:'Growth',Wellbeing:'Wellbeing'};
const moods=['Rough','Low','Meh','Good','Iconic'];
const moodColors=['#a99adb','#cfb9e8','#f2d77d','#eaa8b4','#c85a79'];
const months=Array.from({length:12},(_,i)=>fmt(new Date(2000,i,1),{month:'long'}));
const fxButton=(label,action,attrs='',primary=false)=>'<button type="button" class="button '+(primary?'primary':'')+'" data-fx="'+action+'" '+attrs+'>'+label+'</button>';
const fxPanel=(kicker,title,body)=>'<section class="panel"><div class="eyebrow">'+kicker+'</div><h2>'+title+'</h2>'+body+'</section>';
const fxGrid=body=>'<div class="cards-grid feature-grid">'+body+'</div>';
const areaName=a=>areas[a]||a||'Growth';
const goalById=g=>state.goals.find(x=>x.id===g);
function goalTaskStats(gid){
  let total=0,done=0;
  for(const t of Object.values(state.tasks).flat()){
    if(t.goalId===gid){total++;if(t.done)done++;}
  }
  const today=key(new Date());
  for(const s of state.recurringTasks||[]){
    const count=PlannerRecurrence.countThrough(s,today);
    if(s.goalId===gid)total+=count;
    for(const [source,o] of Object.entries(s.overrides||{})){
      if(source>today||PlannerRecurrence.indexAt(s,source)<0)continue;
      if(s.goalId===gid)total--;
      const t=PlannerRecurrence.instance(s,source);
      if(!o.skipped&&t.goalId===gid){total++;if(t.done)done++;}
    }
  }
  return {total,done};
}
function goalPercent(g){
  if(Number(g.target)>0)return Math.min(100,Math.max(0,Math.round(Number(g.current||0)/Number(g.target)*100)));
  const linked=goalTaskStats(g.id);
  if(linked.total)return Math.round(linked.done/linked.total*100);
  const steps=extra.milestones.filter(m=>m.goalId===g.id);
  return steps.length?Math.round(steps.filter(m=>m.done).length/steps.length*100):Number(g.progress)||0;
}
let monthFilter='all',listCategory='inbox',coachType='food',questCursor=0;
const listNames={inbox:'Inbox',groceries:'Groceries',home:'Home',ideas:'Ideas'};
const questPool=['Visit a bookstore and pick a random book','Take yourself on a short coffee date','Make a playlist for this week','Try a recipe you have never made','Write a note to a friend','Explore a new walking route','Make something creative for 15 minutes'];
function recapView(){
  const r=recapFor(planningYear),y=planningYear;
  const prompts=[['wins','Wins of '+y,'What are you proud of?'],['lessons','What '+y+' taught me','What would you do differently?'],['leave','Leaving it in '+y,'What would you like to leave behind?'],['carry','Bringing into '+(y+1),'What deserves more of your time?']];
  return heading('The year in review',y+' recap','Reflect on the year and set a direction for '+(y+1)+'.',fxButton('Explore goals '+icon('arrow'),'go-goals'))+yearPicker()+
  '<div class="cards-grid">'+prompts.map(([k,t,p])=>fxPanel('Reflection',t,'<label class="field"><textarea aria-label="'+t+'" data-extra-field="recap" data-key="'+k+'" placeholder="'+p+'">'+esc(r[k])+'</textarea></label>')).join('')+'</div>'+
  fxGrid(fxPanel('Six areas','Life check-in',Object.entries(areas).slice(0,6).map(([k,n])=>'<label class="range-row"><span>'+n+'</span><input type="range" min="1" max="10" value="'+(r.ratings[k]||5)+'" data-extra-field="rating" data-key="'+k+'"><output>'+(r.ratings[k]||5)+'</output></label>').join(''))+
  fxPanel('Your direction','Word of the year','<label class="field">Your word<input maxlength="24" data-extra-field="recap" data-key="word" value="'+esc(r.word)+'" placeholder="A word to guide your year"></label>'));
}
function monthsView(){
  const filters=['all',...state.goals.map(g=>g.id)].map(g=>fxButton(g==='all'?'All goals':esc(goalById(g)?.title||''),'filter-month','data-id="'+g+'"',monthFilter===g)).join('');
  const cards=months.map((m,i)=>{
    const steps=extra.milestones.filter(x=>milestoneYear(x)===planningYear&&x.month===i&&(monthFilter==='all'||x.goalId===monthFilter));
    return '<div id="month-'+i+'">'+fxPanel(planningYear+' · '+String(i+1).padStart(2,'0'),m,
      '<div class="list">'+(steps.length?steps.map(s=>'<div class="task '+(s.done?'done':'')+'"><input type="checkbox" data-fx-check="milestone" data-id="'+s.id+'" '+(s.done?'checked':'')+'><span class="task-text">'+esc(s.text)+'<small>'+esc(goalById(s.goalId)?.title||'General')+'</small></span>'+fxButton('×','remove-milestone','data-id="'+s.id+'"')+'</div>').join(''):'<p class="muted">No steps yet.</p>')+'</div>'+
      (state.goals.length?fxButton(icon('plus')+' Add step','add-milestone','data-month="'+i+'"'):'') )+'</div>';
  }).join('');
  return heading('Across the year','Month plan','Connect monthly steps to your goals.',fxButton('To-do board '+icon('arrow'),'go-board'))+yearPicker()+'<div class="filter-row">'+filters+'</div><div class="month-grid">'+cards+'</div>';
}
function boardView(){
  const cols=[['todo','To do'],['doing','Doing'],['done','Done']];
  return heading('Next actions','To-do board','Move small actions through your board.',fxButton(icon('plus')+' New card','add-card','',true))+
  '<div class="board-grid">'+cols.map(([col,label])=>{
    const cards=extra.cards.filter(c=>c.col===col);
    return fxPanel('Board',label+' · '+cards.length,'<div class="list">'+(cards.length?cards.map(c=>'<div class="entry board-card"><b>'+esc(c.text)+'</b><small class="muted">'+esc(goalById(c.goalId)?.title||'No goal')+'</small><div class="filter-row">'+
      (col==='todo'?fxButton('Start','move-card','data-id="'+c.id+'" data-to="doing"'):col==='doing'?fxButton('Back','move-card','data-id="'+c.id+'" data-to="todo"')+fxButton('Done','move-card','data-id="'+c.id+'" data-to="done"',true):fxButton('Reopen','move-card','data-id="'+c.id+'" data-to="doing"'))+
      fxButton('Remove','remove-card','data-id="'+c.id+'"')+'</div></div>').join(''):'<p class="muted">Nothing here yet.</p>')+'</div>');
  }).join('')+'</div>';
}
function recurringView(){
  const today=key(new Date()),yesterday=key(shift(date(today),-1));
  const series=state.recurringTasks||[];
  return heading('Repeat your routines','Recurring tasks','Manage schedules and their linked goals or intentions.',fxButton(icon('plus')+' New recurring task','new-recurring','',true))+
    (series.length?fxGrid(series.map(s=>{
      const count=PlannerRecurrence.countThrough(s,yesterday);
      let n=count,next=PlannerRecurrence.occurrence(s,n);
      while((!s.end||next<=s.end)&&(s.overrides?.[next]?.skipped||s.overrides?.[next]?.done)&&n<count+Object.keys(s.overrides||{}).length+1){next=PlannerRecurrence.occurrence(s,++n);}
      const ended=!!s.end&&next>s.end;
      const goal=goalById(s.goalId);
      return fxPanel('Recurring task',esc(s.title),'<p class="muted">Every '+(Number(s.interval)>1?Number(s.interval)+' ':'')+esc(({daily:'day',weekly:'week',monthly:'month',yearly:'year'})[s.frequency]||'day')+(Number(s.interval)>1?'s':'')+'</p>'+
        '<p class="muted">'+(ended?'Ended':'Next scheduled · '+esc(next))+(s.end?' · Ends '+esc(s.end):'')+'</p>'+
        '<p class="muted">'+(goal?esc((goal.kind==='intention'?'Intention · ':'Goal · ')+goal.title):'No goal or intention linked')+'</p>'+
        fxButton('Edit schedule','edit-series','data-id="'+esc(s.id)+'"'));
    }).join('')):'<div class="empty">No recurring tasks yet. Create one to repeat it on your calendar.</div>');
}
function showGoalTasks(gid){
  const g=goalById(gid);if(!g)return;
  const singles=Object.entries(state.tasks).flatMap(([day,ts])=>ts.filter(t=>t.goalId===gid).map(t=>({day,t}))).sort((a,b)=>a.day.localeCompare(b.day));
  const series=(state.recurringTasks||[]).filter(s=>s.goalId===gid||Object.values(s.overrides||{}).some(o=>o.goalId===gid&&!o.skipped));
  const body='<p class="muted">Recurring task totals include scheduled occurrences through today.</p><div class="list">'+
    singles.map(({day,t})=>'<div class="task"><span class="task-text">'+esc(t.title)+'<small>'+day+(t.done?' · Complete':'')+'</small></span>'+fxButton('Edit','linked-task','data-day="'+day+'" data-id="'+esc(t.id)+'"')+'</div>').join('')+
    series.map(s=>'<div class="task"><span class="task-text">'+esc(s.title)+'<small>Recurring · '+esc(s.frequency)+'</small></span>'+fxButton('Edit schedule','edit-series','data-id="'+esc(s.id)+'"')+'</div>').join('')+
    (singles.length||series.length?'':'<p class="muted">No linked tasks yet.</p>')+'</div>';
  openModal('Tasks · '+g.title,body,()=>{},'Close');
}
function streak(days){
  let d=date(selected),n=0;
  if(!days.includes(key(d)))d=shift(d,-1);
  while(days.includes(key(d))){n++;d=shift(d,-1)}
  return n;
}
function moodButtons(k){
  return '<div class="filter-row">'+moods.map((m,i)=>'<button type="button" class="mood-pill '+(extra.moods[k]===i+1?'chosen':'')+'" style="--m:'+moodColors[i]+'" data-fx="mood" data-id="'+k+'" data-value="'+(i+1)+'">'+m+'</button>').join('')+'</div>';
}
function vibesView(){
  const start=monday(date(selected)),days=Array.from({length:7},(_,i)=>key(shift(start,i)));
  const habitGrid='<div class="habit-grid"><span>Habit</span>'+days.map(k=>'<small>'+fmt(date(k),{weekday:'short'})+'<br>'+date(k).getDate()+'</small>').join('')+'<small>Streak</small>'+
    state.habits.map(h=>'<span>'+esc(h.title)+' <button class="inline-remove" data-fx="remove-habit" data-id="'+h.id+'" aria-label="Remove habit">×</button></span>'+
      days.map(k=>'<input type="checkbox" aria-label="'+esc(h.title)+' '+k+'" data-fx-check="habit" data-id="'+h.id+'" data-day="'+k+'" '+(h.days.includes(k)?'checked':'')+'>').join('')+'<b>'+streak(h.days)+'</b>').join('')+'</div>';
  const pixels=months.map((m,i)=>'<div class="pixel-row"><span>'+m.slice(0,3)+'</span>'+Array.from({length:31},(_,d)=>{
    const dt=new Date(planningYear,i,d+1);if(dt.getMonth()!==i)return '<i></i>';
    const k=key(dt),v=extra.moods[k]||0;
    return '<button class="pixel" title="'+k+(v?' · '+moods[v-1]:'')+'" aria-label="'+k+(v?' '+moods[v-1]:'')+'" data-fx="cycle-mood" data-id="'+k+'" style="background:'+(v?moodColors[v-1]:'')+'"></button>';
  }).join('')+'</div>').join('');
  return heading('Daily rhythms','Habits & vibes','Track habits, moods and affirmations across the year.')+
  fxGrid(fxPanel('Weekly check-in','This week’s habits',habitGrid+fxButton(icon('plus')+' Add habit','add-habit'))+
    fxPanel('Check in','Today’s mood',moodButtons(selected)+'<p class="muted">'+Object.keys(extra.moods).length+' days logged</p>'))+
  '<section class="panel feature-grid"><div class="eyebrow">'+planningYear+' mood calendar</div><h2>Year in pixels</h2>'+yearPicker()+'<p class="muted">Select a square to cycle through moods.</p><div class="pixel-scroll">'+pixels+'</div></section>'+
  '<section class="panel feature-grid"><div class="eyebrow">Your reminders</div><h2>Affirmation wall</h2><div class="filter-row">'+fxButton(icon('plus')+' Add affirmation','add-affirm')+'</div><div class="notes-grid">'+
    extra.affirms.map((a,i)=>'<div class="note-card" style="--n:'+['#f3df9f','#efc4cb','#ddd1eb'][i%3]+'"><b>'+esc(a.text)+'</b><button class="inline-remove" data-fx="remove-affirm" data-id="'+a.id+'">Remove</button></div>').join('')+'</div></section>';
}
function extendedRender(){
  const views={recap:recapView,months:monthsView,board:boardView,recurring:recurringView,vibes:vibesView};
  if(views[page]){nav();$('#main').innerHTML=views[page]();}
  else baseRender();
}
const baseRender=render;
render=extendedRender;
render();

function goalOptions(selectedId='',optional=false){
  return (optional?'<option value="">No goal</option>':'')+state.goals.map(g=>'<option value="'+g.id+'" '+(g.id===selectedId?'selected':'')+'>'+esc(g.title)+'</option>').join('');
}
function selectField(label,name,options){
  return '<label class="field">'+label+'<select name="'+name+'">'+options+'</select></label>';
}
function areaOptions(a){return Object.entries(areas).slice(0,6).map(([k,n])=>'<option value="'+k+'" '+(k===a?'selected':'')+'>'+n+'</option>').join('')}
editGoal=function(gid){
  const g=goalById(gid);
  const body='<label class="field">Type<select name="kind"><option value="goal" '+(g?.kind!=='intention'?'selected':'')+'>Goal</option><option value="intention" '+(g?.kind==='intention'?'selected':'')+'>Intention</option></select></label>'+
    field('Title','title',g?.title||'','text','required maxlength="120"')+
    selectField('Part of life','area',areaOptions(g?.area||'health'))+
    '<label class="field">Why this matters<textarea name="why">'+esc(g?.why||'')+'</textarea></label>'+
    '<div class="number-fields">'+field('So far','current',g?.current||'','number','min="0" step="any"')+
    field('Target','target',g?.target||'','number','min="0" step="any"')+field('Unit','unit',g?.unit||'','text','maxlength="20"')+'</div>';
  openModal(g?'Edit goal or intention':'New goal or intention',body,f=>{
    const title=f.get('title').trim();if(!title)return;
    const v={id:gid||id(),kind:f.get('kind'),title,area:f.get('area'),why:f.get('why').trim(),current:f.get('current'),target:f.get('target'),unit:f.get('unit'),progress:g?.progress||0};
    if(g){Object.assign(g,v);delete g.example;}else state.goals.push(v);
    save();render();notify('Goal saved.');
  },'Save goal',g?'<button type="button" class="button delete" data-remove-goal="'+gid+'">Delete</button>':'');
};
goalsView=function(){
  return heading('Your direction','Goals & intentions','Connect your goals and intentions to the tasks that support them.',btn('New goal or intention','add-goal','plus',true))+
    fxGrid(state.goals.map(g=>{
      const p=goalPercent(g),linked=goalTaskStats(g.id);
      return fxPanel(esc((g.kind==='intention'?'Intention':'Goal')+' · '+areaName(g.area)),esc(g.title),(g.why?'<p class="muted">'+esc(g.why)+'</p>':'')+
        '<div class="progress"><span style="width:'+p+'%"></span></div><div class="mini-stat"><span>'+
        (Number(g.target)>0?esc(g.current||0)+' of '+esc(g.target)+' '+esc(g.unit||''):'Monthly steps')+'</span><b>'+p+'%</b></div>'+
        '<p class="muted">Linked tasks · '+linked.done+' of '+linked.total+' complete</p>'+
        '<div class="filter-row">'+fxButton('Add linked task','goal-add-task','data-id="'+g.id+'"',true)+fxButton('View tasks','goal-tasks','data-id="'+g.id+'"')+
        '<button class="text-button" data-act="edit-goal" data-id="'+g.id+'">'+icon('edit')+' Edit</button></div>');
    }).join(''))+(state.goals.length?'':'<div class="empty">Add a goal to get started.</div>')+
    '<div class="filter-row">'+fxButton('Open month plan '+icon('arrow'),'go-months')+'</div>';
};
const plainToday=todayView;
function waterPanel(){
  const w=extra.water[selected]||0,g=extra.waterGoal;
  return fxPanel('Hydration','Water','<p class="muted">'+w+' of '+g+' glasses · '+(w*.25).toFixed(2)+' L</p>'+
    '<div class="water-drops">'+Array.from({length:Math.min(g,20)},(_,i)=>'<span class="'+(i<w?'filled':'')+'"></span>').join('')+'</div>'+
    '<div class="filter-row">'+fxButton('+ Glass','water-add','data-amount="1"',true)+fxButton('+ 0.5 L','water-add','data-amount="2"')+fxButton('Undo','water-undo')+
    fxButton('Set goal','water-goal')+'</div>');
}
function mindPanel(){
  const m=extra.mind[selected]||{energy:50,focus:50,stress:30};
  const bars=Array.from({length:14},(_,i)=>{const k=key(shift(date(selected),i-13)),v=extra.mind[k]?.energy;return '<span title="'+k+(v!=null?' · '+v+'%':'')+'" style="height:'+Math.max(5,v||0)+'%;opacity:'+(v==null?.25:1)+'"></span>'}).join('');
  return fxPanel('Mind check-in','My mind today',['energy','focus','stress'].map(k=>'<label class="range-row"><span>'+k[0].toUpperCase()+k.slice(1)+'</span><input type="range" min="0" max="100" value="'+m[k]+'" data-mind="'+k+'"><output>'+m[k]+'%</output></label>').join('')+
    '<div class="energy-chart">'+bars+'</div><small class="muted">Energy over the last 14 days</small>');
}
function movePanel(){
  const m=extra.move,day=m.days[selected]||{},start=monday(date(selected));
  const count=Array.from({length:7},(_,i)=>m.days[key(shift(start,i))]?.workout?1:0).reduce((a,b)=>a+b,0);
  return fxPanel('Movement','Move my body','<p class="muted">Goal · '+m.goal+' workouts / week · '+Number(m.stepGoal).toLocaleString()+' steps / day</p>'+
    '<div class="mini-stat"><span>Workouts this week</span><b>'+count+' of '+m.goal+'</b></div><div class="progress"><span style="width:'+Math.min(100,count/m.goal*100)+'%"></span></div>'+
    '<label class="check-line"><input type="checkbox" data-move="workout" '+(day.workout?'checked':'')+'> Workout today</label>'+
    '<label class="check-line"><input type="checkbox" data-move="stretch" '+(day.stretch?'checked':'')+'> Stretch 10 min</label>'+
    '<label class="field">Steps today<input type="number" min="0" data-move="steps" value="'+(day.steps||0)+'"></label>'+
    '<div class="timer-display" id="timerDisplay">'+timerText()+'</div><div class="filter-row">'+[5,10,15,20].map(n=>fxButton(n+' min','timer-length','data-value="'+n+'"')).join('')+
    fxButton(timerUntil?'Pause':'Start','timer-toggle','',true)+fxButton('Reset','timer-reset')+fxButton('Fitness coach','coach-fit')+fxButton('Set goals','move-goal')+'</div>');
}
function questPanel(){
  const q=questPool[extra.questIndex%questPool.length],done=extra.questDone[selected];
  return fxPanel('Small adventures','Side quest','<p class="subtitle">'+q+'</p><div class="filter-row">'+fxButton(done?'Completed ✓':'Done','quest-done','',true)+fxButton('Another one','quest-next')+fxButton('Quest coach','coach-quest')+'</div><small class="muted">'+extra.questCount+' completed</small>');
}
function listPanel(){
  const xs=extra.lists[listCategory]||[];
  return fxPanel('Keep it handy','My lists','<div class="filter-row">'+Object.entries(listNames).map(([k,n])=>fxButton(n,'list-tab','data-id="'+k+'"',listCategory===k)).join('')+'</div>'+
    '<div class="list">'+xs.map(x=>'<div class="task '+(x.done?'done':'')+'"><input type="checkbox" data-list-check="'+x.id+'" '+(x.done?'checked':'')+'><span class="task-text">'+esc(x.text)+'</span><button class="inline-remove" data-fx="list-remove" data-id="'+x.id+'">Remove</button></div>').join('')+(xs.length?'':'<p class="muted">This list is empty.</p>')+'</div>'+
    fxButton(icon('plus')+' Add to '+listNames[listCategory],'list-add'));
}
function thoughtPanel(){
  const quotes=['Small steps still move you forward.','Rest is part of the plan.','You don’t have to do it all today.','Done is better than perfect.','Your pace is still progress.','A clear next step is enough for now.','Make room for what matters to you.','Consistency can begin again today.','A little focus can make space for a lot.','Celebrate the work no one else sees.','A thoughtful pause is time well spent.'];
  const day=Math.floor(Date.UTC(date(selected).getFullYear(),date(selected).getMonth(),date(selected).getDate())/86400000);
  return fxPanel('A daily reminder','Daily quote','<p class="subtitle">“'+quotes[((day%quotes.length)+quotes.length)%quotes.length]+'”</p>');
}
function dumpPanel(){
  return fxPanel('Clear your mind','Brain dump','<label class="field">What’s on your mind?<textarea id="dumpText" placeholder="Finish the client edit by Friday, call family, plan groceries…">'+esc(extra.dump)+'</textarea></label>'+
    '<div class="filter-row">'+fxButton('Plan my week','dump-plan','',true)+fxButton('Say it aloud','dictate')+'</div>'+
    '<small class="muted">Quick log</small><div class="filter-row">'+[['Water + 2 glasses','log-water'],['Took vitamins','log-vitamins'],['Worked out','log-workout'],['Stretched 10 min','log-stretch']].map(([n,a])=>fxButton(n,a)).join('')+'</div>');
}
function yearStrip(){
  const year=date(selected).getFullYear(),word=(recapFor(year).word||'').trim();
  return '<section class="panel year-strip feature-grid"><div class="panel-head"><div><div class="eyebrow">Year overview</div><h2>'+year+(word?' · '+esc(word):'')+'</h2></div>'+fxButton('Year recap','go-recap')+'</div>'+
    '<div class="month-shortcuts">'+months.map((m,i)=>{const steps=extra.milestones.filter(s=>milestoneYear(s)===year&&s.month===i);return '<button data-fx="open-month" data-month="'+i+'">'+m.slice(0,3)+'<small>'+steps.filter(s=>s.done).length+'/'+steps.length+'</small></button>'}).join('')+'</div></section>';
}
function goalSummary(){
  return fxPanel('Your direction','Goal progress',state.goals.map(g=>'<div class="goal-summary"><div class="mini-stat"><b>'+esc(g.title)+'</b><span>'+goalPercent(g)+'%</span></div><div class="progress"><span style="width:'+goalPercent(g)+'%"></span></div></div>').join('')+
    fxButton('Manage goals','go-goals'));
}
todayView=function(){
  const items=tasksFor(selected),p=items.length?Math.round(items.filter(t=>t.done).length/items.length*100):0;
  const active=k=>tasksFor(k).some(t=>t.done)||extra.moods[k]||extra.water[k];
  let d=date(selected),st=0;if(!active(key(d)))d=shift(d,-1);while(active(key(d))){st++;d=shift(d,-1)}
  let total=0,done=0;for(let i=0;i<7;i++){const ts=tasksFor(key(shift(weekStart,i)));total+=ts.length;done+=ts.filter(t=>t.done).length}
  return plainToday()+fxGrid(
    fxPanel('Daily overview','Today’s rings','<div class="ring-summary"><div class="progress-ring" style="--p:'+p+'%"><b>'+p+'%</b></div><div><p>Streak · <b>'+st+' days</b></p><p>This week · <b>'+(total?Math.round(done/total*100):0)+'%</b></p></div></div><h3>Vibe check</h3>'+moodButtons(selected))+
    waterPanel()+mindPanel()+movePanel()+questPanel()+thoughtPanel()+listPanel())+
    '<div class="feature-grid">'+dumpPanel()+'</div>'+yearStrip()+'<div class="feature-grid">'+goalSummary()+'</div>';
};
toolsView=function(){return heading('Everyday support','Daily tools','Track your wellbeing and make space for small adventures.')+fxGrid(waterPanel()+mindPanel()+movePanel()+questPanel()+thoughtPanel()+listPanel())+'<div class="feature-grid">'+dumpPanel()+'</div>'};

weekView=function(){
  const days=Array.from({length:7},(_,i)=>key(shift(weekStart,i)));
  return heading('Plan ahead','Your week plan','Add and check off tasks for each day.',fxButton('Brain dump','show-dump'))+
    '<div class="filter-row">'+fxButton(icon('left')+' Previous','week-prev')+fxButton('Next '+icon('right'),'week-next')+'</div>'+
    '<div class="week-grid">'+days.map(k=>fxPanel(fmt(date(k),{weekday:'short'}),fmt(date(k),{month:'short',day:'numeric'}),
      tasksFor(k).map(t=>'<div class="task '+(t.done?'done':'')+'"><input type="checkbox" data-task="'+t.id+'" data-date="'+k+'" '+(t.done?'checked':'')+' aria-label="Complete '+esc(t.title)+'"><span class="task-text">'+esc(t.title)+(taskMeta(t)?'<small>'+taskMeta(t)+'</small>':'')+'</span><button class="inline-remove" data-act="edit-task" data-id="'+t.id+'" data-date="'+k+'">Edit</button></div>').join('')+
      (tasksFor(k).length?'':'<p class="muted">Free day.</p>')+fxButton(icon('plus')+' Add','add-day','data-day-key="'+k+'"'))).join('')+'</div>'+
    '<div class="feature-grid">'+dumpPanel()+'</div>';
};
const coachDetails={
  food:{name:'Food coach',desc:'Simple meals, snacks and grocery ideas.',prompts:['What should I eat for dinner?','Make a 5-day grocery list','Easy breakfast ideas']},
  fit:{name:'Fitness coach',desc:'Short, gentle workout ideas.',prompts:['Give me a 15-minute home workout','I only have 5 minutes','A stretch after sitting all day']},
  quest:{name:'Side-quest coach',desc:'Small adventures for your free time.',prompts:['Give me 3 weekend side quests','Something fun to do alone','A quest with a friend']},
  plan:{name:'Planner coach',desc:'Priorities, goals and realistic next steps.',prompts:['Help me prioritise my week','I feel overwhelmed','Break down my biggest goal']}
};
coachView=function(){
  const c=coachDetails[coachType],log=extra.coaches[coachType]||[];
  return heading('Planning support','Your coaches','Choose a coach for a focused conversation.')+
    '<div class="filter-row">'+Object.entries(coachDetails).map(([k,v])=>fxButton(v.name,'select-coach','data-id="'+k+'"',k===coachType)).join('')+'</div>'+
    fxPanel('Coach conversation',c.name,'<p class="muted">'+c.desc+'</p><div class="filter-row">'+c.prompts.map(p=>fxButton(esc(p),'coach-prompt','data-prompt="'+esc(p)+'"')).join('')+'</div>'+
      '<div class="chat-log">'+(log.length?log.map(m=>'<div class="bubble '+(m.role==='user'?'user':'coach')+'">'+esc(m.text)+'</div>').join(''):'<div class="bubble coach">What would you like help with?</div>')+'</div>'+
      '<form id="extendedCoachForm"><label class="field">Message<input name="message" required maxlength="1000" placeholder="Ask your coach…"></label><button class="button primary">Send '+icon('arrow')+'</button></form>'+
      '<p class="muted">Your selected AI provider is used when available. Change it in Settings. Built-in suggestions remain available offline.</p>');
};
function localCoach(type,message){
  const m=message.toLowerCase();
  if(type==='food')return m.includes('grocery')?'Try a flexible grocery list\n• Lentils or beans, eggs or tofu\n• Rice or oats, seasonal vegetables and fruit\n• Yogurt and spices for quick meals':'Try a balanced, simple meal\n• Pair rice or roti with dal, tofu or eggs\n• Add a vegetable you enjoy\n• Keep leftovers for an easy next meal';
  if(type==='fit')return 'A gentle '+(m.includes('5 minute')?'5':'15')+'-minute routine\n• Warm up with easy marching\n• Alternate comfortable chair sit-to-stands and standing reaches\n• Finish with slow walking and gentle stretches\nStop if anything hurts.';
  if(type==='quest')return 'Three small adventures\n• Browse a bookstore and pick a book at random\n• Take a new walking route in daylight\n• Make a playlist for a friend';
  return 'Let’s make this manageable\n• Choose the one priority that matters most\n• Break it into a 20-minute first step\n• Put that step on your week plan and leave room for rest';
}
let coachBusy=false;
async function sendCoach(message){
  message=message.trim();if(!message||coachBusy)return;
  const type=coachType,log=extra.coaches[type]||=([]);
  log.push({role:'user',text:message});save();coachBusy=true;render();
  let reply='';
  if(window.eraPreviewProtocol!=='file:'){
    try{
      const res=await fetch('/api/coach',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type,messages:log.slice(-12)})});
      const data=await res.json();if(res.ok&&typeof data.text==='string')reply=data.text;
    }catch(e){}
  }
  if(!reply)reply=localCoach(type,message)+'\n\nBuilt-in suggestion · AI provider unavailable.';
  log.push({role:'coach',text:reply});coachBusy=false;save();render();
}
document.addEventListener('submit',e=>{
  if(e.target.id==='extendedCoachForm'){e.preventDefault();sendCoach(new FormData(e.target).get('message')||'');}
});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-fx]');if(!b)return;
  const d=b.dataset;
  if(d.fx==='new-recurring'){editTask(selected,undefined,'',null,true);return;}
  if(d.fx==='goal-add-task'){editTask(selected,undefined,d.id);return;}
  if(d.fx==='goal-tasks'){showGoalTasks(d.id);return;}
  if(d.fx==='linked-task'){$('#modal').close();editTask(d.day,d.id);return;}
  if(d.fx==='edit-series'){
    const s=(state.recurringTasks||[]).find(x=>x.id===d.id);
    if(s){if($('#modal').open)$('#modal').close();editTask(s.start,undefined,'',s);}
    return;
  }
  if(d.fx==='week-prev'||d.fx==='week-next'){
    const n=d.fx==='week-prev'?-7:7;weekStart=shift(weekStart,n);selected=key(shift(date(selected),n));render();
  }
  if(d.fx==='add-day')editTask(d.dayKey);
  if(d.fx==='show-dump'){document.querySelector('#dumpText')?.scrollIntoView({behavior:'smooth'});document.querySelector('#dumpText')?.focus();}
  if(d.fx==='select-coach'){coachType=d.id;render();}
  if(d.fx==='coach-prompt')sendCoach(d.prompt);
  if(d.fx==='open-month'){
    const month=Number(d.month);planningYear=date(selected).getFullYear();monthFilter='all';go('months');
    document.querySelector('#month-'+month)?.scrollIntoView({behavior:'smooth',block:'start'});
  }
});
function clearExamples(){
  const removed=new Set(state.goals.filter(g=>g.example).map(g=>g.id));
  Object.values(state.tasks).flat().forEach(t=>{if(removed.has(t.goalId))t.goalId='';});
  (state.recurringTasks||[]).forEach(s=>{
    if(removed.has(s.goalId))s.goalId='';
    Object.values(s.overrides||{}).forEach(o=>{if(removed.has(o.goalId))o.goalId='';});
  });
  state.goals=state.goals.filter(g=>!g.example);
  state.habits=state.habits.filter(h=>!h.example);
  Object.keys(state.tasks).forEach(k=>state.tasks[k]=state.tasks[k].filter(t=>!t.example));
  extra.milestones=extra.milestones.filter(m=>!m.example);
  extra.cards=extra.cards.filter(c=>!c.example);
  extra.affirms=extra.affirms.filter(a=>!a.example);
  changeAndRender('Example items cleared.');
}
guide=function(){
  openModal('Welcome to Era Planner','<div class="welcome-art">'+icon('sparkle')+'</div><p class="subtitle">A planning space for every stage of life.</p><p class="muted">Explore your week, monthly goals, habit calendar, daily tools and coaches. Your changes are saved locally.</p><p class="muted">Example items can be cleared whenever you’re ready.</p>',()=>{},'Enter planner',
    '<button type="button" class="button" id="clearExamples">Clear examples</button>');
  $('#clearExamples').onclick=()=>{$('#modal').close();clearExamples();};
};
$('#helpButton').onclick=guide;
try{
  if(!localStorage.getItem('era-welcome-seen')){
    guide();
    localStorage.setItem('era-welcome-seen','yes');
  }
}catch(e){}

function changeAndRender(message){save();render();if(message)notify(message)}
function askText(title,label,callback,max=120){
  openModal(title,field(label,'text','','text','required maxlength="'+max+'"'),f=>{
    const text=f.get('text').trim();if(text){callback(text);changeAndRender('Saved.')}
  });
}
function dayMind(){return extra.mind[selected]||=( {energy:50,focus:50,stress:30} )}
function moveDay(){return extra.move.days[selected]||=( {} )}
function addMilestone(month){
  if(!state.goals.length)return;
  openModal('Add a monthly step',field('Step','text','','text','required maxlength="120"')+
    selectField('Goal','goal',goalOptions(monthFilter==='all'?'':monthFilter)),f=>{
      const text=f.get('text').trim();if(!text)return;
      extra.milestones.push({id:id(),text,year:planningYear,month,goalId:f.get('goal'),done:false});changeAndRender('Step added.');
    });
}
function addCard(){
  openModal('New board card',field('Next action','text','','text','required maxlength="120"')+
    selectField('Goal','goal',goalOptions('',true)),f=>{
      const text=f.get('text').trim();if(!text)return;
      extra.cards.push({id:id(),text,goalId:f.get('goal'),col:'todo'});changeAndRender('Card added.');
    });
}
function localPlan(text){
  const chunks=text.split(/\n|;|,(?=\s)/).map(s=>s.trim()).filter(Boolean);
  return chunks.slice(0,7).map((title,i)=>({day:key(shift(monday(date(selected)),i)),title:title.slice(0,120),time:''}));
}
function previewPlan(items,goals=[]){
  if(!items.length){notify('No tasks were found.');return;}
  const body='<p class="muted">Review these tasks before adding them to your week.</p><div class="list">'+items.map((t,i)=>
    '<label class="task"><input type="checkbox" name="item" value="'+i+'" checked><span class="task-text">'+esc(t.title)+'<small>'+esc(t.day)+(t.time?' · '+esc(t.time):'')+'</small></span></label>').join('')+'</div>'+
    (goals.length?'<h3 style="margin-top:16px">Suggested goals</h3>'+goals.map((g,i)=>'<label class="check-line"><input type="checkbox" name="goal" value="'+i+'">'+esc(g.title)+'</label>').join(''):'');
  openModal('Review your week',body,f=>{
    f.getAll('item').forEach(i=>{
      const t=items[Number(i)];if(!t||!/^\d{4}-\d{2}-\d{2}$/.test(t.day)||!t.title)return;
      (state.tasks[t.day]||=[]).push({id:id(),title:t.title.slice(0,120),time:t.time||'',done:false});
    });
    f.getAll('goal').forEach(i=>{const g=goals[Number(i)];if(g)state.goals.push({id:id(),title:g.title.slice(0,120),area:areas[g.area]?g.area:'joy',progress:0});});
    extra.dump='';changeAndRender('Week plan updated.');go('week');
  },'Add selected');
}
async function planDump(){
  const text=extra.dump.trim();if(!text){notify('Write a brain dump first.');return;}
  const local=localPlan(text);
  if(window.eraPreviewProtocol==='file:'){previewPlan(local);return;}
  notify('Preparing your plan…');
  try{
    const r=await fetch('/api/plan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,start:key(monday(date(selected)))})});
    const data=await r.json();
    if(!r.ok||!Array.isArray(data.items)||!data.items.length)throw Error('Unavailable');
    const items=data.items.filter(t=>typeof t.title==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(t.day)).slice(0,30);
    if(!items.length)throw Error('Empty');
    const goals=Array.isArray(data.goals)?data.goals.filter(g=>g&&typeof g.title==='string'&&g.title.trim()).slice(0,3):[];
    previewPlan(items,goals);
  }catch(e){notify('AI provider unavailable. Using a local draft.');previewPlan(local)}
}
let recognition;
function dictate(){
  const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Speech){notify('Voice input is unavailable in this browser.');return;}
  if(recognition){recognition.stop();return;}
  recognition=new Speech();recognition.lang='en-US';recognition.interimResults=false;
  recognition.onresult=e=>{
    const text=Array.from(e.results).map(r=>r[0].transcript).join(' ');
    extra.dump+=(extra.dump?' ':'')+text;save();
    document.querySelectorAll('#dumpText').forEach(el=>el.value=extra.dump);
  };
  recognition.onerror=()=>notify('Voice input could not start.');
  recognition.onend=()=>{recognition=null;};
  try{recognition.start();notify('Listening…')}catch(e){recognition=null;notify('Voice input is unavailable.')}
}
document.addEventListener('input',e=>{
  const el=e.target,d=el.dataset;
  if(el.id==='dumpText'){extra.dump=el.value;save();}
  if(d.extraField){
    if(d.extraField==='recap')recapFor(planningYear)[d.key]=el.value;
    if(d.extraField==='rating'){recapFor(planningYear).ratings[d.key]=Number(el.value);el.nextElementSibling.textContent=el.value;}
    save();
  }
  if(d.mind){dayMind()[d.mind]=Number(el.value);el.nextElementSibling.textContent=el.value+'%';save();}
  if(d.move==='steps'){moveDay().steps=Math.max(0,Number(el.value)||0);save();}
});
document.addEventListener('change',e=>{
  const el=e.target,d=el.dataset;
  if(el.hasAttribute('data-planning-year')){const y=Number(el.value);if(Number.isInteger(y)&&y>=1900&&y<=9999){planningYear=y;render();}else el.value=planningYear;}
  if(el.id==='birthday'){extra.birthday=el.value;changeAndRender();}
  if(d.move&&d.move!=='steps'){moveDay()[d.move]=el.checked;changeAndRender();}
  if(d.listCheck){const x=extra.lists[listCategory].find(v=>v.id===d.listCheck);if(x){x.done=el.checked;changeAndRender();}}
  if(d.fxCheck==='milestone'){const x=extra.milestones.find(v=>v.id===d.id);if(x){x.done=el.checked;changeAndRender();}}
  if(d.fxCheck==='habit'){const h=state.habits.find(v=>v.id===d.id);if(h){h.days=h.days.filter(k=>k!==d.day);if(el.checked)h.days.push(d.day);changeAndRender();}}
});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-fx]');
  if(!b)return;
  const d=b.dataset,act=d.fx;
  if(act.startsWith('go-')){if(['go-recap','go-months'].includes(act))planningYear=date(selected).getFullYear();go(act.slice(3));return;}
  if(act==='filter-month'){monthFilter=d.id;render();return;}
  if(act==='add-milestone'){addMilestone(Number(d.month));return;}
  if(act==='remove-milestone'){extra.milestones=extra.milestones.filter(x=>x.id!==d.id);changeAndRender();return;}
  if(act==='add-card'){addCard();return;}
  if(act==='move-card'){const c=extra.cards.find(x=>x.id===d.id);if(c)c.col=d.to;changeAndRender();return;}
  if(act==='remove-card'){extra.cards=extra.cards.filter(x=>x.id!==d.id);changeAndRender();return;}
  if(act==='remove-habit'){state.habits=state.habits.filter(x=>x.id!==d.id);changeAndRender();return;}
  if(act==='add-affirm'){askText('Add an affirmation','Your reminder',text=>extra.affirms.push({id:id(),text}),90);return;}
  if(act==='remove-affirm'){extra.affirms=extra.affirms.filter(x=>x.id!==d.id);changeAndRender();return;}
  if(act==='mood'){extra.moods[d.id]=Number(d.value);changeAndRender('Mood logged.');return;}
  if(act==='cycle-mood'){extra.moods[d.id]=((extra.moods[d.id]||0)+1)%6;if(!extra.moods[d.id])delete extra.moods[d.id];changeAndRender();return;}
  if(act==='water-add'){extra.water[selected]=(extra.water[selected]||0)+Number(d.amount);changeAndRender();return;}
  if(act==='water-undo'){extra.water[selected]=Math.max(0,(extra.water[selected]||0)-1);changeAndRender();return;}
  if(act==='water-goal'){openModal('Water goal',field('Glasses per day','goal',extra.waterGoal,'number','required min="1" max="20"'),f=>{extra.waterGoal=Number(f.get('goal'));changeAndRender();});return;}
  if(act==='move-goal'){openModal('Movement goals',field('Workouts per week','goal',extra.move.goal,'number','required min="1" max="7"')+
    field('Steps per day','steps',extra.move.stepGoal,'number','required min="1"'),f=>{extra.move.goal=Number(f.get('goal'));extra.move.stepGoal=Number(f.get('steps'));changeAndRender();});return;}
  if(act==='timer-length'){timerUntil=0;clearInterval(timerInterval);timerDuration=Number(d.value)*60;timerRemaining=timerDuration;render();return;}
  if(act==='timer-toggle'){if(timerUntil){timerRemaining=Math.max(0,Math.ceil((timerUntil-Date.now())/1000));timerUntil=0;clearInterval(timerInterval);}
    else{if(!timerRemaining)timerRemaining=timerDuration;timerUntil=Date.now()+timerRemaining*1000;clearInterval(timerInterval);timerInterval=setInterval(tickTimer,250);}render();return;}
  if(act==='timer-reset'){timerUntil=0;timerRemaining=timerDuration;clearInterval(timerInterval);render();return;}
  if(act==='quest-next'){extra.questIndex=(extra.questIndex+1)%questPool.length;changeAndRender();return;}
  if(act==='quest-done'){if(!extra.questDone[selected]){extra.questDone[selected]=true;extra.questCount++;}else{delete extra.questDone[selected];extra.questCount=Math.max(0,extra.questCount-1);}changeAndRender();return;}
  if(act==='list-tab'){listCategory=d.id;render();return;}
  if(act==='list-add'){askText('Add to '+listNames[listCategory],'Item',text=>extra.lists[listCategory].push({id:id(),text,done:false}));return;}
  if(act==='list-remove'){extra.lists[listCategory]=extra.lists[listCategory].filter(x=>x.id!==d.id);changeAndRender();return;}
  if(act==='dump-plan'){planDump();return;}
  if(act==='dictate'){dictate();return;}
  if(act.startsWith('log-')){
    if(act==='log-water')extra.water[selected]=(extra.water[selected]||0)+2;
    if(act==='log-workout')moveDay().workout=true;
    if(act==='log-stretch')moveDay().stretch=true;
    if(act==='log-vitamins')(state.tasks[selected]||=[]).push({id:id(),title:'Took vitamins',time:'',done:true});
    changeAndRender('Quick log saved.');return;
  }
  if(['coach-fit','coach-quest'].includes(act)){coachType=act.slice(6);go('coach');return;}
});
render();

