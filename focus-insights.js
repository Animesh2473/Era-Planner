// Local, append-only focus observations. No camera frames or window titles are stored.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const dir=process.env.PLANNER_DATA_DIR||path.join(__dirname,'planner-data');
const file=path.join(dir,'focus-insights.jsonl');
let events=null;
const buffers=new Map(), trials=new Map(), recent=new Map(), lastFlush=new Map();
function load(){
  if(events)return;
  events=[];
  try{
    for(const line of fs.readFileSync(file,'utf8').split('\n')){
      try{if(line)events.push(JSON.parse(line));}catch(e){}
    }
  }catch(e){if(e.code!=='ENOENT')console.error('Could not read focus insights',e.message);}
}
function append(event){
  load();
  try{
    fs.mkdirSync(dir,{recursive:true});
    fs.appendFileSync(file,JSON.stringify(event)+'\n','utf8');
    events.push(event);
  }catch(e){console.error('Could not save focus insights',e.message);}
}
function flush(id){
  for(const [k,b] of buffers){
    if(id&&b.id!==id)continue;
    append(b);buffers.delete(k);
  }
}
function start(s){
  append({type:'session',id:s.id,at:Date.now(),title:s.title,taskId:s.taskId||'',mode:s.mode,
    goalId:s.goalId||'',goalTitle:s.goalTitle||''});
}
function sample(s,msg,seconds,at=Date.now()){
  if(s.mode!=='camera'||msg.state==='calibrating'||!Number.isFinite(msg.focus)||seconds<=0)return;
  const score=Math.max(0,Math.min(100,msg.focus));
  const mood=s.reportedMood||(msg.mood&&!msg.mood.uncertain?msg.mood.label:'')||'unknown';
  const source=s.reportedMood?'reported':mood==='unknown'?'unknown':'estimate';
  const hour=new Date(at);hour.setMinutes(0,0,0);
  const k=[s.id,hour.getTime(),mood,source].join('|');
  let b=buffers.get(k);
  if(!b){b={type:'sample',id:s.id,at:hour.getTime(),mood,source,seconds:0,total:0};buffers.set(k,b);}
  b.seconds+=seconds;b.total+=score*seconds;
  const r=recent.get(s.id)||[];
  r.push({score,seconds});while(r.length>15)r.shift();recent.set(s.id,r);
  let result=null;
  const t=trials.get(s.id);
  if(t&&at>t.at){
    const n=Math.min(seconds,45-t.seconds);
    t.seconds+=n;t.total+=score*n;
    if(t.seconds>=45){
      append({type:'outcome',id:s.id,trial:t.trial,at,after:t.total/t.seconds,seconds:t.seconds});
      result={delta:t.total/t.seconds-t.baseline};
      trials.delete(s.id);
    }
  }
  if(!lastFlush.has(s.id))lastFlush.set(s.id,at);
  if(at-lastFlush.get(s.id)>=30000){flush(s.id);lastFlush.set(s.id,at);}
  return result;
}
function suggest(s,decision){
  const token=crypto.randomUUID();
  append({type:'suggestion',id:s.id,token,at:Date.now(),action:decision.action,text:decision.text,context:decision.context});
  return token;
}
function response(s,token,action,choice,feedback){
  append({type:'coach_response',id:s.id,token,action,choice,feedback,at:Date.now()});
}
function record(event){append({...event,at:event.at||Date.now()});}
function history(){load();flush();return events.slice();}
function focusCalendar(year){
  load();flush();
  const days=new Map();
  for(const e of events){
    if(e.type!=='sample'||!Number.isFinite(e.at)||!Number.isFinite(e.seconds)||e.seconds<=0||!Number.isFinite(e.total))continue;
    const d=new Date(e.at);
    if(Number.isNaN(d.getTime()))continue;
    const k=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
    const v=days.get(k)||{seconds:0,total:0};v.seconds+=e.seconds;v.total+=e.total;days.set(k,v);
  }
  return {year,activityDates:Array.from(days.keys()).sort(),days:Object.fromEntries(Array.from(days).filter(([k])=>k.startsWith(year+'-')).map(([k,v])=>[k,{seconds:v.seconds,average:v.total/v.seconds}]))};
}
function tried(s,token,action){
  const r=recent.get(s.id)||[];
  if(!r.length||trials.has(s.id))return false;
  const baseline=r.reduce((v,x)=>v+x.score*x.seconds,0)/r.reduce((v,x)=>v+x.seconds,0);
  const trial=crypto.randomUUID(),at=Date.now();
  append({type:'trial',id:s.id,trial,token,action,at,baseline,mood:s.reportedMood||(s.mood&&!s.mood.uncertain?s.mood.label:'unknown')||'unknown'});
  trials.set(s.id,{trial,at,baseline,seconds:0,total:0});return true;
}
function finish(s,completed){
  flush(s.id);
  append({type:'end',id:s.id,at:Date.now(),completed:!!completed,seconds:Math.max(0,Number(s.seconds)||0)});
  trials.delete(s.id);recent.delete(s.id);lastFlush.delete(s.id);
}
function complete(taskId){
  if(!taskId)return;
  load();
  const session=events.findLast(e=>e.type==='session'&&e.taskId===taskId);
  if(session&&!events.some(e=>e.type==='end'&&e.id===session.id&&e.completed))
    append({type:'end',id:session.id,at:Date.now(),completed:true,completionOnly:true});
}
function report(range,day,resolveGoal=()=>({})){
  load();flush();
  const selected=new Date(day+'T12:00:00');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||Number.isNaN(selected.getTime()))throw Error('Invalid date');
  if(!['hour','day','month','year'].includes(range))throw Error('Invalid range');
  const y=selected.getFullYear(),m=selected.getMonth(),d=selected.getDate();
  const start=range==='hour'?new Date(y,m,d):range==='day'?new Date(y,m,1):range==='month'?new Date(y,0,1):new Date(1970,0,1);
  const end=range==='hour'?new Date(y,m,d+1):range==='day'?new Date(y,m+1,1):range==='month'?new Date(y+1,0,1):new Date(9999,0,1);
  const sessions=new Map(),ends=new Map(),suggestions=new Map(),outcomes=new Map();
  for(const e of events){
    if(e.type==='session')sessions.set(e.id,e);
    if(e.type==='end'){const old=ends.get(e.id)||{};ends.set(e.id,{...old,...e,completed:!!(old.completed||e.completed)});}
    if(e.type==='suggestion')suggestions.set(e.token,e);
    if(e.type==='outcome')outcomes.set(e.trial,e);
  }
  const inRange=e=>e.at>=+start&&e.at<+end;
  const slots=new Map(),tasks=new Map(),moods=new Map(),actions=new Map(),goals=new Map(),ids=new Set();
  const goalCache=new Map();
  function sessionGoal(s){
    if(!s)return {};
    if(!goalCache.has(s.id))goalCache.set(s.id,s.goalId?{goalId:s.goalId,goalTitle:s.goalTitle}:resolveGoal(s.taskId)||{});
    return goalCache.get(s.id);
  }
  const add=(map,k,seconds,total,id)=>{
    let v=map.get(k);if(!v){v={key:k,seconds:0,total:0,ids:new Set()};map.set(k,v);}
    v.seconds+=seconds;v.total+=total;if(id)v.ids.add(id);
  };
  let seconds=0,total=0;
  for(const e of events){
    if(e.type==='sample'&&inRange(e)){
      const s=sessions.get(e.id),date=new Date(e.at);
      const bucket=range==='hour'?date.getHours():range==='day'?date.getDate():range==='month'?date.getMonth()+1:date.getFullYear();
      add(slots,bucket,e.seconds,e.total,e.id);
      add(tasks,s?.title||'Unknown task',e.seconds,e.total,e.id);
      add(moods,e.mood+'|'+e.source,e.seconds,e.total,e.id);
      const goal=sessionGoal(s),gk=goal.goalId||'unlinked';
      let g=goals.get(gk);
      if(!g){g={id:gk,title:goal.goalTitle||'Unlinked tasks',slots:new Map(),seconds:0,total:0,ids:new Set()};goals.set(gk,g);}
      g.seconds+=e.seconds;g.total+=e.total;g.ids.add(e.id);
      add(g.slots,bucket,e.seconds,e.total,e.id);
      seconds+=e.seconds;total+=e.total;ids.add(e.id);
    }
    if(e.type==='session'&&inRange(e))ids.add(e.id);
    if(e.type==='trial'&&inRange(e)){
      const out=outcomes.get(e.trial),label=suggestions.get(e.token)?.text||e.action;
      let a=actions.get(e.action);
      if(!a){a={key:e.action,label,trials:0,evaluated:0,delta:0,completed:0,contexts:[]};actions.set(e.action,a);}
      a.trials++;
      if(out){a.evaluated++;a.delta+=out.after-e.baseline;}
      if(ends.get(e.id)?.completed)a.completed++;
      a.contexts.unshift({task:sessions.get(e.id)?.title||'',at:e.at,mood:e.mood||'unknown',delta:out?Math.round(out.after-e.baseline):null,completed:!!ends.get(e.id)?.completed});
      a.contexts=a.contexts.slice(0,5);
    }
  }
  const unpack=map=>Array.from(map.values(),v=>({...v,ids:undefined,sessions:v.ids.size,average:v.seconds?v.total/v.seconds:null,
    completed:Array.from(v.ids).filter(id=>ends.get(id)?.completed).length}));
  return {range,day,calendar:focusCalendar(y),seconds,average:seconds?total/seconds:null,sessions:ids.size,
    completed:Array.from(ids).filter(id=>ends.get(id)?.completed).length,
    slots:unpack(slots),tasks:unpack(tasks),moods:unpack(moods),
    goals:Array.from(goals.values(),g=>({id:g.id,title:g.title,seconds:g.seconds,average:g.total/g.seconds,
      sessions:g.ids.size,completed:Array.from(g.ids).filter(id=>ends.get(id)?.completed).length,
      slots:unpack(g.slots).sort((a,b)=>a.key-b.key)})),
    actions:Array.from(actions.values(),a=>({...a,delta:a.evaluated?a.delta/a.evaluated:null}))};
}
function context(title,mood){
  const r=report('year',new Date().toLocaleDateString('sv-SE'));
  const task=r.tasks.find(t=>t.key.toLowerCase()===String(title).toLowerCase());
  const byId=new Map(events.filter(e=>e.type==='session').map(e=>[e.id,e]));
  const outcomes=new Map(events.filter(e=>e.type==='outcome').map(e=>[e.trial,e]));
  const completed=new Set(events.filter(e=>e.type==='end'&&e.completed).map(e=>e.id));
  const hour=new Date().getHours(),period=h=>h<5||h>=22?'night':h<12?'morning':h<17?'afternoon':'evening';
  const matching=new Map();
  for(const e of events.filter(e=>e.type==='trial').slice(-200)){
    const outcome=outcomes.get(e.trial);if(!outcome)continue;
    const sameTask=byId.get(e.id)?.title?.toLowerCase()===String(title).toLowerCase();
    const sameMood=!!mood&&e.mood===mood,sameTime=period(new Date(e.at).getHours())===period(hour);
    const weight=1+Number(sameTask)*3+Number(sameMood)*2+Number(sameTime);
    let a=matching.get(e.action);if(!a){a={action:e.action,observations:0,completed:0,weight:0,total:0};matching.set(e.action,a);}
    a.observations++;if(completed.has(e.id))a.completed++;
    a.weight+=weight;a.total+=(outcome.after-e.baseline)*weight;
  }
  return {localHour:new Date().getHours(),reportedOrEstimatedMood:mood||'unknown',
    previousTask:task?{sessions:task.sessions,averageFocus:Math.round(task.average),completed:task.completed}:null,
    triedActions:Array.from(matching.values()).sort((a,b)=>
      (b.total/100+0.3*b.completed)/(b.weight+3)-(a.total/100+0.3*a.completed)/(a.weight+3)).slice(0,4)
      .map(a=>({action:a.action,observations:a.observations,completed:a.completed,averageChange:Math.round(a.total/a.weight)}))};
}
function clear(){buffers.clear();trials.clear();recent.clear();lastFlush.clear();load();events=[];try{fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}}
module.exports={start,sample,suggest,tried,finish,complete,report,context,flush,clear,response,record,history};
