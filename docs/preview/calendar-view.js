// Calendar dates use UTC arithmetic so daylight-saving changes never split a day.
const calendarDayMs=86400000;
const calendarISO=n=>new Date(n).toISOString().slice(0,10);
const calendarTime=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)?Date.parse(s+'T00:00:00Z'):NaN;
let calendarMetric='focus',calendarSelected='';
function calendarRuns(dates){
  const sorted=Array.from(new Set(dates)).map(calendarTime).filter(Number.isFinite).sort((a,b)=>a-b),runs=[];
  for(const n of sorted){
    const last=runs[runs.length-1];
    if(last&&n===last.end+calendarDayMs){last.end=n;last.length++;}
    else runs.push({start:n,end:n,length:1});
  }
  return runs;
}
function calendarPanels(calendar){
  if(!calendar)return '';
  const year=calendar.year,first=calendarTime(year+'-01-01'),last=calendarTime(year+'-12-31');
  if(!Number.isFinite(first)||!Number.isFinite(last))return '';
  const habits=state.habits||[];
  if(calendarMetric!=='focus'&&calendarMetric!=='habits'&&!habits.some(h=>h.id===calendarMetric))calendarMetric='habits';
  const habit=habits.find(h=>h.id===calendarMetric);
  const focus=calendarMetric==='focus';
  const source=focus?calendar.activityDates:habit?habit.days:habits.flatMap(h=>h.days||[]);
  const today=key(new Date()),cutoff=Math.min(last,calendarTime(today));
  const dates=(source||[]).filter(s=>Number.isFinite(calendarTime(s))&&calendarTime(s)<=cutoff);
  const counts=new Map();
  if(!focus)for(const s of dates)counts.set(s,(counts.get(s)||0)+1);
  const runs=calendarRuns(dates),visible=runs.filter(r=>r.end>=first&&r.start<=last).map(r=>({
    start:Math.max(first,r.start),end:Math.min(last,r.end),
    length:(Math.min(last,r.end)-Math.max(first,r.start))/calendarDayMs+1
  }));
  const grace=cutoff===calendarTime(today)?calendarDayMs:0;
  const active=runs.find(r=>r.start<=cutoff&&r.end>=cutoff-grace);
  const current=cutoff<first||!active?0:Math.floor((Math.min(active.end,cutoff)-active.start)/calendarDayMs)+1;
  const best=visible.reduce((n,r)=>Math.max(n,r.length),0);
  const activeDays=new Set(dates);
  const metricLabel=focus?'Measured focus':habit?habit.title:'Any habit';
  const offset=(new Date(first).getUTCDay()+6)%7;
  const cells=[];
  for(let i=0;i<offset;i++)cells.push('<span class="calendar-blank"></span>');
  for(let n=first;n<=last;n+=calendarDayMs){
    const day=calendarISO(n),v=calendar.days[day],count=counts.get(day)||0;
    const level=focus?(v?Math.max(1,Math.min(4,Math.ceil(v.average/25))):0):
      count?Math.max(1,Math.min(4,Math.ceil(count/(habit?1:Math.max(1,habits.length))*4))):0;
    const detail=focus?(v?Math.round(v.average)+'% focus · '+Math.round(v.seconds/60)+' min measured':'No measured focus'):
      count?count+(count===1?' habit completed':' habits completed'):'No habits completed';
    cells.push('<button type="button" class="calendar-cell level-'+level+'" data-calendar-day="'+day+'" '+
      'aria-label="'+esc(day+' · '+detail)+'" title="'+esc(day+' · '+detail)+'"></button>');
  }
  const picked=calendarSelected&&calendarSelected.startsWith(year+'-')?calendarSelected:'';
  const pickedData=picked&&calendar.days[picked];
  const pickedText=picked?(focus?(pickedData?Math.round(pickedData.average)+'% focus · '+Math.round(pickedData.seconds/60)+' min measured':'No measured focus'):
    (counts.get(picked)||0)+' habit completions'):'Select a day to see its details.';
  const labelDate=n=>new Date(n).toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'});
  const months=Array.from({length:12},(_,i)=>{
    const n=Date.UTC(year,i,1),col=Math.floor(((n-first)/calendarDayMs+offset)/7)+1;
    return '<span style="grid-column:'+col+'">'+new Date(n).toLocaleDateString(undefined,{month:'short',timeZone:'UTC'})+'</span>';
  }).join('');
  return '<section class="panel insight-wide"><div class="eyebrow">A year in view</div><h2>Activity heatmap</h2>'+
    '<p class="muted">Explore daily activity for '+year+'. Choose a reference date above to change the year.</p>'+
    '<label class="field calendar-filter">Show<select id="calendarMetric"><option value="focus" '+(focus?'selected':'')+'>Measured focus</option>'+
    '<option value="habits" '+(calendarMetric==='habits'?'selected':'')+'>All habits</option>'+
    habits.map(h=>'<option value="'+esc(h.id)+'" '+(h.id===calendarMetric?'selected':'')+'>'+esc(h.title)+'</option>').join('')+'</select></label>'+
    '<div class="calendar-scroll"><div class="calendar-months">'+months+'</div><div class="calendar-grid">'+cells.join('')+'</div></div>'+
    '<div class="calendar-legend"><span>Less</span>'+[0,1,2,3,4].map(n=>'<i class="calendar-cell level-'+n+'"></i>').join('')+'<span>More</span></div>'+
    '<p class="muted" aria-live="polite">'+(picked?esc(picked)+' · ':'')+esc(pickedText)+'</p></section>'+
    '<section class="panel insight-wide"><div class="eyebrow">Consistency</div><h2>Streak flow</h2>'+
    '<p class="muted">'+esc(metricLabel)+' · A streak is a run of consecutive active days. Current streak allows today to be unfinished.</p>'+
    '<div class="insight-metrics"><div><strong>'+current+'</strong><small>'+(last<calendarTime(today)?'Year-end streak':'Current streak')+' · days</small></div>'+
    '<div><strong>'+best+'</strong><small>Best in '+year+' · days</small></div></div>'+
    (visible.length?'<div class="streak-flow">'+visible.slice(-8).reverse().map(r=>
      '<div class="streak-step"><span class="streak-dot"></span><div><b>'+labelDate(r.start)+' – '+labelDate(r.end)+'</b>'+
      '<small>'+r.length+' consecutive '+(r.length===1?'day':'days')+' in '+year+'</small></div></div>').join('')+'</div>':
      '<p class="muted">No activity streaks recorded in this year yet.</p>')+'</section>';
}
document.addEventListener('change',e=>{
  if(e.target.id==='calendarMetric'){calendarMetric=e.target.value;calendarSelected='';render();}
});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-calendar-day]');
  if(b){calendarSelected=b.dataset.calendarDay;render();document.querySelector('[data-calendar-day="'+calendarSelected+'"]')?.focus();}
});
