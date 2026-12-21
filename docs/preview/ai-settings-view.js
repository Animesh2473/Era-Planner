async function aiSettingsRequest(path,body){
  if(window.eraPreviewProtocol==='file:')throw Error('Start the local planner server to configure AI.');
  const r=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  const data=await r.json();
  if(!r.ok)throw Error(data.error||'Could not connect to the planner server.');
  return data;
}
async function openAISettings(){
  let settings;
  try{settings=await aiSettingsRequest('/api/ai/settings');}
  catch(e){notify(e.message);return;}
  const drafts=Object.fromEntries(Object.entries(settings.providers).map(([id,p])=>[id,{...p,key:'',removeKey:false}]));
  let selectedProvider=settings.active;
  const options=Object.entries(drafts).map(([id,p])=>'<option value="'+id+'">'+esc(p.name)+'</option>').join('');
  openModal('AI provider','<p class="muted">Choose the model used for coaching, task planning and focus suggestions.</p>'+
    '<label class="field">Provider<select id="aiProvider">'+options+'</select></label><div id="aiProviderFields"></div>'+
    '<p class="muted">API keys are saved in the local planner data folder as plain text and excluded from planner backups. Hosted providers may charge for usage.</p>',null,'Save provider',
    '<button type="button" class="button" id="aiBack">Back to settings</button>');
  const form=$('#modalForm'),picker=$('#aiProvider'),container=$('#aiProviderFields'),dialog=$('#modal');
  picker.value=selectedProvider;
  function collect(){
    const p=drafts[selectedProvider];
    p.model=container.querySelector('[name="model"]').value.trim();
    if(container.querySelector('[name="url"]'))p.url=container.querySelector('[name="url"]').value.trim();
    if(container.querySelector('[name="key"]'))p.key=container.querySelector('[name="key"]').value;
    p.removeKey=!!container.querySelector('[name="removeKey"]')?.checked;
    p.consent=!!container.querySelector('[name="consent"]')?.checked;
  }
  function fields(){
    const p=drafts[selectedProvider],custom=['ollama','compatible'].includes(selectedProvider);
    container.innerHTML=(custom?'<label class="field">Server address<input name="url" type="url" required value="'+esc(p.url)+'"></label>':'')+
      '<label class="field">Model name<input name="model" required maxlength="200" list="aiModelList" value="'+esc(p.model)+'" placeholder="Choose or enter a model"><datalist id="aiModelList"></datalist></label>'+
      (selectedProvider!=='ollama'?'<label class="field">API key<input name="key" type="password" autocomplete="new-password" value="'+esc(p.key)+'" placeholder="'+(p.hasKey?'Key saved · leave blank to keep':'Optional for local servers')+'"></label>'+
        (p.hasKey?'<label class="check-line"><input name="removeKey" type="checkbox" '+(p.removeKey?'checked':'')+'> Remove saved key</label>':''):'')+
      '<label class="check-line"><input name="consent" type="checkbox" '+(p.consent?'checked':'')+'> Allow this provider to receive planner text if its server is remote</label>'+
      '<div class="filter-row"><button type="button" class="button" id="aiModels">Load available models</button>'+
      (selectedProvider==='ollama'?'<button type="button" class="button" id="aiPull">Download model</button><button type="button" class="button" id="aiDelete">Delete model</button>':'')+
      '</div><div id="aiModelChoices"></div><p class="muted" id="aiModelStatus" role="status">Models are fetched from the selected server when requested.</p>';
    if(selectedProvider==='ollama'){
      const manage=async action=>{
        collect();const model=container.querySelector('[name="model"]').value.trim(),status=$('#aiModelStatus');
        if(!model){status.textContent='Enter a model name first.';return;}
        if(action==='delete'&&!confirm('Delete '+model+' from this Ollama server? Other apps using it may be affected.'))return;
        status.textContent=action==='pull'?'Downloading model. This can take a while…':'Deleting model…';
        try{
          await aiSettingsRequest('/api/ai/ollama-model',{action,model,url:drafts.ollama.url,...(action==='delete'?{confirm:model}:{})});
          if(status.isConnected)status.textContent=action==='pull'?'Model downloaded.':'Model deleted.';
        }catch(e){if(status.isConnected)status.textContent=e.message;}
      };
      $('#aiPull').onclick=()=>manage('pull');
      $('#aiDelete').onclick=()=>manage('delete');
    }
    $('#aiModels').onclick=async()=>{
      collect();const id=selectedProvider,p=drafts[id],status=$('#aiModelStatus');
      status.textContent='Loading models…';
      try{
        const result=await aiSettingsRequest('/api/ai/models',{id,url:p.url,key:p.key,removeKey:p.removeKey,consent:p.consent});
        if(id!==selectedProvider||!status.isConnected)return;
        const list=container.querySelector('#aiModelList');list.replaceChildren(...result.models.map(m=>new Option(m,m)));
        const choices=$('#aiModelChoices');
        choices.innerHTML=result.models.length?'<label class="field">Available models<select id="aiModelChoice"><option value="">Choose a model</option></select></label>':'';
        if(result.models.length){
          const select=$('#aiModelChoice');
          result.models.forEach(m=>select.add(new Option(m,m)));
          select.value=result.models.includes(p.model)?p.model:'';
          select.onchange=()=>{if(select.value)container.querySelector('[name="model"]').value=select.value;};
        }
        status.textContent=result.models.length?result.models.length+' models available. Choose one above.':'No models found. Enter a model name manually.';
      }catch(e){if(status.isConnected)status.textContent=e.message;}
    };
  }
  picker.onchange=()=>{collect();selectedProvider=picker.value;fields();};
  fields();
  function submit(e){
    e.preventDefault();e.stopImmediatePropagation();collect();
    const p=drafts[selectedProvider];
    const button=form.querySelector('button[type="submit"]');button.disabled=true;
    aiSettingsRequest('/api/ai/settings',{id:selectedProvider,...p}).then(()=>{
      dialog.close();notify('AI provider saved.');
    }).catch(error=>notify(error.message)).finally(()=>{button.disabled=false;});
  }
  form.addEventListener('submit',submit,true);
  dialog.addEventListener('close',()=>form.removeEventListener('submit',submit,true),{once:true});
  $('#aiBack').onclick=()=>{dialog.close();openPlannerSettings();};
}
