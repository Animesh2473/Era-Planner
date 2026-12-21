// Keep a local draft until the website server confirms each save.
const plannerDraftPrefix='era-planner-draft-v1:';
const plannerBoot=window.eraPlannerBootstrap;
const plannerOnline=window.eraPreviewProtocol==='http:'||window.eraPreviewProtocol==='https:';
let plannerRevision=plannerBoot?.revision??null,plannerWrite=null,plannerWriting=false;
let plannerBlocked=false,plannerSaveMessage=plannerBoot?.error?'Saved file needs attention':'';
let plannerDraftKey=plannerDraftPrefix+Math.random().toString(36).slice(2);
try{
  const old=sessionStorage.getItem('era-planner-tab');
  if(old)plannerDraftKey=plannerDraftPrefix+old;
  else sessionStorage.setItem('era-planner-tab',plannerDraftKey.slice(plannerDraftPrefix.length));
}catch(e){}
function plannerValid(s){
  return !!s&&s.tasks&&typeof s.tasks==='object'&&Array.isArray(s.habits)&&
    Array.isArray(s.goals)&&s.reflections&&Array.isArray(s.chat);
}
function readPlannerDraft(k){
  try{return JSON.parse(localStorage.getItem(k));}catch(e){return null;}
}
function plannerDrafts(){
  const drafts=[];
  try{for(let i=0;i<localStorage.length;i++){
    const k=localStorage.key(i);if(k?.startsWith(plannerDraftPrefix)){
      const d=readPlannerDraft(k);if(plannerValid(d?.state))drafts.push({...d,key:k});
    }
  }}catch(e){}
  return drafts.sort((a,b)=>b.at-a.at);
}
function initialPlannerState(){
  if(!plannerOnline){
    try{const s=JSON.parse(localStorage.getItem('era-planner-premium-v1'));return plannerValid(s)?s:null;}catch(e){return null;}
  }
  const draft=readPlannerDraft(plannerDraftKey);
  if(plannerValid(draft?.state)){
    if(draft.revision===plannerRevision&&!plannerBoot?.error){plannerWrite=draft;return draft.state;}
    if(JSON.stringify(draft.state)===JSON.stringify(plannerBoot?.state)){try{localStorage.removeItem(plannerDraftKey);}catch(e){}}
    else{
      // Preserve a conflicting draft for recovery in Settings.
      plannerDraftKey=plannerDraftPrefix+Math.random().toString(36).slice(2);
      try{sessionStorage.setItem('era-planner-tab',plannerDraftKey.slice(plannerDraftPrefix.length));}catch(e){}
    }
  }
  if(plannerValid(plannerBoot?.state))return plannerBoot.state;
  try{const s=JSON.parse(localStorage.getItem('era-planner-premium-v1'));return plannerValid(s)?s:null;}catch(e){return null;}
}
function plannerStorageLabel(){
  if(!plannerOnline)return 'Saved in browser';
  return plannerSaveMessage||'Saved locally';
}
function updatePlannerSaveLabel(){
  const el=document.querySelector('#saveLabel');if(el)el.textContent=plannerStorageLabel();
}
function storeDraft(d){
  try{localStorage.setItem(plannerDraftKey,JSON.stringify(d));}catch(e){}
}
function queuePlannerSave(s){
  if(!plannerOnline)return;
  plannerWrite={state:JSON.parse(JSON.stringify(s)),revision:plannerRevision,at:Date.now()};
  storeDraft(plannerWrite);
  if(plannerBoot?.error){plannerBlocked=true;plannerSaveMessage='Saved file needs attention';updatePlannerSaveLabel();return;}
  if(plannerBlocked){plannerSaveMessage='Save conflict · check Settings';updatePlannerSaveLabel();return;}
  drainPlannerWrites();
}
async function drainPlannerWrites(){
  if(plannerWriting||plannerBlocked||!plannerWrite||!plannerOnline)return;
  plannerWriting=true;plannerSaveMessage='Saving…';updatePlannerSaveLabel();
  try{
    while(plannerWrite&&!plannerBlocked){
      const sent=plannerWrite;
      const r=await fetch('/api/planner/state',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({state:sent.state,revision:plannerRevision})});
      const result=await r.json();
      if(r.status===409){
        const latestResponse=await fetch('/api/planner/state');const latest=await latestResponse.json();
        if(latestResponse.ok&&JSON.stringify(latest.state)===JSON.stringify(sent.state)){
          plannerRevision=latest.revision;
          if(plannerWrite===sent){plannerWrite=null;try{localStorage.removeItem(plannerDraftKey);}catch(e){}}
          else{plannerWrite.revision=plannerRevision;storeDraft(plannerWrite);}
          continue;
        }
        plannerBlocked=true;plannerSaveMessage='Save conflict · check Settings';break;
      }
      if(!r.ok)throw Error(result.error||'Save failed');
      plannerRevision=result.revision;
      if(plannerWrite===sent){
        plannerWrite=null;try{localStorage.removeItem(plannerDraftKey);}catch(e){}
      }else{plannerWrite.revision=plannerRevision;storeDraft(plannerWrite);}
    }
    if(!plannerBlocked)plannerSaveMessage='';
  }catch(e){plannerSaveMessage='Save pending · retrying';}
  finally{plannerWriting=false;updatePlannerSaveLabel();}
}
function initPlannerPersistence(){
  if(!plannerOnline)return;
  if(plannerWrite)drainPlannerWrites();
  else if(!plannerBoot?.state&&!plannerBoot?.error){
    try{
      const legacy=JSON.parse(localStorage.getItem('era-planner-premium-v1'));
      if(plannerValid(legacy))queuePlannerSave(state);
    }catch(e){}
  }
  updatePlannerSaveLabel();
  window.addEventListener('online',drainPlannerWrites);
  setInterval(drainPlannerWrites,10000);
}
document.addEventListener('DOMContentLoaded',initPlannerPersistence);
async function replacePlannerState(s,revision=plannerRevision,discardCurrent=true){
  if(!plannerValid(s))throw Error('Invalid planner backup.');
  if(plannerOnline){
    while(plannerWriting)await new Promise(resolve=>setTimeout(resolve,50));
    const r=await fetch('/api/planner/state',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({state:s,revision})});
    const result=await r.json();
    if(r.status===409)throw Error('Another window changed the planner. Open Saved data to recover your draft.');
    if(!r.ok)throw Error(result.error||'Could not save planner.');
    plannerRevision=result.revision;
  }
  try{localStorage.setItem('era-planner-premium-v1',JSON.stringify(s));if(discardCurrent)localStorage.removeItem(plannerDraftKey);}catch(e){}
  plannerWrite=null;plannerBlocked=false;
}
function openPlannerStorage(){
  const drafts=plannerDrafts();
  const body='<p class="muted">'+esc(plannerStorageLabel())+'</p>'+
    '<p class="muted">'+(plannerOnline?'Planner settings and changes are saved in the local website data folder.':
      'File mode saves changes in this browser only.')+'</p>'+
    (plannerBoot?.error?'<p class="muted">'+esc(plannerBoot.error)+'</p>':'')+
    '<h3>Local recovery drafts</h3>'+(drafts.length?drafts.map(d=>
      '<div class="task"><div class="task-text"><b>'+esc(d.state.name||'Planner draft')+'</b><small>'+esc(new Date(d.at).toLocaleString())+
      '</small></div><button type="button" class="button" data-draft-restore="'+esc(d.key)+'">Restore</button>'+
      '<button type="button" class="button" data-draft-discard="'+esc(d.key)+'">Discard</button></div>').join(''):
      '<p class="muted">No pending drafts.</p>')+
    '<p class="muted">Restoring a draft replaces the saved planner. Export a backup first if you want to keep both versions.</p>';
  openModal('Saved data',body,()=>{},'Done');
}
document.addEventListener('click',async e=>{
  const restore=e.target.closest('[data-draft-restore]'),discard=e.target.closest('[data-draft-discard]');
  if(discard){
    if(confirm('Discard this local draft?')){try{localStorage.removeItem(discard.dataset.draftDiscard);}catch(err){}$('#modal').close();openPlannerStorage();}
  }
  if(restore){
    const k=restore.dataset.draftRestore,d=readPlannerDraft(k);
    if(!plannerValid(d?.state)||!confirm('Replace the saved planner with this draft?'))return;
    try{
      const r=await fetch('/api/planner/state');const latest=await r.json();
      if(!r.ok)throw Error(latest.error||'Could not read saved planner.');
      await replacePlannerState(d.state,latest.revision,k===plannerDraftKey);
      localStorage.removeItem(k);location.reload();
    }catch(err){notify(err.message||'Could not restore the draft.');}
  }
});
