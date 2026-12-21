const storage=require('./planner-storage');
const recurrence=require('./recurrence');
function goalFor(taskId,requestedId){
  let state;
  try{state=storage.read().state;}catch(e){return {};}
  if(!state)return {};
  let goalId=requestedId||'';
  if(!goalId){
    const parts=String(taskId||'').split(':');
    const extra=state.extra||{};
    if(parts[0]==='task'){
      const day=parts[1],tid=parts[2];
      const task=(state.tasks[day]||[]).find(t=>t.id===tid)||recurrence.forDay(state.recurringTasks,day||'').find(t=>t.id===tid);
      goalId=task?.goalId||'';
    }else if(parts[0]==='board')goalId=extra.cards?.find(c=>c.id===parts[1])?.goalId||'';
    else if(parts[0]==='milestone')goalId=extra.milestones?.find(c=>c.id===parts[1])?.goalId||'';
  }
  const goal=state.goals.find(g=>g.id===goalId);
  return goal?{goalId:goal.id,goalTitle:goal.title,goalKind:goal.kind||'goal'}:{};
}
function goals(){
  try{return (storage.read().state?.goals||[]).map(g=>({id:g.id,title:g.title,kind:g.kind||'goal'}));}catch(e){return [];}
}
module.exports={goalFor,goals};
