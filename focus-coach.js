// A contextual bandit. Rewards are estimates of observed change and user feedback.
const actions={
  next_step:{title:'Define one next step',instruction:'Write down the smallest concrete next action, then work on it for five minutes.',stage:'Start'},
  single_task:{title:'Work on one task',instruction:'Choose the task in front of you. Put unrelated work aside until the next break.',stage:'Start'},
  timebox:{title:'Try a short focus block',instruction:'Set a 10-minute timer for one manageable part, then review your progress.',stage:'Start'},
  resume_note:{title:'Leave a restart note',instruction:'Write where you stopped and the next step before switching tasks.',stage:'Start'},
  micro_break:{title:'Take a short break',instruction:'Step away for a few minutes if you can. Return when you feel ready.',stage:'Reset'},
  stretch_walk:{title:'Move gently',instruction:'Try a comfortable stretch or short walk, then return to the next step.',stage:'Reset'},
  breathing:{title:'Pause and breathe',instruction:'Take a minute of comfortable, unforced breathing. Resume when ready.',stage:'Reset'},
  water:{title:'Take a water break',instruction:'Have some water if you want it, then return to your task.',stage:'Reset'},
  phone_away:{title:'Move your phone aside',instruction:'If practical, place your phone out of reach for the next focus block.',stage:'Reset'}
};
const sources=[
  {title:'Micro-breaks and well-being: systematic review',url:'https://doi.org/10.1371/journal.pone.0272460'},
  {title:'Implementation intentions: meta-analysis',url:'https://pmc.ncbi.nlm.nih.gov/articles/PMC8149892/'},
  {title:'Restart plans and task interruptions',url:'https://doi.org/10.1287/orsc.2017.1184'}
];
function period(hour=new Date().getHours()){return hour<5||hour>=22?'night':hour<12?'morning':hour<17?'afternoon':'evening';}
function context(input={}){
  return {goalId:input.goalId||'',task: String(input.task||'').slice(0,160),period:input.period||period(),
    mood:input.mood||'unknown',focus: Number.isFinite(input.focus)?input.focus:null,phone:!!input.phone};
}
function similarity(a,b){
  return 1+(a.goalId&&a.goalId===b.goalId?3:0)+(a.task&&a.task.toLowerCase()===b.task?.toLowerCase()?3:0)+
    (a.period===b.period?2:0)+(a.mood!=='unknown'&&a.mood===b.mood?2:0)+
    (a.focus!=null&&b.focus!=null&&Math.floor(a.focus/25)===Math.floor(b.focus/25)?1:0);
}
function analyze(events,resolve,goalId){
  const sessions=new Map(events.filter(e=>e.type==='session').map(e=>[e.id,e]));
  const ends=new Set(events.filter(e=>e.type==='end'&&e.completed).map(e=>e.id));
  const buckets=new Map(),tasks=new Map(),moods=new Map(),ids=new Set();
  const goal=s=>s?.goalId?{goalId:s.goalId}:resolve(s?.taskId)||{};
  const matches=s=>!goalId||goal(s).goalId===goalId;
  function add(map,key,e){
    const b=map.get(key)||{key,seconds:0,total:0,ids:new Set()};
    b.seconds+=e.seconds;b.total+=e.total;b.ids.add(e.id);map.set(key,b);
  }
  for(const e of events){
    if(e.type!=='sample')continue;
    const s=sessions.get(e.id);if(!s||!matches(s))continue;
    ids.add(e.id);add(buckets,period(new Date(e.at).getHours()),e);add(tasks,s.title,e);add(moods,e.mood+' · '+e.source,e);
  }
  const unpack=m=>Array.from(m.values(),b=>({key:b.key,average:Math.round(b.total/b.seconds),seconds:b.seconds,
    sessions:b.ids.size,completed:Array.from(b.ids).filter(id=>ends.has(id)).length})).sort((a,b)=>b.seconds-a.seconds);
  const periods=unpack(buckets),best=periods.filter(x=>x.sessions>=2).sort((a,b)=>b.average-a.average)[0];
  const all=observations(events,resolve).filter(o=>!goalId||o.context?.goalId===goalId);
  const actionsSummary=new Map();
  for(const o of all){
    const a=actionsSummary.get(o.action)||{action:o.action,tried:0,skipped:0,measured:0,change:0,helpful:0,completed:0};
    if(o.choice==='tried')a.tried++;
    if(o.choice==='skipped')a.skipped++;
    if(o.delta!=null){a.measured++;a.change+=o.delta;}
    if(o.feedback===true)a.helpful++;
    if(o.completed)a.completed++;
    actionsSummary.set(o.action,a);
  }
  return {measuredSessions:ids.size,completed:Array.from(ids).filter(id=>ends.has(id)).length,
    periods,bestPeriod:best?.key||null,tasks:unpack(tasks).slice(0,8),moods:unpack(moods).slice(0,8),
    actions:Array.from(actionsSummary.values(),a=>({...a,change:a.measured?a.change/a.measured:null}))};
}
function observations(events,resolve=()=>({})){
  const sessions=new Map(),offers=new Map(),trials=new Map(),outcomes=new Map(),ends=new Map(),responses=new Map();
  for(const e of events){
    if(e.type==='session')sessions.set(e.id,e);
    if(e.type==='suggestion')offers.set(e.token,e);
    if(e.type==='trial')trials.set(e.token,e);
    if(e.type==='outcome')outcomes.set(e.trial,e);
    if(e.type==='end'&&e.completed)ends.set(e.id,true);
    if(e.type==='coach_response'){
      const r=responses.get(e.token)||{};if(e.choice)r.choice=e.choice;if(typeof e.feedback==='boolean')r.feedback=e.feedback;
      responses.set(e.token,r);
    }
  }
  const ctxFor=(id,at,provided,mood)=>provided||context({...resolve(sessions.get(id)?.taskId),
    task:sessions.get(id)?.title,period:period(new Date(at).getHours()),mood});
  const result=[];
  for(const [token,o] of offers){
    const r=responses.get(token)||{},trial=trials.get(token);
    const out=trial&&outcomes.get(trial.trial);
    result.push({action:o.action,at:o.at,context:ctxFor(o.id,o.at,o.context,trial?.mood),choice:r.choice||(trial?'tried':'offered'),
      feedback:r.feedback,delta:out?out.after-trial.baseline:null,completed:!!ends.get(o.id)});
  }
  for(const e of events.filter(e=>e.type==='plan_feedback')){
    result.push({action:e.action,at:e.at,context:e.context,choice:e.choice,feedback:e.feedback,
      delta:Number.isFinite(e.before)&&Number.isFinite(e.after)?e.after-e.before:null,completed:!!e.completed});
  }
  return result.sort((a,b)=>a.at-b.at);
}
function recommend(ctx,history,excluded=[]){
  ctx=context(ctx);
  const preferred=ctx.phone?['phone_away','next_step','micro_break']:['angry','fear','sad','tired'].includes(ctx.mood)?
    ['micro_break','breathing','next_step','stretch_walk']:['next_step','single_task','timebox','resume_note','micro_break','stretch_walk','breathing','water','phone_away'];
  const recent=history.filter(h=>h.context&&h.context.goalId===ctx.goalId&&h.context.period===ctx.period).slice(-12);
  const latest=new Map();for(const h of recent)if(h.choice!=='offered')latest.set(h.action,h);
  const skipped=[...latest.values()].filter(h=>h.choice==='skipped').map(h=>h.action);
  const recentFailure=[...latest.values()].filter(h=>h.choice==='tried'&&(h.feedback===false||h.delta!=null&&h.delta<=0)).map(h=>h.action);
  let ranked=[...new Set([...preferred,...Object.keys(actions)])].filter(a=>!excluded.includes(a)&&!skipped.includes(a)&&!recentFailure.includes(a));
  if(!ranked.length)ranked=[...new Set([...preferred,...Object.keys(actions)])].filter(a=>!excluded.includes(a)&&!skipped.includes(a));
  const relevant=history.filter(h=>h.context&&h.choice!=='offered');
  const total=relevant.reduce((n,h)=>n+Math.min(1,similarity(ctx,h.context)/8),0);
  const scores=ranked.map((action,index)=>{
    let weight=0,reward=0,tried=0,measured=0,delta=0;
    for(const h of relevant.filter(h=>h.action===action)){
      const w=similarity(ctx,h.context)/8;
      const age=Math.max(0,Date.now()-h.at)/86400000;
      const decayed=w*Math.max(0.2,Math.pow(0.5,age/90));
      const value=h.choice==='skipped'?-0.35:
        (h.delta==null?0:Math.max(-1,Math.min(1,h.delta/100)))+
        (h.feedback===true?0.25:h.feedback===false?-0.25:0)+(h.completed?0.1:0);
      weight+=decayed;reward+=decayed*value;
      if(h.choice==='tried'){tried++;if(h.delta!=null){measured++;delta+=h.delta;}}
    }
    const estimate=reward/(weight+2);
    const explore=0.22*Math.sqrt(Math.log(total+2)/(weight+1));
    const prior=(ranked.length-index)/ranked.length*0.035;
    return {action,score:estimate+explore+prior,tried,measured,averageChange:measured?delta/measured:null};
  });
  ranked.length&&scores.sort((a,b)=>b.score-a.score);
  const successful=[...latest.values()].sort((a,b)=>b.at-a.at).find(h=>h.choice==='tried'&&h.delta!=null&&h.delta>0&&h.feedback!==false&&ranked.includes(h.action));
  const best=successful?scores.find(s=>s.action===successful.action):scores[0];
  return best?{...best,...actions[best.action],context:ctx}:null;
}
function plan(ctx,events,resolve,excluded=[]){
  const history=observations(events,resolve),suggestion=recommend(ctx,history,excluded);
  const alternatives=[];
  const used=[...excluded,...(suggestion?[suggestion.action]:[])];
  for(let i=0;i<2;i++){const next=recommend(ctx,history,used);if(!next)break;alternatives.push(next);used.push(next.action);}
  const analysis=analyze(events,resolve,ctx.goalId);
  const periodName=analysis.bestPeriod;
  const routine=[
    periodName?'When practical, schedule demanding work in the '+periodName+', based on your measured sessions.':'Choose a convenient time for one manageable work block.',
    'For '+(ctx.task||'your next task')+', write down a concrete outcome before starting.',
    suggestion?suggestion.instruction:'Choose a different strategy when you are ready.',
    'After the block, mark the task complete if appropriate and review your focus change.'
  ];
  return {suggestion,alternatives,sources,routine,observations:history.length};
}
module.exports={actions,sources,period,context,observations,recommend,plan,analyze};
