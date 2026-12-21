const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const path=require('node:path');
const fs=require('node:fs');
const coach=require('./ollama-coach');
const insights=require('./focus-insights');
const focusCoach=require('./focus-coach');
const focusContext=require('./focus-context');
const ai=require('./ai-providers');
let localConfig={};
try{localConfig=JSON.parse(fs.readFileSync(path.join(__dirname,'focus.local.json'),'utf8'));}catch(e){}
function pythonCommand(kind,args=[]){
  const worker=process.env.PLANNER_WORKER;
  if(worker)return [worker,[kind,...args]];
  const scripts={focus:'focus_bridge.py',devices:'camera_devices.py',mood:'mood_model.py'};
  return [process.env.PLANNER_PYTHON||localConfig.python||'python',
    ['-u',path.join(__dirname,scripts[kind]),...args]];
}
let current=null,worker=null,baseSeconds=0,baseScore=0,lastContact=0,requestedEnd='',stopTimer,startupTimer;
let frames={face:null,desk:null,at:0},coachVersion=0;
// A paused session can be carried across a local planner restart.
if(process.env.PLANNER_RECOVER_JSON){
  const saved=JSON.parse(process.env.PLANNER_RECOVER_JSON);
  delete process.env.PLANNER_RECOVER_JSON;
  if(!saved.id||!saved.title||!saved.config||!['camera','timer'].includes(saved.mode)||
     !Number.isFinite(saved.seconds)||!Number.isFinite(saved.score))throw Error('Invalid session recovery');
  current={...saved,status:'paused',error:'',focus:null,state:'paused'};
  baseSeconds=current.seconds;baseScore=current.score;lastContact=Date.now();
}
let moodWritePending=false;
const moodLabels=['angry','disgust','fear','happy','sad','surprise','neutral'];
const moodFile=path.join(process.env.PLANNER_DATA_DIR||path.join(__dirname,'Emotion detecter'),'planner_monitor_state.json');
function localDay(){
  const d=new Date(),pad=n=>String(n).padStart(2,'0');
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
}
function dailyMood(){
  const day=localDay();
  if(worker&&current?.moodDay?.day===day)return current.moodDay;
  try{return JSON.parse(fs.readFileSync(moodFile,'utf8')).mood_days?.[day]?.summary||null;}catch(e){return null;}
}
function publicState(){
  if(!current)return null;
  const s={...current};
  if(s.mode==='timer'&&s.status==='running')s.seconds=baseSeconds+(Date.now()-s.startedAt)/1000;
  return s;
}
function goalResolver(){
  const cache=new Map();
  return taskId=>{if(!cache.has(taskId))cache.set(taskId,focusContext.goalFor(taskId));return cache.get(taskId);};
}
function liveContext(s){
  return focusCoach.context({goalId:s.goalId,task:s.title,mood:s.reportedMood||(s.mood&&!s.mood.uncertain?s.mood.label:'unknown'),
    focus:s.focus,phone:s.phone});
}
function issueSuggestion(reason='focus',excluded=[]){
  if(!current||current.triedAction&&!current.trialResult)return false;
  const ctx=liveContext(current),history=focusCoach.observations(insights.history(),goalResolver());
  const pick=focusCoach.recommend(ctx,history,excluded);
  if(!pick){current.tip='All available options have been skipped for this context. Continue when you are ready.';current.action=null;current.tipAt=Date.now();return false;}
  current.tip=pick.instruction;current.tipAt=Date.now();current.action=pick.action;current.tipReason=reason;
  current.suggestionToken=insights.suggest(current,{action:pick.action,text:pick.instruction,context:ctx});
  current.triedAction=false;current.trialResult=null;
  coachRequest(pick.instruction);
  return true;
}
function coachRequest(action,initial=false){
  if(!current)return;
  const session=current,version=++coachVersion;
  const defaults=coach.fallback(session.title,session.config.focusMinutes,action);
  if(initial)session.plan=defaults.steps.map(text=>({text,done:false}));
  session.nextAction=defaults.nextAction;
  session.coachStatus='Preparing local coach';
  let context;
  try{context={...insights.context(session.title,session.reportedMood||(session.mood&&!session.mood.uncertain?session.mood.label:null)),
    goal:session.goalTitle||'',period:focusCoach.period(),
    goalPatterns:focusCoach.analyze(insights.history(),goalResolver(),session.goalId)};}catch(e){}
  coach.propose({title:session.title,minutes:session.config.focusMinutes,breakMinutes:session.config.breakMinutes,
    focus:session.focus,action,context}).then(result=>{
    if(current!==session)return;
    if(initial&&!session.planTouched)session.plan=result.steps.map(text=>({text,done:false}));
    if(version!==coachVersion)return;
    session.nextAction=action||result.nextAction;session.coachStatus='AI coach · '+coach.getModel();
  }).catch(()=>{
    if(current===session&&version===coachVersion)session.coachStatus='Built-in steps · local coach unavailable';
  });
}
function writeCommand(data){
  if(!worker||!worker.stdin.writable)return false;
  worker.stdin.write(JSON.stringify(data)+'\n');return true;
}
function enterBreak(){
  coachVersion++;
  current.phase='break';
  current.action=null;
  current.nextAction='Take a break and resume when you are ready.';
  current.breakEndsAt=Date.now()+current.config.breakMinutes*60000;
  current.tip='Take a break, then resume when you are ready.';
  current.tipAt=Date.now();
}
function endWorker(reason,completed=false){
  requestedEnd=reason;
  frames={face:null,desk:null,at:0};
  if(!worker){
    if(current){current.status=reason;if(reason==='break')enterBreak();}
    return;
  }
  current.status='stopping';
  writeCommand({command:'stop',completed});
  const child=worker;
  clearTimeout(stopTimer);
  stopTimer=setTimeout(()=>{if(worker===child)child.kill();},10000);
  stopTimer.unref();
}
function beginBreak(){
  if(!current||current.status!=='running')return;
  if(current.mode==='timer'){current.seconds=publicState().seconds;baseSeconds=current.seconds;}
  endWorker('break');
}
function advanceClock(){
  if(!current)return;
  if(current.status==='running'&&current.mode==='timer'&&publicState().seconds-current.phaseStartSeconds>=current.config.focusMinutes*60)beginBreak();
  if(current.status==='break'&&Date.now()>=current.breakEndsAt){
    current.status='paused';current.phase='ready';current.tip='Break complete. Resume when you are ready.';current.tipAt=Date.now();
  }
}
function launch(){
  requestedEnd='';
  frames={face:null,desk:null,at:0};
  const [exe,args]=pythonCommand('focus');
  const child=spawn(exe,args,{cwd:__dirname,stdio:['pipe','pipe','pipe'],windowsHide:true,
    env:{...process.env,TF_CPP_MIN_LOG_LEVEL:'2'}});
  worker=child;
  current.status='starting';current.focus=null;current.state='starting';current.error='';
  clearTimeout(startupTimer);
  startupTimer=setTimeout(()=>{
    if(worker===child&&current.status==='starting'){
      current.error='Camera startup timed out. Check camera indices and close other camera apps.';
      endWorker('error');
    }
  },45000);
  startupTimer.unref();
  let buffer='',lastSeconds=0,lastScore=0,previousSeconds=baseSeconds;
  const phaseElapsed=Math.max(0,baseSeconds-current.phaseStartSeconds);
  child.stdin.on('error',()=>{});
  child.stdout.on('data',chunk=>{
    buffer+=chunk.toString();
    const lines=buffer.split('\n');buffer=lines.pop();
    for(const line of lines){
      let msg;try{msg=JSON.parse(line);}catch(e){continue;}
      if(msg.type==='ready'){
        clearTimeout(startupTimer);
        if(!requestedEnd)current.status='running';
        current.startedAt=Date.now();current.desk=msg.desk;current.windows=msg.windows;current.stage='';current.cameraNames=msg.cameraNames;
      }else if(msg.type==='progress'){current.stage=msg.text;
      }else if(msg.type==='sample'){
        lastSeconds=Number(msg.seconds)||0;lastScore=Number(msg.score)||0;
        const elapsed=baseSeconds+lastSeconds;
        const outcome=insights.sample(current,msg,Math.max(0,Math.min(3,elapsed-previousSeconds)));
        if(outcome)current.trialResult=outcome;
        previousSeconds=elapsed;
        Object.assign(current,{seconds:baseSeconds+lastSeconds,score:baseScore+lastScore,
          focus:msg.focus,average:msg.average,learning:msg.learning,state:msg.state,activity:msg.activity,
          phone:msg.phone,ask:msg.ask,labelTarget:msg.labelTarget,activeTitle:msg.activeTitle,
          mood:msg.mood,moodStatus:msg.moodStatus,moodDay:msg.moodDay});
        if(current.status==='running'&&current.seconds-current.phaseStartSeconds>=current.config.focusMinutes*60)beginBreak();
      }else if(msg.type==='frame'&&!requestedEnd){frames={face:msg.face,desk:msg.desk,at:msg.at};
      }else if(msg.type==='window_list'){current.openWindows=msg.windows||[];current.windowError=msg.error||'';
      }else if(msg.type==='intervention'){
        issueSuggestion(msg.reason);
      }else if(msg.type==='notice'){current.notice=msg.text;
      }else if(msg.type==='mood_updated'){current.moodDay=msg.summary;current.notice=msg.text;
      }else if(msg.type==='finished'){
        lastSeconds=Number(msg.seconds)||0;lastScore=Number(msg.score)||0;
        current.seconds=baseSeconds+lastSeconds;current.score=baseScore+lastScore;current.learning=msg.learning;
      }else if(msg.type==='error'){current.error=msg.text;current.status='error';}
    }
  });
  child.stderr.on('data',()=>{});
  child.on('error',()=>{current.error='Could not start Python. Check the planner setup.';current.status='error';});
  child.on('close',()=>{
    if(worker!==child)return;
    clearTimeout(stopTimer);clearTimeout(startupTimer);worker=null;frames={face:null,desk:null,at:0};
    current.seconds=baseSeconds+lastSeconds;current.score=baseScore+lastScore;
    baseSeconds=current.seconds;baseScore=current.score;
    if(current.status==='error')return;
    if(requestedEnd){current.status=requestedEnd;if(requestedEnd==='break')enterBreak();}
    else{current.status='error';current.error='The monitor stopped. Check Python and camera setup.';}
  });
   child.stdin.write(JSON.stringify({...current.config,title:current.title,mood:current.reportedMood,learning:current.learning,phaseElapsed,plannerPolicy:true})+'\n');
}
async function handleFocus(req,res,route,readJson,sendJson){
  if(!route.startsWith('/api/focus/'))return false;
  lastContact=Date.now();advanceClock();
  if(route==='/api/focus/status'&&req.method==='GET'){sendJson(res,200,{session:publicState()});return true;}
  if(route==='/api/focus/mood'&&req.method==='GET'){sendJson(res,200,{mood:dailyMood()});return true;}
  if(route==='/api/focus/insights'&&req.method==='GET'){
    try{
      const q=new URL(req.url,'http://localhost').searchParams;
      sendJson(res,200,insights.report(q.get('range')||'hour',q.get('date')||localDay(),goalResolver()));
    }catch(e){sendJson(res,400,{error:'Could not read focus insights.'});}
    return true;
  }
  if(route==='/api/focus/devices'&&req.method==='GET'){
    try{
      const [exe,args]=pythonCommand('devices',['--list']);
      const {stdout}=await promisify(execFile)(exe,args,
        {cwd:__dirname,windowsHide:true,timeout:15000});
      sendJson(res,200,{devices:JSON.parse(stdout)});
    }catch(e){sendJson(res,200,{devices:[],error:'Could not list webcams. Check the local FFmpeg installation.'});}
    return true;
  }
  if(route==='/api/focus/frames'&&req.method==='GET'){
    sendJson(res,200,current&&['starting','running'].includes(current.status)?frames:{face:null,desk:null,at:0});return true;
  }
  if(req.method!=='POST'){sendJson(res,405,{error:'Use POST'});return true;}
  try{
    const body=await readJson(req);
    if(['/api/focus/coach-plan','/api/focus/coach-feedback','/api/focus/coach-wording'].includes(route)){
      const goals=focusContext.goals(),goal=goals.find(g=>g.id===body.goalId);
      if(body.goalId&&!goal){sendJson(res,400,{error:'Choose an existing goal.'});return true;}
      const periods=['morning','afternoon','evening','night'],moods=['unknown',...moodLabels,'tired'];
      if(body.period&&!periods.includes(body.period)||body.mood&&!moods.includes(body.mood)){
        sendJson(res,400,{error:'Choose a valid time and mood.'});return true;
      }
      const events=insights.history(),resolve=goalResolver();
      const ctx=focusCoach.context({goalId:goal?.id||'',task:String(body.task||goal?.title||'').slice(0,160),
        period:body.period||focusCoach.period(),mood:body.mood||'unknown'});
      if(route==='/api/focus/coach-feedback'){
        if(!Object.hasOwn(focusCoach.actions,body.action)||!['tried','skipped'].includes(body.choice)){
          sendJson(res,400,{error:'Choose a valid suggestion and response.'});return true;
        }
        const rating=v=>v==null||v===''?null:Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=100?Number(v):NaN;
        const before=rating(body.before),after=rating(body.after);
        if(Number.isNaN(before)||Number.isNaN(after)||((before==null)!==(after==null))){
          sendJson(res,400,{error:'Enter both focus ratings from 0 to 100, or leave both blank.'});return true;
        }
        insights.record({type:'plan_feedback',action:body.action,context:ctx,choice:body.choice,
          before:body.choice==='tried'?before:null,after:body.choice==='tried'?after:null,
          feedback:typeof body.feedback==='boolean'?body.feedback:undefined,completed:!!body.completed});
        sendJson(res,200,{ok:true});return true;
      }
      const analysis=focusCoach.analyze(events,resolve,ctx.goalId);
      const plan=focusCoach.plan(ctx,events,resolve);
      if(route==='/api/focus/coach-wording'){
        try{
          const text=await ai.generate({system:'Create a practical personalized focus plan. Return JSON only with steps (3 to 5 short actionable strings). Use the supplied task, goal, time, mood, measured patterns, action outcomes and recommended action. Treat observations as associations, avoid diagnoses and do not invent data. Respect skipped actions.',
            messages:[{role:'user',content:JSON.stringify({goal:goal?.title||'',context:ctx,analysis,
              recommendation:plan.suggestion?.instruction,routine:plan.routine})}],
            format:{type:'object',properties:{steps:{type:'array',items:{type:'string'}}},required:['steps']}});
          const parsed=JSON.parse(text.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));
          const steps=Array.isArray(parsed.steps)?parsed.steps.filter(s=>typeof s==='string'&&s.trim()).slice(0,5).map(s=>s.trim().slice(0,240)):[];
          if(!steps.length)throw Error('The AI returned an invalid plan.');
          sendJson(res,200,{steps,provider:ai.label()});
        }catch(e){sendJson(res,503,{error:e.message||'AI provider unavailable.'});}
      }else sendJson(res,200,{context:ctx,analysis,plan,goals});
      return true;
    }
    if(route==='/api/focus/insights-clear'){
      if(current&&['running','starting','stopping','paused','break'].includes(current.status)){
        sendJson(res,409,{error:'End the focus session before clearing insights.'});return true;
      }
      insights.clear();sendJson(res,200,{ok:true});return true;
    }else if(route==='/api/focus/complete'){
      if(typeof body.taskId!=='string'||body.taskId.length>200){sendJson(res,400,{error:'Invalid task.'});return true;}
      insights.complete(body.taskId);sendJson(res,200,{ok:true});return true;
    }else if(route==='/api/focus/check-in'){
      if(!current||!moodLabels.includes(body.label)){sendJson(res,400,{error:'Invalid check-in.'});return true;}
      current.reportedMood=body.label;
      if(worker)writeCommand({command:'check_in',label:body.label});
    }else if(route==='/api/focus/mood'){
      if(!moodLabels.includes(body.label)||!['day','live'].includes(body.scope)||
         body.scope==='day'&&body.day!==localDay()){
        sendJson(res,400,{error:'Choose a valid mood for today.'});return true;
      }
      if(worker){
        if(current.status!=='running'){sendJson(res,409,{error:'Wait for the camera to finish starting or stopping.'});return true;}
        writeCommand({command:'mood_feedback',scope:body.scope,day:body.day,label:body.label});
        if(body.scope==='live'){current.reportedMood=body.label;writeCommand({command:'check_in',label:body.label});}
      }else{
        if(body.scope==='live'||moodWritePending||!dailyMood()){
          sendJson(res,409,{error:'No available mood estimate for feedback.'});return true;
        }
        moodWritePending=true;
        try{
            const [exe,args]=pythonCommand('mood',['--feedback',moodFile,body.day,body.label]);
            await promisify(execFile)(exe,args,
            {cwd:__dirname,windowsHide:true,timeout:30000});
          if(current)current.moodDay=dailyMood();
        }finally{moodWritePending=false;}
      }
      sendJson(res,200,{session:publicState(),mood:dailyMood()});return true;
    }else if(route==='/api/focus/start'){
      if(moodWritePending){sendJson(res,409,{error:'Mood feedback is being saved. Try again shortly.'});return true;}
      if(worker||current&&['running','starting','stopping','paused','break'].includes(current.status)){
        sendJson(res,409,{error:'End the current focus session first.'});return true;
      }
      const cameraMode=body.cameraMode??'face';
      const cam1=Number(body.cam1??0),cam2=cameraMode==='dual'?Number(body.cam2??1):-1;
      const faceDevice=typeof body.faceDevice==='string'?body.faceDevice.slice(0,1024):'';
      const deskDevice=cameraMode==='dual'&&typeof body.deskDevice==='string'?body.deskDevice.slice(0,1024):'';
      const focusMinutes=Number(body.focusMinutes??25),breakMinutes=Number(body.breakMinutes??5);
      if(!['camera','timer'].includes(body.mode)||!['face','dual'].includes(cameraMode)||!Number.isInteger(cam1)||cam1<0||cam1>9||
         !Number.isInteger(cam2)||cam2>9||cameraMode==='dual'&&(cam2<0||cam1===cam2||faceDevice&&faceDevice===deskDevice)||!String(body.title||'').trim()||
         !Number.isInteger(focusMinutes)||focusMinutes<1||focusMinutes>120||
         !Number.isInteger(breakMinutes)||breakMinutes<1||breakMinutes>30){
        sendJson(res,400,{error:'Check the session settings.'});return true;
      }
      baseSeconds=baseScore=0;requestedEnd='';
      current={id:String(body.id||Date.now()),taskId:String(body.taskId||''),title:String(body.title).slice(0,160),mode:body.mode,
        status:'running',phase:'focus',phaseStartSeconds:0,seconds:0,score:0,focus:null,average:null,
        state:body.mode==='timer'?'timer only':'starting',startedAt:Date.now(),
        config:{cameraMode,cam1,cam2,faceDevice,deskDevice,windows:!!body.windows,downloadModel:cameraMode==='dual'&&!!body.downloadModel,emotion:!!body.emotion,focusMinutes,breakMinutes}};
      current.reportedMood=moodLabels.includes(body.mood)?body.mood:null;
      Object.assign(current,focusContext.goalFor(current.taskId,typeof body.goalId==='string'?body.goalId:''));
      insights.start(current);
      coachRequest(null,true);
      if(current.mode==='camera')launch();
    }else if(route==='/api/focus/command'){
      if(!current){sendJson(res,404,{error:'No focus session.'});return true;}
      const command=body.command;
      if(command==='pause'&&['running','starting'].includes(current.status)){
        if(current.mode==='timer'){current.seconds=publicState().seconds;baseSeconds=current.seconds;current.status='paused';}
        else endWorker('paused');
      }else if(command==='break'&&current.status==='running'){beginBreak();
      }else if(command==='resume'&&['paused','break'].includes(current.status)){
        if(moodWritePending){sendJson(res,409,{error:'Mood feedback is being saved. Try again shortly.'});return true;}
        if(['break','ready'].includes(current.phase)){
          current.phaseStartSeconds=current.seconds;current.phase='focus';current.breakEndsAt=null;
          current.tip='';current.action=null;current.tipAt=Date.now();
          coachRequest(null);
        }
        requestedEnd='';
        if(current.mode==='timer'){current.startedAt=Date.now();current.status='running';}
        else launch();
      }else if(command==='stop'){
        if(current.mode==='timer'&&current.status==='running'){current.seconds=publicState().seconds;baseSeconds=current.seconds;}
        insights.finish(current,body.completed===true);
        endWorker('ended',body.completed===true);
      }else if(command==='implemented'&&worker&&current.status==='running'&&current.suggestionToken){
        if(!insights.tried(current,current.suggestionToken,current.action)){
          sendJson(res,409,{error:'A suggestion is already being evaluated or no focus samples are available.'});return true;
        }
        current.triedAction=true;insights.response(current,current.suggestionToken,current.action,'tried');
      }else if(command==='skip'&&worker&&current.status==='running'&&current.suggestionToken&&!current.triedAction){
        insights.response(current,current.suggestionToken,current.action,'skipped');
        issueSuggestion('focus',[current.action]);
      }else if(command==='step'&&Number.isInteger(body.index)&&current.plan?.[body.index]){
        current.planTouched=true;current.plan[body.index].done=!!body.done;
      }else if(command==='feedback'&&current.triedAction&&current.suggestionToken){
        insights.response(current,current.suggestionToken,current.action,null,!!body.helpful);
      }else if(['label','survey','not_phone','suggest'].includes(command)&&worker&&current.status==='running'){
        writeCommand({command,helpful:!!body.helpful,label:body.label,rating:body.rating});
      }else{sendJson(res,400,{error:'Command unavailable.'});return true;}
    }else{sendJson(res,404,{error:'Unknown focus action.'});return true;}
    sendJson(res,200,{session:publicState()});
  }catch(e){sendJson(res,400,{error:'Could not read focus request.'});}
  return true;
}
setInterval(()=>{
  advanceClock();
  if(current&&['running','starting','paused','break'].includes(current.status)&&Date.now()-lastContact>180000){
    if(current.mode==='timer'&&current.status==='running'){current.seconds=publicState().seconds;baseSeconds=current.seconds;}
    endWorker('ended');
  }
},15000).unref();
function shutdown(){insights.flush();if(worker){writeCommand({command:'stop'});const child=worker;setTimeout(()=>child.kill(),3000).unref();}}
module.exports={handleFocus,shutdown};
