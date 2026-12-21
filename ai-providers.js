const fs=require('node:fs');
const path=require('node:path');
const providers={
  ollama:{name:'Ollama',url:'http://127.0.0.1:11434',model:'gemma2:2b'},
  compatible:{name:'LM Studio / OpenAI-compatible',url:'http://127.0.0.1:1234/v1',model:''},
  openai:{name:'OpenAI',url:'https://api.openai.com/v1',model:'gpt-4o-mini'},
  anthropic:{name:'Anthropic',url:'https://api.anthropic.com/v1',model:'claude-sonnet-4-6'},
  gemini:{name:'Google Gemini',url:'https://generativelanguage.googleapis.com/v1beta',model:'gemini-2.5-flash'},
  mistral:{name:'Mistral',url:'https://api.mistral.ai/v1',model:'mistral-small-latest'}
};
const file=()=>path.join(process.env.PLANNER_DATA_DIR||path.join(__dirname,'planner-data'),'ai-settings.json');
function read(){
  let saved={};
  try{saved=JSON.parse(fs.readFileSync(file(),'utf8'));}catch(e){
    if(e.code!=='ENOENT')throw Error('Could not read AI settings.');
    try{
      const legacy=JSON.parse(fs.readFileSync(path.join(__dirname,'focus.local.json'),'utf8')).ollamaModel;
      if(typeof legacy==='string'&&legacy.trim())saved.configs={ollama:{model:legacy}};
    }catch(ignore){}
  }
  return {active:providers[saved.active]?saved.active:'ollama',configs:saved.configs||{}};
}
function config(id,settings=read()){
  if(!Object.hasOwn(providers,id))throw Error('Unknown AI provider.');
  const defaults=providers[id],saved=settings.configs[id]||{};
  return {url:saved.url||defaults.url,model:saved.model??defaults.model,key:saved.key||'',consent:!!saved.consent};
}
function publicSettings(){
  const settings=read();
  return {active:settings.active,providers:Object.fromEntries(Object.entries(providers).map(([id,p])=>{
    const c=config(id,settings);
    return [id,{name:p.name,url:c.url,model:c.model,hasKey:!!c.key,consent:c.consent}];
  }))};
}
function localUrl(url){
  const host=new URL(url).hostname;
  return ['localhost','127.0.0.1','[::1]'].includes(host);
}
function validateUrl(url){
  let u;try{u=new URL(url);}catch(e){throw Error('Enter a valid server address.');}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)throw Error('Enter a valid HTTP server address.');
  if(u.protocol==='http:'&&!localUrl(url))throw Error('Use HTTPS for a remote server.');
  return url.replace(/\/+$/,'');
}
function save(input){
  const id=input.id,settings=read();
  if(!Object.hasOwn(providers,id))throw Error('Unknown AI provider.');
  const old=config(id,settings),custom=['ollama','compatible'].includes(id);
  const url=custom?validateUrl(String(input.url||old.url).trim()):providers[id].url;
  const model=String(input.model??old.model).trim().slice(0,200);
  const key=input.removeKey?'':typeof input.key==='string'&&input.key.trim()?input.key.trim():old.key;
  const consent=!!input.consent;
  if(!localUrl(url)&&!consent)throw Error('Confirm that you agree to send planner text to this provider.');
  settings.active=id;settings.configs[id]={url,model,key,consent};
  fs.mkdirSync(path.dirname(file()),{recursive:true});
  const tmp=file()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(settings,null,2),{mode:0o600});fs.renameSync(tmp,file());
  return publicSettings();
}
function connection(id,override={}){
  const c=config(id);
  if(['ollama','compatible'].includes(id)&&override.url)c.url=validateUrl(String(override.url).trim());
  if(typeof override.key==='string'&&override.key.trim())c.key=override.key.trim();
  if(override.removeKey)c.key='';
  if(typeof override.consent==='boolean')c.consent=override.consent;
  return c;
}
function headers(id,c){
  const h={'Content-Type':'application/json'};
  if(id==='anthropic'){h['anthropic-version']='2023-06-01';if(c.key)h['x-api-key']=c.key;}
  else if(id==='gemini'){if(c.key)h['x-goog-api-key']=c.key;}
  else if(c.key)h.Authorization='Bearer '+c.key;
  return h;
}
async function request(id,c,endpoint,body){
  if(!localUrl(c.url)&&!c.consent)throw Error('Allow this provider in Settings first.');
  if(['openai','anthropic','gemini','mistral'].includes(id)&&!c.key)throw Error('Add an API key in Settings first.');
  let r;
  try{r=await fetch(c.url+endpoint,{method:body?'POST':'GET',headers:headers(id,c),
    ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000)});}
  catch(e){throw Error('Could not reach '+providers[id].name+'.');}
  if(!r.ok)throw Error(providers[id].name+' returned HTTP '+r.status+'. Check the address, model and key.');
  return r.json();
}
async function models(id,override={}){
  if(!Object.hasOwn(providers,id))throw Error('Unknown AI provider.');
  const c=connection(id,override);
  // Listing models sends only the API credential, without planner content.
  if(override.consent===true)c.consent=true;
  const endpoint=id==='ollama'?'/api/tags':'/models';
  const data=await request(id,c,endpoint);
  const list=id==='ollama'?(data.models||[]).map(m=>m.name||m.model):
    id==='gemini'?(data.models||[]).filter(m=>m.supportedGenerationMethods?.includes('generateContent')).map(m=>m.name?.replace(/^models\//,'')):
    (data.data||[]).map(m=>m.id);
  return [...new Set(list.filter(x=>typeof x==='string'&&x.length<=200))].sort();
}
async function manageOllamaModel(action,name,override={}){
  if(!['pull','delete'].includes(action)||typeof name!=='string'||
     !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(name))throw Error('Enter a valid Ollama model name.');
  const c=connection('ollama',override);
  if(!localUrl(c.url))throw Error('Model management is available for local Ollama servers only.');
  let response;
  try{
    response=await fetch(c.url+'/api/'+action,{method:action==='delete'?'DELETE':'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({model:name,...(action==='pull'?{stream:false}:{})}),
      signal:AbortSignal.timeout(action==='pull'?7200000:60000)});
  }catch(e){throw Error('Could not reach the local Ollama server.');}
  if(!response.ok)throw Error('Ollama returned HTTP '+response.status+'. Check the model name.');
  return {ok:true};
}
async function generate({system='',messages=[],format}){
  const settings=read(),id=settings.active,c=config(id,settings);
  if(!c.model)throw Error('Choose a model in Settings first.');
  if(id==='ollama'){
    const data=await request(id,c,'/api/chat',{model:c.model,stream:false,
      ...(format?{format}:{}),options:{temperature:0.2,num_ctx:2048,num_predict:500},
      messages:[{role:'system',content:system},...messages]});
    return data.message?.content||'';
  }
  if(id==='anthropic'){
    const data=await request(id,c,'/messages',{model:c.model,max_tokens:1200,system,messages});
    return (data.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('\n');
  }
  if(id==='gemini'){
    const data=await request(id,c,'/models/'+encodeURIComponent(c.model)+':generateContent',{
      systemInstruction:{parts:[{text:system}]},
      contents:messages.map(m=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content}]})),
      generationConfig:{maxOutputTokens:1200,...(format?{responseMimeType:'application/json'}:{})}
    });
    return (data.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join('');
  }
  const data=await request(id,c,'/chat/completions',{model:c.model,max_tokens:1200,
    messages:[{role:'system',content:system},...messages]});
  return data.choices?.[0]?.message?.content||'';
}
function label(){const s=read();return providers[s.active].name+' · '+config(s.active,s).model;}
module.exports={publicSettings,save,models,generate,label,manageOllamaModel};
