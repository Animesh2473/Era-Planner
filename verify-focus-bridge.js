// Run explicitly to check both local cameras. No frames are saved.
const {spawn}=require('node:child_process');
const path=require('node:path');
const config=require('./focus.local.json');
const child=spawn(process.env.PLANNER_PYTHON||config.python||'python',
  ['-u','-B',path.join(__dirname,'focus_bridge.py')],
  {cwd:__dirname,stdio:['pipe','pipe','pipe'],windowsHide:true,env:{...process.env,TF_CPP_MIN_LOG_LEVEL:'3'}});
const emotion=process.argv.includes('--emotion');
const faceOnly=process.argv.includes('--face');
let buffer='',samples=0,dualFrames=0,faceFrames=0,ready=false,error='',moodStatus='',moodSamples=0,stopping=false;
const timeout=setTimeout(()=>{error='Timed out';child.kill();},90000);
child.stdout.on('data',chunk=>{
  buffer+=chunk.toString();
  const lines=buffer.split('\n');buffer=lines.pop();
  for(const line of lines){
    let m;try{m=JSON.parse(line);}catch(e){continue;}
    if(m.type==='ready')ready=faceOnly?!m.desk:m.desk;
    if(m.type==='error')error=m.text;
    if(m.type==='frame'&&m.face&&m.desk)dualFrames++;
    if(m.type==='frame'&&m.face&&!m.desk)faceFrames++;
    if(m.type==='sample'){
      samples++;
      moodStatus=m.moodStatus||'';if(m.mood)moodSamples++;
      if(typeof m.focus!=='number'||m.focus<0||m.focus>100)error='Invalid focus score';
      if(samples>=(emotion?20:3)&&!stopping){stopping=true;child.stdin.write('{"command":"stop"}\n');}
    }
  }
});
child.stderr.on('data',()=>{});
child.on('error',e=>{error=e.message;});
child.on('close',code=>{
  clearTimeout(timeout);
  console.log(JSON.stringify({ready,dualFrames,faceFrames,samples,moodStatus,moodSamples,error,code}));
  if(error||!ready||(faceOnly?!faceFrames:!dualFrames)||samples<3||code!==0||emotion&&moodStatus!=='ready')process.exitCode=1;
});
child.stdin.on('error',()=>{});
child.stdin.write(JSON.stringify({cameraMode:faceOnly?'face':'dual',cam1:0,cam2:1,windows:false,emotion,diagnostic:true,title:'Camera verification'})+'\n');
