// The local website keeps one planner file across browser sessions.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const dir=process.env.PLANNER_DATA_DIR||path.join(__dirname,'planner-data');
const file=path.join(dir,'planner-state.json');
const backup=file+'.bak';
function valid(s){
  return !!s&&typeof s==='object'&&s.tasks&&typeof s.tasks==='object'&&!Array.isArray(s.tasks)&&
    Array.isArray(s.habits)&&Array.isArray(s.goals)&&s.reflections&&typeof s.reflections==='object'&&Array.isArray(s.chat);
}
function read(){
  try{
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!valid(data.state)||typeof data.revision!=='string')throw Error('Invalid saved planner');
    return data;
  }catch(e){
    if(e.code==='ENOENT')return {revision:null,state:null};
    throw Error('The saved planner could not be read. A previous copy may be available at '+backup);
  }
}
function write(state,revision){
  if(!valid(state))throw Error('Invalid planner data');
  const current=read();
  if(revision!==current.revision)return {conflict:true,revision:current.revision};
  const next={revision:randomUUID(),updatedAt:new Date().toISOString(),state};
  fs.mkdirSync(dir,{recursive:true});
  const temp=file+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(next),'utf8');
  if(current.revision)fs.copyFileSync(file,backup);
  fs.renameSync(temp,file);
  return {revision:next.revision,updatedAt:next.updatedAt};
}
module.exports={read,write};
