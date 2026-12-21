let focusSession=null,focusReceived=0,focusSignature='',dockCollapsed=false,focusPollBusy=false;
let fileTimer=false,dismissedFocus='';
const moodNames={angry:'Frustrated / angry',disgust:'Uncomfortable',fear:'Anxious / fearful',
  happy:'Happy',sad:'Sad',surprise:'Surprised',neutral:'Neutral'};
const moodOptions=()=>'<option value="" selected disabled>Choose your mood</option>'+
  Object.entries(moodNames).map(([value,label])=>'<option value="'+value+'">'+esc(label)+'</option>').join('');
const dock=$('#focusDock');
const focusActive=()=>focusSession&&['running','starting','stopping','paused','break'].includes(focusSession.status);
const taskFocusId=(day,tid)=>'task:'+day+':'+tid;
function focusButtonFor(title,tid){
  const b=document.createElement('button');
  b.type='button';b.className='task-focus';b.textContent='Start focus';
  b.dataset.focusTask=tid;b.dataset.focusTitle=title;
  b.setAttribute('aria-label','Focus on '+title);
  return b;
}
function attachFocusButtons(){
  const main=$('#main');
  main.querySelectorAll('input[data-task]').forEach(input=>{
    const row=input.closest('.task'),t=tasksFor(input.dataset.date).find(x=>x.id===input.dataset.task);
    if(row&&t&&!t.done&&!row.querySelector('.task-focus'))row.append(focusButtonFor(t.title,taskFocusId(input.dataset.date,t.id)));
  });
  main.querySelectorAll('.board-card').forEach(row=>{
    const move=row.querySelector('[data-fx="move-card"]'),remove=row.querySelector('[data-fx="remove-card"]');
    const c=extra.cards.find(x=>x.id===remove?.dataset.id);
    if(c&&c.col!=='done'&&!row.querySelector('.task-focus'))row.append(focusButtonFor(c.text,'board:'+c.id));
  });
  main.querySelectorAll('[data-fx-check="milestone"]').forEach(input=>{
    const row=input.closest('.task'),m=extra.milestones.find(x=>x.id===input.dataset.id);
    if(row&&m&&!m.done&&!row.querySelector('.task-focus'))row.append(focusButtonFor(m.text,'milestone:'+m.id));
  });
  main.querySelectorAll('[data-custom-check]').forEach(input=>{
    const row=input.closest('label'),l=layoutFor(),b=l.blocks.find(x=>x.id===input.dataset.customCheck),item=b?.items[Number(input.dataset.index)];
    if(row&&item&&!item.done&&!row.querySelector('.task-focus'))row.append(focusButtonFor(item.text,'custom:'+b.id+':'+input.dataset.index));
  });
}
const renderWithoutFocus=render;
render=function(){renderWithoutFocus();attachFocusButtons();};
function setupFocus(title='',taskId=''){
  if(focusActive()){dockCollapsed=false;drawDock();notify('End the current session first.');return;}
  const prefs=plannerPreferences();
  const body=field('Task name','title',title,'text','required maxlength="160"')+
    '<label class="field">How are you feeling? (optional)<select name="mood"><option value="">Prefer not to say</option>'+
    Object.entries(moodNames).map(([v,n])=>'<option value="'+v+'">'+esc(n)+'</option>').join('')+'</select></label>'+
    field('Focus block (minutes)','focusMinutes','25','number','min="1" max="120" required')+
    field('Break (minutes)','breakMinutes','5','number','min="1" max="30" required')+
    '<label class="field">Tracking mode<select name="mode" id="focusMode"><option value="camera">Camera-assisted focus</option><option value="timer">Timer only</option></select></label>'+
    '<div id="cameraOptions"><p class="muted">Camera mode estimates screen attention locally. Live previews appear in this planner. Video is not saved or sent to the AI provider.</p>'+
    '<p class="muted">'+esc(prefs.cameraMode==='face'?'Face camera only · '+(prefs.faceName||'webcam '+prefs.faceIndex):
      'Face · '+(prefs.faceName||'webcam '+prefs.faceIndex)+' · desk · '+(prefs.deskName||'webcam '+prefs.deskIndex))+'. Change cameras in Settings.</p>'+
    '<label class="check-line"><input type="checkbox" name="windows" checked> Show open apps and browser tabs; track active windows and input timing on Windows</label>'+
    '<label class="check-line"><input type="checkbox" name="emotion" checked> Estimate facial expressions locally and offer optional mood check-ins</label>'+
    '<label class="check-line"><input type="checkbox" name="consent" required> Allow camera use during this session</label></div>'+
    '<p class="muted">Camera tracking requires the local planner server and Python setup in README.md. Timer only does not estimate focus.</p>';
  openModal('Start a focus session',body,f=>{
    const name=f.get('title').trim(),mode=f.get('mode');
    if(!name)return;
    if(mode==='camera'&&!f.get('consent')){setTimeout(()=>notify('Camera permission must be selected to start.'),0);return;}
    if(mode==='camera'&&window.eraPreviewProtocol==='file:'){setTimeout(focusSetupHelp,0);return;}
    startFocus({id:id(),taskId:taskId||'manual:'+id(),title:name,mode,mood:f.get('mood'),focusMinutes:Number(f.get('focusMinutes')),breakMinutes:Number(f.get('breakMinutes')),
      cameraMode:prefs.cameraMode,cam1:prefs.faceIndex,cam2:prefs.cameraMode==='dual'?prefs.deskIndex:-1,
      faceDevice:prefs.faceDevice,deskDevice:prefs.deskDevice,
      windows:!!f.get('windows'),emotion:!!f.get('emotion'),downloadModel:prefs.downloadModel});
  },'Start session','<button type="button" class="button" id="focusHistoryButton">Recent sessions</button><button type="button" class="button" id="moodDayButton">Mood of the day</button>');
  $('#focusHistoryButton').onclick=()=>{$('#modal').close();showFocusHistory();};
  $('#moodDayButton').onclick=()=>{$('#modal').close();showMoodDay();};
  $('#focusMode').onchange=()=>{
    const camera=$('#focusMode').value==='camera';
    $('#cameraOptions').hidden=!camera;
    $('#cameraOptions').querySelectorAll('input').forEach(el=>el.disabled=!camera);
  };
}
async function sendMoodFeedback(scope,label,day){
  try{
    const response=await fetch('/api/focus/mood',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scope,label,day})});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'Could not save mood feedback.');
    notify('Mood feedback submitted.');
  }catch(e){notify(e.message||'Could not save mood feedback.');}
}
function rateLiveMood(){
  const mood=focusSession?.mood;
  if(!mood)return;
  openModal('How are you feeling?','<p class="muted">The camera estimated '+esc(mood.uncertain?'an uncertain expression':moodNames[mood.label]||'an uncertain expression')+
    '. Your own description helps adjust future estimates.</p><label class="field">Your mood<select name="mood" required>'+moodOptions()+'</select></label>',
    f=>sendMoodFeedback('live',f.get('mood')),'Save mood');
}
async function showMoodDay(){
  if(window.eraPreviewProtocol==='file:'){notify('Open the local planner for mood summaries.');return;}
  try{
    const response=await fetch('/api/focus/mood'),data=await response.json(),m=data.mood;
    if(!response.ok)throw Error();
    if(!m){openModal('Mood of the day','<p class="muted">No expression samples yet today. Start a camera session with expression estimates enabled.</p>',()=>{},'Close');return;}
    const estimate=m.uncertain?'Mixed or uncertain':moodNames[m.label]||'Uncertain';
    openModal('Mood of the day','<p class="muted">Suggested from '+Number(m.samples)+' camera samples today · '+esc(estimate)+'. Facial expressions can differ from how you feel.</p>'+
      (m.confirmed?'<p>Last self-report · '+esc(moodNames[m.confirmed])+'</p>':'')+
      '<label class="field">How did you actually feel today?<select name="mood" required>'+moodOptions()+'</select></label>',
      f=>sendMoodFeedback('day',f.get('mood'),m.day),'Save my mood');
  }catch(e){notify('Could not load the daily mood summary.');}
}
function focusSetupHelp(){
  openModal('Camera setup needed','<p class="muted">This page was opened as a file. Camera-assisted focus needs the local planner server and Python dependencies.</p>'+
    '<p class="muted">Open the local planner below. If it is not running, double-click Start Planner.cmd in the planner folder.</p>'+
    '<div class="filter-row"><a class="button primary" href="http://127.0.0.1:8766" target="_blank" rel="noopener">Open local planner</a></div>'+
    '<p class="muted">Your file and local-server plans have separate storage. Use your profile to export and import your plan.</p>',()=>{},'Close');
}
function showFocusHistory(){
  const history=extra.focusHistory||[];
  openModal('Recent focus sessions',history.length?'<div class="list">'+history.map(s=>
    '<div class="task"><div class="task-text"><b>'+esc(s.title)+'</b><small>'+esc(new Date(s.at).toLocaleString())+
    ' · '+timeLabel(s.seconds)+' · '+(s.mode==='camera'?'Camera':'Timer')+'</small></div></div>').join('')+'</div>':
    '<p class="muted">Completed sessions will appear here.</p>',()=>{},'Close');
}
async function requestFocus(route,body){
  const response=await fetch('/api/focus/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined);
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Focus service unavailable.');
  return data.session;
}
function acceptFocus(s){
  if(s&&s.id===dismissedFocus&&['ended','error'].includes(s.status)){focusSession=null;drawDock();return;}
  focusSession=s;focusReceived=Date.now();
  if(s&&['ended','error'].includes(s.status)){
    const history=extra.focusHistory||=([]);
    if(!history.some(x=>x.id===s.id)){
      history.unshift({id:s.id,title:s.title,mode:s.mode,seconds:s.seconds||0,score:s.score||0,status:s.status,at:new Date().toISOString()});
      history.splice(50);save();
    }
  }
  drawDock();
}
async function startFocus(config){
  dockCollapsed=false;
  if(window.eraPreviewProtocol==='file:'){
    fileTimer=true;
    const s={...config,config,status:'running',phase:'focus',phaseStartSeconds:0,seconds:0,score:0,focus:null,state:'timer only',startedAt:Date.now(),
      plan:[{text:'Define the outcome for '+config.title+'.',done:false},{text:'Work on one small piece.',done:false},{text:'Review progress and note the next step.',done:false}],
      coachStatus:'Built-in steps · local server required for coaching'};
    try{sessionStorage.setItem('era-file-focus',JSON.stringify(s));}catch(e){}
    acceptFocus(s);return;
  }
  try{fileTimer=false;acceptFocus(await requestFocus('start',config));}
  catch(e){notify(e.message||'Could not start focus. Run the local planner server.');}
}
function fileCommand(command,values={}){
  const s=focusSession;if(!s)return;
  if(command==='step'&&s.plan?.[values.index])s.plan[values.index].done=!!values.done;
  if(command==='pause'&&s.status==='running'){s.seconds+=(Date.now()-s.startedAt)/1000;s.status='paused';}
  if(command==='break'&&s.status==='running'){
    s.seconds+=(Date.now()-s.startedAt)/1000;s.status='break';s.phase='break';s.breakEndsAt=Date.now()+s.breakMinutes*60000;
  }
  if(command==='resume'&&['paused','break'].includes(s.status)){
    if(['break','ready'].includes(s.phase)){s.phaseStartSeconds=s.seconds;s.phase='focus';s.breakEndsAt=null;}
    s.startedAt=Date.now();s.status='running';
  }
  if(command==='stop'){if(s.status==='running')s.seconds+=(Date.now()-s.startedAt)/1000;s.status='ended';}
  try{sessionStorage.setItem('era-file-focus',JSON.stringify(s));}catch(e){}
  acceptFocus(s);
}
async function focusCommand(command,values={}){
  if(!focusSession)return;
  if(fileTimer){fileCommand(command,values);return;}
  try{acceptFocus(await requestFocus('command',{command,...values}));}
  catch(e){notify(e.message||'Focus service unavailable.');}
}
async function completeFocusedTask(){
  const s=focusSession;if(!s)return;
  try{
    if(fileTimer)fileCommand('stop');
    else acceptFocus(await requestFocus('command',{command:'stop',completed:true}));
    const [kind,a,b]=String(s.taskId||'').split(':');
    if(kind==='task')setTaskDone(a,b,true);
    if(kind==='board'){const c=extra.cards.find(x=>x.id===a);if(c)c.col='done';}
    if(kind==='milestone'){const m=extra.milestones.find(x=>x.id===a);if(m)m.done=true;}
    if(kind==='custom'){for(const l of Object.values(state.extra.layouts||{})){
      const item=l.blocks?.find(x=>x.id===a)?.items?.[Number(b)];if(item)item.done=true;
    }}
    save();render();notify('Task marked complete.');
  }catch(e){notify(e.message||'Could not complete the task.');}
}
async function pollFocus(){
  if(fileTimer){
    if(focusSession?.status==='running'&&focusSession.mode==='timer'&&
       focusSession.seconds+(Date.now()-focusSession.startedAt)/1000-focusSession.phaseStartSeconds>=focusSession.focusMinutes*60)fileCommand('break');
    if(focusSession?.status==='break'&&Date.now()>=focusSession.breakEndsAt){
      focusSession.status='paused';focusSession.phase='ready';acceptFocus(focusSession);
    }
    if(focusSession)updateDockValues();
    return;
  }
  if(window.eraPreviewProtocol==='file:'||focusPollBusy)return;
  focusPollBusy=true;
  try{const s=await requestFocus('status');if(s||focusSession)acceptFocus(s);}
  catch(e){}finally{focusPollBusy=false;}
}
function timeLabel(seconds){
  const s=Math.max(0,Math.floor(seconds||0));
  return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
}
function updateDockValues(){
  const s=focusSession;if(!s)return;
  let seconds=s.seconds||0;
  if(s.mode==='timer'&&s.status==='running'){
    seconds=fileTimer?seconds+(Date.now()-s.startedAt)/1000:seconds+(Date.now()-focusReceived)/1000;
  }
  const blockMinutes=s.config?.focusMinutes||s.focusMinutes||25;
  const remaining=s.status==='break'?Math.max(0,(s.breakEndsAt-Date.now())/1000):Math.max(0,blockMinutes*60-(seconds-(s.phaseStartSeconds||0)));
  const values={time:timeLabel(seconds),focus:s.focus==null?'—':s.focus+'%',state:s.status==='paused'?'paused':s.phone?'phone detected':s.state||s.status,
    activity:s.activity||'untracked',score:Number(s.score||0).toFixed(1),average:s.average==null?'—':s.average+'%',
    remaining:timeLabel(remaining)};
  Object.entries(values).forEach(([k,v])=>{const el=dock.querySelector('[data-focus-value="'+k+'"]');if(el)el.textContent=v;});
  const meter=dock.querySelector('[data-focus-meter]');
  if(meter){if(s.focus==null)meter.removeAttribute('value');else meter.value=Math.max(0,Math.min(100,s.focus));}
  const stage=dock.querySelector('[data-focus-stage]');if(stage)stage.textContent=s.stage||'Preparing camera…';
}
function dockButton(label,command){return '<button class="button" data-focus-command="'+command+'">'+label+'</button>'}
function drawDock(){
  const s=focusSession;
  $('#focusButton').textContent=focusActive()?'Focus active':'Focus';
  if(!s){dock.hidden=true;focusSignature='';return;}
  dock.hidden=false;
  const signature=[s.id,s.status,s.tipAt,s.triedAction,s.trialResult?.delta,s.error,s.notice,s.windows,s.desk,dockCollapsed,s.ask,s.coachStatus,s.nextAction,
    s.mood?.label,s.mood?.uncertain,s.moodStatus,s.status==='ended'?JSON.stringify(s.moodDay):'',JSON.stringify(s.plan)].join('|');
  if(signature!==focusSignature){
    focusSignature=signature;
    const active=focusActive();
    dock.innerHTML='<div class="focus-dock-head"><div><div class="eyebrow">'+(s.mode==='camera'?'Camera-assisted focus':'Timer only')+'</div><b>'+esc(s.title)+'</b></div>'+
      '<button class="icon-button" data-focus-ui="collapse" aria-label="Toggle focus panel">'+(dockCollapsed?'+':'−')+'</button></div>'+
      (dockCollapsed?'':'<div class="focus-dock-body"><div class="focus-metrics"><div><small>Task time</small><b data-focus-value="time"></b></div>'+
        '<div><small>'+(s.status==='break'?'Break remaining':'Block remaining')+'</small><b data-focus-value="remaining"></b></div>'+
        (s.mode==='camera'?'<div><small>Focus estimate</small><b data-focus-value="focus"></b></div><div><small>Recent average</small><b data-focus-value="average"></b></div><div><small>Focused minutes</small><b data-focus-value="score"></b></div>':'')+'</div>'+
        (s.mode==='camera'?'<progress class="focus-meter" data-focus-meter max="100" aria-label="Live focus estimate"></progress>':'')+
        (s.mode==='camera'&&s.config?.emotion&&s.status==='running'?'<div class="focus-tip"><b>Expression estimate</b><p>'+
          (s.mood?(s.mood.uncertain?'Uncertain':esc(moodNames[s.mood.label]||'Uncertain')):
            esc(s.moodStatus==='loading'?'Loading expression model…':s.moodStatus==='ready'?'Waiting for a clear face…':s.moodStatus||'Waiting…'))+
          '</p><p class="muted">An estimate of expression. Your own mood may differ.</p>'+
          (s.mood?'<button class="inline-remove" data-focus-ui="rate-mood">Correct mood</button>':'')+'</div>':'')+
        (s.status==='starting'?'<p class="muted" data-focus-stage></p>':'')+
        (s.mode==='camera'&&['starting','running'].includes(s.status)?
          '<div class="live-camera"><div class="eyebrow">Live face camera'+(s.cameraNames?.face?' · '+esc(s.cameraNames.face):'')+'</div><div class="camera-view"><img data-live-camera="face" alt="Live face camera" hidden><span data-camera-wait="face">Waiting for camera…</span></div>'+
          ((s.config?.cameraMode==='dual'||!s.config?.cameraMode&&s.config?.cam2>=0)?'<div class="eyebrow">Live desk camera'+(s.cameraNames?.desk?' · '+esc(s.cameraNames.desk):'')+'</div><div class="camera-view"><img data-live-camera="desk" alt="Live desk camera" hidden><span data-camera-wait="desk">Waiting for desk camera…</span></div>':'')+'</div>'+
          ((s.windows||s.config?.windows)?'<div class="live-windows"><div class="eyebrow">Open apps &amp; browser tabs</div><p class="muted" data-active-window></p><div class="window-list" id="liveWindowList"></div><button class="inline-remove" data-focus-ui="windows">View full list</button></div>':''):'')+
        '<p class="muted"><span data-focus-value="state"></span>'+(s.mode==='camera'?' · <span data-focus-value="activity"></span>':'')+'</p>'+
        (s.plan?.length?'<div class="focus-tip"><b>Task steps</b><p class="muted">'+esc(s.coachStatus||'')+'</p>'+
          s.plan.map((step,i)=>'<label class="check-line"><input type="checkbox" data-focus-step="'+i+'" '+(step.done?'checked':'')+'> '+esc(step.text)+'</label>').join('')+'</div>':'')+
        (s.nextAction?'<p class="muted"><b>Next action</b> · '+esc(s.nextAction)+'</p>':'')+
        (s.status==='ended'&&s.moodDay?'<div class="focus-tip"><b>Mood of the day</b><p>'+
          esc(s.moodDay.confirmed?moodNames[s.moodDay.confirmed]:s.moodDay.uncertain?'Mixed or uncertain':moodNames[s.moodDay.label]||'Uncertain')+
          '</p><p class="muted">Review or correct this suggestion below.</p></div>':'')+
        (s.error?'<p class="focus-tip">'+esc(s.error)+' See README.md for setup.</p>':'')+
        (s.notice?'<p class="muted">'+esc(s.notice)+'</p>':'')+
        (s.tip?'<div class="focus-tip"><b>Suggestion</b>'+
          (s.tipReason==='expression'?'<p class="muted">If this expression estimate matches how you feel, consider this option.</p>':'')+
          '<p>'+esc(s.tip)+'</p>'+
          (s.action&&s.status==='running'?'<div class="filter-row">'+
            (s.trialResult?'<span class="muted">Follow-up · '+(s.trialResult.delta>=0?'+':'')+Math.round(s.trialResult.delta)+' points</span>':
              s.triedAction?'<span class="muted">Trying this · measuring the next 45 seconds</span>':'<button class="inline-remove" data-focus-command="implemented">I tried this</button>')+
            (!s.triedAction?'<button class="inline-remove" data-focus-command="skip">Skip · suggest another</button>':
              '<button class="inline-remove" data-focus-feedback="yes">Helpful</button><button class="inline-remove" data-focus-feedback="no">Not helpful</button>')+'</div>':'')+'</div>':'')+
        (s.mode==='camera'&&s.status==='running'?'<div class="filter-row"><button class="inline-remove" data-focus-ui="survey">Rate my focus</button>'+
          '<button class="inline-remove" data-focus-command="suggest">Suggest now</button>'+
          (s.windows?'<button class="inline-remove" data-focus-ui="label">Label activity</button>':'')+
          (s.config?.cameraMode==='dual'?'<button class="inline-remove" data-focus-command="not_phone">Mark not a phone</button>':'')+'</div>':'')+
        '<div class="filter-row">'+(active?'<button class="inline-remove" data-focus-ui="check-in">How I feel</button><button class="inline-remove" data-focus-ui="complete">Task completed</button>':'')+'<button class="inline-remove" data-focus-ui="mood-day">Mood of the day</button></div>'+
        '<div class="filter-row">'+(active?
          (['paused','break'].includes(s.status)?dockButton('Resume','resume'):s.status==='stopping'?'':dockButton('Pause','pause')+dockButton('Take break','break'))+
          dockButton('End session','stop'): '<button class="button" data-focus-ui="dismiss">Close</button>')+'</div></div>');
  }
  updateDockValues();
  updateLiveWindows();
  if(!dockCollapsed)updateCameraPreview();
}
let frameRequest=false,windowSignature='',liveWindowData=[];
async function updateCameraPreview(){
  const s=focusSession;
  if(frameRequest||!s||s.mode!=='camera'||!['starting','running'].includes(s.status)||dockCollapsed)return;
  frameRequest=true;
  try{
    const response=await fetch('/api/focus/frames',{cache:'no-store'});
    if(!response.ok)return;
    const frames=await response.json();
    if(focusSession?.id!==s.id||!['starting','running'].includes(focusSession.status))return;
    ['face','desk'].forEach(kind=>{
      const img=dock.querySelector('[data-live-camera="'+kind+'"]'),wait=dock.querySelector('[data-camera-wait="'+kind+'"]');
      if(!img)return;
      if(frames[kind]){
        if(img.dataset.stamp!==String(frames.at)){img.src='data:image/jpeg;base64,'+frames[kind];img.dataset.stamp=String(frames.at);}
        img.hidden=false;if(wait)wait.hidden=true;
      }else if(wait){wait.hidden=false;}
    });
  }catch(e){}finally{frameRequest=false;}
}
function windowListMarkup(windows){
  if(!windows.length)return '<p class="muted">Waiting for open windows…</p>';
  return windows.map(w=>'<details open class="window-group"><summary>'+esc(w.app)+' · '+esc(w.title)+'</summary>'+
    (Array.isArray(w.tabs)&&w.tabs.length?'<ul>'+w.tabs.map(t=>'<li>'+esc(t)+'</li>').join('')+'</ul>':
      w.browser?'<p class="muted">This browser did not expose its tab names.</p>':'')+'</details>').join('');
}
function updateLiveWindows(){
  const s=focusSession,list=dock.querySelector('#liveWindowList');
  if(!s||!list)return;
  const active=dock.querySelector('[data-active-window]');
  if(active)active.textContent=s.activeTitle?'Active: '+s.activeTitle:'Waiting for active window…';
  liveWindowData=Array.isArray(s.openWindows)?s.openWindows:[];
  const signature=JSON.stringify([liveWindowData,s.windowError]);
  if(signature!==windowSignature||!list.children.length){
    windowSignature=signature;
    list.innerHTML=s.windowError?'<p class="muted">'+esc(s.windowError)+'</p>':windowListMarkup(liveWindowData);
  }
}
$('#focusButton').onclick=()=>{if(focusActive()){dockCollapsed=!dockCollapsed;drawDock();}else setupFocus();};
document.addEventListener('change',e=>{
  const step=e.target.closest('[data-focus-step]');
  if(step)focusCommand('step',{index:Number(step.dataset.focusStep),done:step.checked});
});
document.addEventListener('click',e=>{
  const task=e.target.closest('[data-focus-task]');
  if(task){e.preventDefault();setupFocus(task.dataset.focusTitle,task.dataset.focusTask);return;}
  const b=e.target.closest('[data-focus-command],[data-focus-ui],[data-focus-feedback]');if(!b)return;
  const d=b.dataset;
  if(d.focusCommand){focusCommand(d.focusCommand);return;}
  if(d.focusFeedback){focusCommand('feedback',{helpful:d.focusFeedback==='yes'});notify('Feedback sent.');return;}
  if(d.focusUi==='collapse'){dockCollapsed=!dockCollapsed;drawDock();}
  if(d.focusUi==='rate-mood')rateLiveMood();
  if(d.focusUi==='complete')completeFocusedTask();
  if(d.focusUi==='check-in'){
    openModal('How are you feeling?','<label class="field">Your feeling<select name="mood" required>'+moodOptions()+'</select></label>',
      async f=>{try{acceptFocus(await requestFocus('check-in',{label:f.get('mood')}));notify('Check-in saved.');}
        catch(err){notify(err.message);}},'Save check-in');
  }
  if(d.focusUi==='mood-day')showMoodDay();
  if(d.focusUi==='dismiss'){
    dismissedFocus=focusSession?.id||'';
    if(fileTimer){try{sessionStorage.removeItem('era-file-focus');}catch(e){}}
    focusSession=null;dock.hidden=true;$('#focusButton').textContent='Focus';
  }
  if(d.focusUi==='survey'){
    openModal('How focused were you?','<label class="field">Your rating<select name="rating">'+[1,2,3,4,5].map(n=>'<option value="'+n+'" '+(n===3?'selected':'')+'>'+n+' / 5</option>').join('')+'</select></label>',
      f=>focusCommand('survey',{rating:Number(f.get('rating'))}),'Submit rating');
  }
  if(d.focusUi==='label'){
    openModal('Label activity','<p class="muted">Choose the label that best fits '+esc(focusSession.labelTarget||'your last external window')+'.</p>'+
      '<label class="field">Activity<select name="label"><option value="productive">Productive</option><option value="neutral">Neutral</option><option value="distracting">Distracting</option></select></label>',
      f=>focusCommand('label',{label:f.get('label')}),'Save label');
  }
  if(d.focusUi==='windows'){
    openModal('Open apps & browser tabs','<div class="full-window-list">'+windowListMarkup(liveWindowData)+'</div>',()=>{},'Close');
  }
});
document.addEventListener('change',e=>{
  const el=e.target,d=el.dataset;if(!el.checked)return;
  const completed=d.task?taskFocusId(d.date,d.task):d.fxCheck==='milestone'?'milestone:'+d.id:d.customCheck?'custom:'+d.customCheck+':'+d.index:'';
  if(completed){
    if(focusActive()&&completed===focusSession.taskId)focusCommand('stop',{completed:true});
    else if(window.eraPreviewProtocol!=='file:')requestFocus('complete',{taskId:completed}).catch(()=>{});
  }
});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-fx="move-card"][data-to="done"]');
  if(b&&focusActive()&&focusSession.taskId==='board:'+b.dataset.id)focusCommand('stop',{completed:true});
  else if(b&&window.eraPreviewProtocol!=='file:')requestFocus('complete',{taskId:'board:'+b.dataset.id}).catch(()=>{});
  const start=e.target.closest('[data-fx="move-card"][data-to="doing"]');
  if(start){const c=extra.cards.find(x=>x.id===start.dataset.id);if(c)setupFocus(c.text,'board:'+c.id);}
});
window.addEventListener('pagehide',()=>{
  if(!fileTimer&&focusActive()&&navigator.sendBeacon){
    navigator.sendBeacon('/api/focus/command',new Blob([JSON.stringify({command:'stop'})],{type:'application/json'}));
  }
});
if(window.eraPreviewProtocol==='file:'){
  try{const s=JSON.parse(sessionStorage.getItem('era-file-focus'));if(s){fileTimer=true;acceptFocus(s);}}catch(e){}
}else pollFocus();
setInterval(pollFocus,2000);
setInterval(updateDockValues,1000);
render();

// Move existing browser plans between the file and local-server versions.
function exportPlanner(){
  const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='era-planner-backup.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function backupProfile(){
  openModal('Your space',field('Space name','name',state.name,'text','required maxlength="30"')+
    '<p class="muted">Export your planner to move it between the file and local-server versions.</p>'+
    '<div class="filter-row"><button type="button" class="button" id="exportPlanner">Export planner</button></div>'+
    '<label class="field">Import a planner backup<input type="file" id="importPlanner" accept=".json,application/json"></label>',
    f=>{state.name=f.get('name').trim()||'My space';save();render();notify('Profile saved.');});
  $('#exportPlanner').onclick=exportPlanner;
  $('#importPlanner').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
      const data=JSON.parse(await file.text());
      if(!data||typeof data.tasks!=='object'||!Array.isArray(data.habits)||!Array.isArray(data.goals)||
         !data.reflections||!Array.isArray(data.chat))throw Error('Invalid backup');
      $('#modal').close();
      openModal('Replace this planner?','<p class="muted">Importing replaces the current saved planner. Export it first if you want to keep it.</p>',async()=>{
        try{await replacePlannerState(data);location.reload();}
        catch(err){notify(err.message||'Could not save the imported plan.');}
      },'Import backup');
    }catch(err){notify('This is not a valid Era Planner backup.');}
  };
}
$('#profileButton').onclick=backupProfile;
$('#topProfile').onclick=backupProfile;

