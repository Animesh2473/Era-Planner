// Exercise the local timer and coach on a separate planner port.
const {spawn}=require('node:child_process');
const child=spawn(process.execPath,['serve.js'],{cwd:__dirname,env:{...process.env,PORT:'18765'},stdio:'ignore',windowsHide:true});
const base='http://127.0.0.1:18765/api/focus/';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function call(route,body){
  const response=await fetch(base+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined);
  const data=await response.json();
  if(!response.ok)throw Error(data.error||response.status);
  return data.session;
}
function check(condition,message){if(!condition)throw Error(message);}
(async()=>{
  try{
    for(let i=0;i<40;i++){try{await call('status');break;}catch(e){await sleep(250);}}
    let s=await call('start',{id:'test',title:'Prepare a project outline',mode:'timer',cam1:0,cam2:1,focusMinutes:25,breakMinutes:5});
    check(s.status==='running'&&s.plan.length>=1,'Start failed');
    s=await call('command',{command:'step',index:0,done:true});
    check(s.plan[0].done,'Checklist failed');
    s=await call('command',{command:'pause'});check(s.status==='paused','Pause failed');
    s=await call('command',{command:'resume'});check(s.status==='running','Resume failed');
    s=await call('command',{command:'break'});check(s.status==='break','Break failed');
    s=await call('command',{command:'resume'});check(s.phase==='focus','Break resume failed');
    for(let i=0;i<120&&s.coachStatus==='Preparing local coach';i++){await sleep(500);s=await call('status');}
    check(s.coachStatus==='Local coach · gemma2:2b','Local coach did not respond: '+s.coachStatus);
    s=await call('command',{command:'stop'});check(s.status==='ended','Stop failed');
    console.log('Timer, checklist, breaks and local Ollama coaching verified.');
  }catch(e){console.error(e.message);process.exitCode=1;}
  finally{child.kill();}
})();
