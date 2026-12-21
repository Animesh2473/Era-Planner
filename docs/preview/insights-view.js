// Focus insights are calculated from locally recorded camera sessions.
sections.splice(sections.findIndex(s=>s[0]==='coach'),0,['insights','Focus insights','target']);
let insightRange='hour',insightDay=key(new Date()),insightData=null,insightKey='',insightLoading='',insightError='',insightFetched=0;
let coachGoal='',coachPeriod='',coachMood='unknown',coachTask='',adaptiveData=null,adaptiveKey='',adaptiveBusy='',adaptiveError='',adaptiveText='';
const adaptivePeriods={morning:'Morning',afternoon:'Afternoon',evening:'Evening',night:'Night'};
function adaptiveRequest(route,body){
  return fetch('/api/focus/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(async r=>{
    const d=await r.json();if(!r.ok)throw Error(d.error||'Could not update the focus plan.');return d;
  });
}
function adaptiveContext(){return {goalId:coachGoal,period:coachPeriod,mood:coachMood,task:coachTask};}
function adaptiveCacheKey(){return JSON.stringify(adaptiveContext());}
function goalChart(data){
  const goals=data.goals||[];
  if(!goals.length)return '<p class="muted">Start a camera-assisted task linked to a goal to see its focus history.</p>';
  const periodLabel=k=>insightRange==='hour'?String(k).padStart(2,'0')+':00':insightRange==='month'?new Date(2020,k-1,1).toLocaleDateString(undefined,{month:'short'}):String(k);
  return goals.map(g=>{
    const slots=new Map(g.slots.map(s=>[s.key,s]));
    const keys=insightSlots(data).map((_,i)=>insightRange==='hour'?i:insightRange==='year'?data.slots[i]?.key:i+1);
    return '<div class="goal-chart"><div class="mini-stat"><b>'+esc(g.title)+'</b><span>'+focusNumber(g.average)+' · '+g.completed+'/'+g.sessions+' sessions completed</span></div>'+
      '<div class="insight-chart" role="img" aria-label="Focus over time for '+esc(g.title)+'">'+keys.map(k=>{
        const s=slots.get(k);
        return '<div class="insight-column" title="'+esc(periodLabel(k)+' · '+(s?focusNumber(s.average):'No measurements'))+'"><span class="insight-bar-track">'+
          '<span class="insight-bar" style="height:'+Math.max(0,Math.min(100,s?.average||0))+'%"></span></span><small>'+esc(periodLabel(k))+'</small></div>';
      }).join('')+'</div></div>';
  }).join('');
}
function adaptivePanel(){
  const k=adaptiveCacheKey(),data=k===adaptiveKey?adaptiveData:null;
  const goalOptions='<option value="">All goals</option>'+(data?.goals||state.goals||[]).map(g=>'<option value="'+esc(g.id)+'" '+(g.id===coachGoal?'selected':'')+'>'+esc(g.title)+'</option>').join('');
  let body='<div class="filter-row"><label class="field">Goal<select id="adaptiveGoal">'+goalOptions+'</select></label>'+
    '<label class="field">Time of day<select id="adaptivePeriod"><option value="">Current time</option>'+Object.entries(adaptivePeriods).map(([v,l])=>'<option value="'+v+'" '+(v===coachPeriod?'selected':'')+'>'+l+'</option>').join('')+'</select></label>'+
    '<label class="field">How are you feeling?<select id="adaptiveMood">'+['unknown','neutral','happy','sad','angry','fear','disgust','surprise','tired'].map(v=>'<option value="'+v+'" '+(v===coachMood?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>'+
    '<label class="field">Task (optional)<input id="adaptiveTask" maxlength="160" value="'+esc(coachTask)+'"></label>'+
    '<button class="button" data-adaptive-refresh>Update plan</button></div>';
  if(!data)return body+'<p class="muted">'+esc(adaptiveError||'Preparing your plan…')+'</p>';
  const p=data.plan,analysis=data.analysis,s=p.suggestion;
  body+='<p class="muted">'+analysis.measuredSessions+' measured sessions · '+analysis.completed+' completed'+
    (analysis.bestPeriod?' · Higher observed focus in '+esc(analysis.bestPeriod):' · More sessions needed for a time pattern')+'</p>';
  if(s)body+='<div class="focus-tip"><b>'+esc(s.title)+'</b><p>'+esc(s.instruction)+'</p>'+
    '<p class="muted">'+(s.measured?s.measured+' measured trials · '+(s.averageChange>=0?'+':'')+Math.round(s.averageChange)+' points average change':'Starting suggestion · no measured trials for this context yet')+'</p>'+
    '<div class="filter-row"><button class="button primary" data-plan-tried> I tried this</button><button class="button" data-plan-skip>Skip and suggest another</button></div></div>';
  body+='<h3>Suggested routine</h3><ol>'+p.routine.map(step=>'<li>'+esc(step)+'</li>').join('')+'</ol>'+
    (p.alternatives.length?'<p class="muted">Other options · '+p.alternatives.map(a=>esc(a.title)).join(' · ')+'</p>':'')+
    '<button class="button" data-adaptive-wording>Generate a personalized AI plan</button>'+
    (Array.isArray(adaptiveText)?'<ol>'+adaptiveText.map(step=>'<li>'+esc(step)+'</li>').join('')+'</ol>':'')+
    '<p class="muted">Generating an AI plan sends the selected context and aggregate patterns to your configured provider. Camera frames stay local.</p>'+
    '<details class="insight-context"><summary>Research behind starting suggestions</summary>'+p.sources.map(s=>'<p><a href="'+esc(s.url)+'" target="_blank" rel="noopener noreferrer">'+esc(s.title)+'</a></p>').join('')+'</details>';
  return body;
}
async function loadAdaptive(){
  const k=adaptiveCacheKey();if(adaptiveBusy===k)return;
  adaptiveBusy=k;adaptiveError='';
  try{const d=await adaptiveRequest('coach-plan',adaptiveContext());if(k===adaptiveCacheKey()){adaptiveData=d;adaptiveKey=k;}}
  catch(e){if(k===adaptiveCacheKey())adaptiveError=e.message;}
  finally{if(adaptiveBusy===k)adaptiveBusy='';if(page==='insights')render();}
}
function refreshAdaptive(){adaptiveKey='';adaptiveText='';adaptiveError='';render();}
function recordAdaptive(choice){
  const s=adaptiveData?.plan.suggestion;if(!s)return;
  const form=choice==='tried'?'<p class="muted">Optionally record your own focus ratings before and after trying this.</p>'+
    field('Before (0–100)','before','','number','min="0" max="100"')+field('After (0–100)','after','','number','min="0" max="100"')+
    '<label class="field">Was it helpful?<select name="helpful"><option value="">Unrated</option><option value="yes">Yes</option><option value="no">No</option></select></label>'+
    '<label class="check-line"><input type="checkbox" name="completed"> Completed the task</label>':'<p class="muted">This option will be avoided for this goal and time context. Another suggestion will be selected.</p>';
  const context=adaptiveContext();
  openModal(choice==='tried'?'Review your suggestion':'Skip this suggestion',form,f=>{
    adaptiveRequest('coach-feedback',{...context,action:s.action,choice,before:f.get('before'),after:f.get('after'),
      feedback:f.get('helpful')?f.get('helpful')==='yes':undefined,completed:!!f.get('completed')})
      .then(()=>{notify('Response saved.');refreshAdaptive();}).catch(e=>notify(e.message));
  },'Save response');
}
const insightRanges={hour:'Hours',day:'Days',month:'Months',year:'Years'};
const focusNumber=n=>n==null?'—':Math.round(n)+'%';
const focusDuration=n=>n>=3600?(n/3600).toFixed(1)+' h':Math.round(n/60)+' min';
function insightSlots(data){
  const map=new Map(data.slots.map(s=>[s.key,s]));
  const d=date(insightDay),count=insightRange==='hour'?24:insightRange==='day'?new Date(d.getFullYear(),d.getMonth()+1,0).getDate():12;
  const keys=insightRange==='year'?Array.from(map.keys()).sort((a,b)=>a-b):Array.from({length:count},(_,i)=>insightRange==='hour'?i:i+1);
  const label=k=>insightRange==='hour'?String(k).padStart(2,'0')+':00':
    insightRange==='month'?new Date(2020,k-1,1).toLocaleDateString(undefined,{month:'short'}):String(k);
  return keys.map(k=>({label:label(k),data:map.get(k)}));
}
function insightChart(data){
  const slots=insightSlots(data);
  if(!slots.length)return '<p class="muted">No measured focus in this period.</p>';
  return '<div class="insight-chart" role="img" aria-label="Average focus by '+insightRange+'">'+
    slots.map(s=>'<div class="insight-column" title="'+esc(s.label+': '+(s.data?focusNumber(s.data.average)+' · '+focusDuration(s.data.seconds):'No measurements'))+'">'+
      '<span class="insight-bar-track"><span class="insight-bar" style="height:'+Math.max(0,Math.min(100,s.data?.average||0))+'%"></span></span>'+
      '<small>'+esc(s.label)+'</small></div>').join('')+'</div>';
}
function insightRows(rows,labeler){
  if(!rows.length)return '<p class="muted">No measured observations yet.</p>';
  return '<div class="insight-rows">'+rows.map(r=>'<div class="insight-row"><div><b>'+esc(labeler(r))+'</b><small>'+r.sessions+
    ' session'+(r.sessions===1?'':'s')+' · '+r.completed+' completed</small></div><strong>'+focusNumber(r.average)+'</strong></div>').join('')+'</div>';
}
function insightPanels(data){
  const tasks=[...data.tasks].sort((a,b)=>b.seconds-a.seconds).slice(0,12);
  const moods=[...data.moods].sort((a,b)=>b.seconds-a.seconds);
  const actions=[...data.actions].sort((a,b)=>(b.evaluated-a.evaluated)||(b.delta??-999)-(a.delta??-999));
  const measured=actions.filter(a=>a.evaluated>=2&&a.delta>0).sort((a,b)=>
    (b.delta+10*b.completed/b.trials)-(a.delta+10*a.completed/a.trials));
  const moodLabel=r=>{
    const [m,source]=r.key.split('|');return (moodNames[m]||'Unknown')+' · '+(source==='reported'?'your check-in':source==='estimate'?'expression estimate':'unavailable');
  };
  return calendarPanels(data.calendar)+ '<section class="panel insight-wide"><div class="eyebrow">Measured focus</div><h2>Focus over time</h2>'+
    '<p class="muted">Average camera-based estimate, weighted by measured time. Empty bars have no measurements.</p>'+insightChart(data)+'</section>'+
    '<section class="panel insight-wide"><div class="eyebrow">Goals and intentions</div><h2>Focus over time by goal</h2>'+
    '<p class="muted">Each chart uses the same date and time filters above. Tasks are grouped by their linked goal.</p>'+goalChart(data)+'</section>'+
    '<section class="panel insight-wide"><div class="eyebrow">Adaptive focus coach</div><h2>Your improvement plan</h2>'+adaptivePanel()+'</section>'+
    '<section class="panel"><div class="eyebrow">Session overview</div><h2>At a glance</h2><div class="insight-metrics">'+
      [[focusNumber(data.average),'Average focus'],[focusDuration(data.seconds),'Measured time'],[data.sessions,'Sessions'],[data.completed,'Sessions with task done']].map(([v,l])=>
      '<div><strong>'+esc(v)+'</strong><small>'+esc(l)+'</small></div>').join('')+'</div><p class="muted">Timer-only sessions count toward sessions and completions, with no focus score.</p></section>'+
    '<section class="panel"><div class="eyebrow">Task patterns</div><h2>Focus by task</h2>'+insightRows(tasks,r=>r.key)+'</section>'+
    '<section class="panel"><div class="eyebrow">Feelings</div><h2>Focus by mood</h2>'+insightRows(moods,moodLabel)+
      '<p class="muted">Expression labels are estimates. Your check-ins take priority.</p></section>'+
    '<section class="panel"><div class="eyebrow">What you tried</div><h2>Suggestion outcomes</h2>'+
      (actions.length?'<div class="insight-rows">'+actions.map(a=>'<div class="insight-row"><div><b>'+esc(a.label)+'</b><small>'+a.trials+
        ' tried · '+a.evaluated+' measured · '+a.completed+' sessions with a completed task</small></div><strong>'+
        (a.delta==null?'—':(a.delta>=0?'+':'')+Math.round(a.delta)+' pts')+'</strong></div>'+
        '<details class="insight-context"><summary>Recent trials</summary>'+a.contexts.map(c=>
          '<p>'+esc(c.task)+' · '+esc(new Date(c.at).toLocaleString())+' · '+esc(moodNames[c.mood]||'Unknown')+
          ' · '+(c.delta==null?'Not measured':(c.delta>=0?'+':'')+c.delta+' pts')+(c.completed?' · Task done':'')+'</p>').join('')+
        '</details>').join('')+'</div>':
        '<p class="muted">Select “I tried this” on a focus suggestion to measure what follows.</p>')+
      '<p class="muted">Change compares the next 45 measured seconds with the preceding focus estimate. Short or interrupted trials are excluded from change averages.</p></section>'+
    '<section class="panel insight-wide"><div class="eyebrow">Patterns to explore</div><h2>Suggested next step</h2>'+
      (measured.length?'<p>Consider trying <b>'+esc(measured[0].label)+'</b> again. It was followed by an average increase of <b>'+
        Math.round(measured[0].delta)+' points</b> across '+measured[0].evaluated+' measured trials in this period.</p>':
        '<p class="muted">More measured trials are needed before suggesting a pattern.</p>')+
      '<p class="muted">These are associations. Task difficulty, time and other changes can also affect focus.</p></section>';
}
function drawInsights(){
  nav();
  const k=insightRange+'|'+insightDay;
  $('#main').innerHTML=heading('Your focus patterns','Focus insights','Explore when you focus, what you finish and which suggestions you tried.')+
    '<div class="insight-filters"><div class="filter-row">'+Object.entries(insightRanges).map(([v,l])=>
      '<button type="button" class="button '+(v===insightRange?'primary':'')+'" data-insight-range="'+v+'" aria-pressed="'+(v===insightRange)+'">'+l+'</button>').join('')+'</div>'+
      '<label class="field">Reference date<input type="date" id="insightDate" value="'+insightDay+'"></label>'+
      '<button type="button" class="button" data-insight-refresh>Refresh</button></div>'+
    '<div class="insight-grid">'+(window.eraPreviewProtocol==='file:'?'<section class="panel insight-wide"><h2>Open the local website</h2><p>Focus tracking and insights need the planner server. Start <b>Start Planner.cmd</b> in the project folder, then open <a href="http://127.0.0.1:8766/#insights">Focus insights on the local website</a>.</p></section>':
      insightKey===k&&insightData?insightPanels(insightData):'<section class="panel insight-wide"><p class="muted">'+esc(insightError||'Loading focus insights…')+'</p></section>')+'</div>'+
    (window.eraPreviewProtocol==='file:'?'':'<div class="filter-row"><button type="button" class="button" data-insight-clear>Clear focus insights</button></div>');
  renderLayouts();
  if(window.eraPreviewProtocol!=='file:'&&insightLoading!==k&&(insightKey!==k||Date.now()-insightFetched>30000)&&!insightError)loadInsights(k);
  if(window.eraPreviewProtocol!=='file:'&&adaptiveKey!==adaptiveCacheKey()&&!adaptiveBusy&&!adaptiveError)loadAdaptive();
}
async function loadInsights(k){
  insightLoading=k;
  try{
    const response=await fetch('/api/focus/insights?range='+insightRange+'&date='+insightDay);
    const data=await response.json();if(!response.ok)throw Error(data.error||'Could not load insights.');
    if(k!==insightRange+'|'+insightDay)return;
    insightData=data;insightKey=k;insightFetched=Date.now();insightError='';
  }catch(e){if(k===insightRange+'|'+insightDay)insightError=e.message;}
  finally{if(insightLoading===k)insightLoading='';if(page==='insights'&&k===insightRange+'|'+insightDay)render();}
}
const renderBeforeInsights=render;
render=function(){if(page==='insights')drawInsights();else renderBeforeInsights();};
document.addEventListener('click',async e=>{
  if(e.target.closest('[data-adaptive-refresh]')){refreshAdaptive();return;}
  if(e.target.closest('[data-plan-tried]')){recordAdaptive('tried');return;}
  if(e.target.closest('[data-plan-skip]')){recordAdaptive('skipped');return;}
  if(e.target.closest('[data-adaptive-wording]')){
    const b=e.target.closest('button');b.disabled=true;
    try{const d=await adaptiveRequest('coach-wording',adaptiveContext());adaptiveText=d.steps;render();}
    catch(err){notify(err.message);b.disabled=false;}return;
  }
  const range=e.target.closest('[data-insight-range]'),refresh=e.target.closest('[data-insight-refresh]'),clear=e.target.closest('[data-insight-clear]');
  if(range){insightRange=range.dataset.insightRange;insightError='';render();}
  if(refresh){insightFetched=0;insightError='';insightKey='';render();}
  if(clear&&confirm('Clear all locally recorded focus insights? This cannot be undone.')){
    try{const r=await fetch('/api/focus/insights-clear',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      const d=await r.json();if(!r.ok)throw Error(d.error||'Could not clear insights.');
      insightKey='';insightError='';render();notify('Focus insights cleared.');
    }catch(err){notify(err.message);}
  }
});
document.addEventListener('change',e=>{
  if(e.target.id==='insightDate'&&e.target.value){insightDay=e.target.value;insightError='';render();}
  const v=e.target.value;
  if(e.target.id==='adaptiveGoal')coachGoal=v;
  else if(e.target.id==='adaptivePeriod')coachPeriod=v;
  else if(e.target.id==='adaptiveMood')coachMood=v;
  else if(e.target.id==='adaptiveTask')coachTask=v.trim();
  else return;
  refreshAdaptive();
});
if(location.hash==='#insights'){page='insights';render();}
setInterval(()=>{if(page==='insights'&&!customizing&&!$('#modal').open&&Date.now()-insightFetched>30000){insightError='';render();}},30000);

