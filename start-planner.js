const url='http://127.0.0.1:'+(process.env.PORT||8766);
async function start(){
  let running=false;
  try{
    const response=await fetch(url+'/api/focus/status',{signal:AbortSignal.timeout(1500)});
    const data=await response.json();
    running=response.ok&&Object.hasOwn(data,'session');
  }catch(e){}
  if(running){
    console.log('Opening the running planner at '+url);
    if(process.platform==='win32'){
      require('node:child_process').execFile('rundll32.exe',['url.dll,FileProtocolHandler',url]);
    }
    return;
  }
  process.argv.push('--open');
  require('./serve');
}
start();
