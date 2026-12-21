const plannerThemes={plum:'Plum & rose',ocean:'Ocean blue',sage:'Sage green',lavender:'Lavender',dark:'Dark · Midnight'};
const plannerFonts={
  modern:['Modern','Manrope,"Segoe UI",sans-serif','"DM Sans","Segoe UI",sans-serif'],
  system:['System','"Segoe UI",system-ui,sans-serif','"Segoe UI",system-ui,sans-serif'],
  serif:['Classic serif','Georgia,serif','Georgia,serif'],
  mono:['Monospace','Consolas,"Courier New",monospace','Consolas,"Courier New",monospace']
};
function plannerPreferences(){
  const p=state.preferences||{};
  const index=(v,fallback)=>Number.isInteger(v)&&v>=0&&v<=9?v:fallback;
  const face=index(p.faceIndex,0),desk=index(p.deskIndex,1);
  return {theme:Object.hasOwn(plannerThemes,p.theme)?p.theme:'plum',font:Object.hasOwn(plannerFonts,p.font)?p.font:'modern',
    cameraMode:p.cameraMode==='dual'&&face!==desk?'dual':'face',faceIndex:face,deskIndex:desk,
    faceDevice:typeof p.faceDevice==='string'?p.faceDevice:'',deskDevice:typeof p.deskDevice==='string'?p.deskDevice:'',
    faceName:p.faceName||'',deskName:p.deskName||'',
    downloadModel:!!p.downloadModel};
}
function applyPlannerPreferences(){
  const p=plannerPreferences(),root=document.documentElement;
  root.dataset.theme=p.theme;
  root.style.setProperty('--font',plannerFonts[p.font][1]);
  root.style.setProperty('--body-font',plannerFonts[p.font][2]);
  const themeColor=document.querySelector('meta[name="theme-color"]');
  if(themeColor)themeColor.content=p.theme==='dark'?'#171820':'#f6f1eb';
}
function settingsSelect(label,name,options,value){
  return '<label class="field">'+esc(label)+'<select name="'+name+'">'+Object.entries(options).map(([k,v])=>
    '<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(Array.isArray(v)?v[0]:v)+'</option>').join('')+'</select></label>';
}
function openPlannerSettings(){
  const p=plannerPreferences();
  const body=field('Planner name','name',state.name||'My space','text','required maxlength="30"')+
    settingsSelect('Theme','theme',plannerThemes,p.theme)+settingsSelect('Font','font',plannerFonts,p.font)+
    '<div class="settings-section"><h3>AI provider</h3><p class="muted">Choose a local model or connect an API for planning and coaching.</p><button type="button" class="button" id="settingsAI">Configure AI provider</button></div>'+
    '<div class="settings-section"><h3>Focus cameras</h3><p class="muted">Face camera only is the default. Camera changes apply to the next focus session.</p></div>'+
    settingsSelect('Camera mode','cameraMode',{face:'Face camera only',dual:'Face and desk cameras'},p.cameraMode)+
    '<label class="field">Person / face webcam<select name="faceDevice"><option value="">Automatic / index</option></select></label>'+
    field('Person / face webcam index','faceIndex',p.faceIndex,'number','min="0" max="9" step="1" required')+
    '<div id="deskSettings" '+(p.cameraMode==='dual'?'':'hidden')+'>'+
    '<label class="field">Desk webcam<select name="deskDevice"><option value="">Automatic / index</option></select></label>'+
    field('Desk webcam index','deskIndex',p.deskIndex,'number','min="0" max="9" step="1" required')+
    '<label class="check-line"><input name="downloadModel" type="checkbox" '+(p.downloadModel?'checked':'')+'> Allow desk object model download if missing</label></div>'+
    '<p class="muted" id="deviceListStatus">Looking for named webcams…</p>';
  openModal('Planner settings',body,f=>{
    const name=f.get('name').trim();
    const faceDevice=f.get('faceDevice')||'',deskDevice=f.get('cameraMode')==='dual'?(f.get('deskDevice')||''):p.deskDevice;
    state.name=name||'My space';
    state.preferences={theme:f.get('theme'),font:f.get('font'),cameraMode:f.get('cameraMode'),
      faceIndex:Number(f.get('faceIndex')),deskIndex:Number(f.get('deskIndex')??p.deskIndex),
      faceDevice,deskDevice,faceName:deviceNames.get(faceDevice)||(faceDevice===p.faceDevice?p.faceName:''),
      deskName:deviceNames.get(deskDevice)||(deskDevice===p.deskDevice?p.deskName:''),
      downloadModel:!!f.get('downloadModel')};
    save();applyPlannerPreferences();render();notify('Settings saved.');
  },'Save settings','<button type="button" class="button" id="settingsBackup">Planner backup</button><button type="button" class="button" id="settingsStorage">Saved data</button>');
  const form=$('#modalForm'),mode=form.elements.cameraMode,face=form.elements.faceIndex,desk=form.elements.deskIndex;
  const faceSelect=form.elements.faceDevice,deskSelect=form.elements.deskDevice,deviceNames=new Map();
  if(p.faceDevice)faceSelect.add(new Option(p.faceName||'Saved webcam',p.faceDevice,true,true));
  if(p.deskDevice)deskSelect.add(new Option(p.deskName||'Saved webcam',p.deskDevice,true,true));
  function syncCameras(){
    const dual=mode.value==='dual';
    $('#deskSettings').hidden=!dual;
    $('#deskSettings').querySelectorAll('input').forEach(el=>el.disabled=!dual);
    desk.setCustomValidity(dual&&(face.value===desk.value||faceSelect.value&&faceSelect.value===deskSelect.value)?'Choose different webcams.':'');
  }
  mode.onchange=syncCameras;
  face.oninput=()=>{faceSelect.value='';syncCameras();};
  desk.oninput=()=>{deskSelect.value='';syncCameras();};
  faceSelect.onchange=()=>{const o=faceSelect.selectedOptions[0];if(o?.dataset.index!==undefined)face.value=o.dataset.index;syncCameras();};
  deskSelect.onchange=()=>{const o=deskSelect.selectedOptions[0];if(o?.dataset.index!==undefined)desk.value=o.dataset.index;syncCameras();};
  syncCameras();
  if(window.eraPreviewProtocol!=='file:')fetch('/api/focus/devices').then(r=>r.json()).then(data=>{
    if(!faceSelect.isConnected)return;
    const devices=Array.isArray(data.devices)?data.devices:[];
    for(const d of devices){
      deviceNames.set(d.id,d.name);
      for(const select of [faceSelect,deskSelect]){
        let option=Array.from(select.options).find(o=>o.value===d.id);
        if(!option){option=new Option(d.name+(d.virtual?' (virtual)':''),d.id);select.add(option);}
        else option.textContent=d.name+(d.virtual?' (virtual)':'');
        option.dataset.index=String(d.index);
      }
    }
    $('#deviceListStatus').textContent=devices.length?'Choose webcams by name. Virtual cameras are labeled.':
      'Named webcams unavailable. Use the index fields or check FFmpeg.';
  }).catch(()=>{if(faceSelect.isConnected)$('#deviceListStatus').textContent='Named webcams unavailable. Use the index fields.';});
  else $('#deviceListStatus').textContent='Named webcams require the local planner server.';
  $('#settingsBackup').onclick=()=>{$('#modal').close();backupProfile();};
  $('#settingsAI').onclick=()=>{$('#modal').close();openAISettings();};
  $('#settingsStorage').onclick=()=>{$('#modal').close();openPlannerStorage();};
}
$('#settingsButton').onclick=openPlannerSettings;
$('#profileButton').onclick=openPlannerSettings;
$('#topProfile').onclick=openPlannerSettings;
applyPlannerPreferences();
