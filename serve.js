const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
// Keep all local user data outside the source files by default.
process.env.PLANNER_DATA_DIR ||= path.join(__dirname,'planner-data');
const focusServer = require('./focus-server');
const plannerStorage = require('./planner-storage');
const ai=require('./ai-providers');
const files = {
  '/support.js': ['support.js','text/javascript; charset=utf-8'],
  '/assets/support-qr.png': ['assets/support-qr.png','image/png'],
  '/sidebar.css': ['sidebar.css','text/css; charset=utf-8'],
  '/sidebar.js': ['sidebar.js','text/javascript; charset=utf-8'],
  '/': ['index.html','text/html; charset=utf-8'],
  '/index.html': ['index.html','text/html; charset=utf-8'],
  '/assets/era-logo-64.png': ['assets/era-logo-64.png','image/png'],
  '/assets/era-logo-128.png': ['assets/era-logo-128.png','image/png'],
  '/styles.css': ['styles.css','text/css; charset=utf-8'],
  '/simple-view.css': ['simple-view.css','text/css; charset=utf-8'],
  '/simple-view.js': ['simple-view.js','text/javascript; charset=utf-8'],
  '/app.js': ['app.js','text/javascript; charset=utf-8'],
  '/recurrence.js': ['recurrence.js','text/javascript; charset=utf-8'],
  '/features.js': ['features.js','text/javascript; charset=utf-8'],
  '/customize.js': ['customize.js','text/javascript; charset=utf-8'],
  '/focus.js': ['focus.js','text/javascript; charset=utf-8'],
  '/settings.js': ['settings.js','text/javascript; charset=utf-8'],
  '/ai-settings-view.js': ['ai-settings-view.js','text/javascript; charset=utf-8'],
  '/planner-persistence.js': ['planner-persistence.js','text/javascript; charset=utf-8'],
  '/insights-view.js': ['insights-view.js','text/javascript; charset=utf-8']
  ,'/calendar-view.js': ['calendar-view.js','text/javascript; charset=utf-8']
};
const port = Number(process.env.PORT || 8766);
const coachPrompts={
  food:'Offer practical balanced affordable meal and grocery ideas. Include Indian home-style options where useful. Avoid medical advice.',
  fit:'Offer gentle beginner-friendly workouts with warm-up and cool-down. Respect low energy and pain.',
  quest:'Suggest small affordable enjoyable real-life adventures.',
  plan:'Help prioritize realistic tasks and break goals into manageable steps.'
};
function sendJson(res,status,data){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}
async function readJson(req,limit=30000){
  let body='';
  for await(const chunk of req){body+=chunk;if(body.length>limit)throw Error('Request too large');}
  return JSON.parse(body);
}
async function generate(system,messages,format){return ai.generate({system,messages,format});}
const server=http.createServer(async (req,res) => {
  const route=new URL(req.url,'http://localhost').pathname;
  if(route==='/planner-bootstrap.js'&&req.method==='GET'){
    let data;
    try{data=plannerStorage.read();}catch(e){data={error:e.message};}
    const script=JSON.stringify(data).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
    res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});
    res.end('window.eraPlannerBootstrap='+script+';');return;
  }
  if(route==='/api/planner/state'&&req.method==='POST'){
    try{
      const body=await readJson(req,5000000);
      const result=plannerStorage.write(body.state,body.revision??null);
      sendJson(res,result.conflict?409:200,result);
    }catch(e){sendJson(res,400,{error:e.message||'Could not save planner.'});}
    return;
  }
  if(route==='/api/planner/state'&&req.method==='GET'){
    try{sendJson(res,200,plannerStorage.read());}catch(e){sendJson(res,500,{error:e.message});}
    return;
  }
  if(route==='/api/desktop/info'&&req.method==='GET'){
    sendJson(res,200,{desktop:!!process.env.PLANNER_DATA_DIR,version:require('./package.json').version});return;
  }
  if(route==='/api/ai/settings'&&req.method==='GET'){
    try{sendJson(res,200,ai.publicSettings());}catch(e){sendJson(res,500,{error:e.message});}return;
  }
  if(['/api/ai/settings','/api/ai/models'].includes(route)&&req.method==='POST'){
    try{
      const body=await readJson(req);
      if(route==='/api/ai/settings')sendJson(res,200,ai.save(body));
      else sendJson(res,200,{models:await ai.models(body.id,body)});
    }catch(e){sendJson(res,400,{error:e.message||'AI settings could not be updated.'});}
    return;
  }
  if(route==='/api/ai/ollama-model'&&req.method==='POST'){
    try{
      if(!req.headers['content-type']?.startsWith('application/json')||
         req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)throw Error('Invalid request origin.');
      const body=await readJson(req);
      if(body.action==='delete'&&body.confirm!==body.model)throw Error('Confirm the model name before deleting.');
      sendJson(res,200,await ai.manageOllamaModel(body.action,body.model,{url:body.url}));
    }catch(e){sendJson(res,400,{error:e.message});}
    return;
  }
  if(await focusServer.handleFocus(req,res,route,readJson,sendJson))return;
  if(req.method==='POST'&&['/api/coach','/api/plan'].includes(route)){
    try{
      const body=await readJson(req);
      if(route==='/api/coach'){
        const prompt=coachPrompts[body.type];
        if(!prompt||!Array.isArray(body.messages))throw Error('Invalid request');
        const messages=body.messages.filter(m=>m&&typeof m.text==='string'&&['user','coach'].includes(m.role))
          .slice(-12).map(m=>({role:m.role==='coach'?'assistant':'user',content:m.text.slice(0,2000)}));
        while(messages.length&&messages[0].role!=='user')messages.shift();
        if(!messages.length)throw Error('No message');
        const text=await generate(prompt+' Keep replies concise and friendly.',messages);
        sendJson(res,200,{text});return;
      }
      if(typeof body.text!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(body.start))throw Error('Invalid request');
      const text=await generate('Turn the user brain dump into a realistic seven-day plan. Return only JSON with items (array of objects with title, day YYYY-MM-DD, time HH:mm or empty) and goals (up to 3 objects with title and area: health, money, work, people, mind, or joy). Use the week starting '+body.start+'. Keep titles short. Do not include markdown.',[{role:'user',content:body.text.slice(0,12000)}],true);
      const result=JSON.parse(text.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));
      sendJson(res,200,Array.isArray(result)?{items:result,goals:[]}:result);return;
    }catch(e){sendJson(res,502,{error:e.message||'Unable to prepare a response'});return;}
  }
  const entry = files[route];
  if (!entry) {res.writeHead(404);res.end('Not found');return;}
  fs.readFile(path.join(__dirname,entry[0]),(err,data) => {
    if(err){res.writeHead(500);res.end('Unable to load page');return;}
    res.writeHead(200,{'Content-Type':entry[1]});res.end(data);
  });
}).listen(port,'127.0.0.1',()=>{
  const url='http://127.0.0.1:'+port;
  console.log('Era Planner is running at '+url);
  if(process.argv.includes('--open')&&process.platform==='win32'){
    require('node:child_process').execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],()=>{});
  }
});
for(const signal of ['SIGINT','SIGTERM']){
  process.once(signal,()=>{
    focusServer.shutdown();
    server.close(()=>{process.exitCode=0;});
  });
}
