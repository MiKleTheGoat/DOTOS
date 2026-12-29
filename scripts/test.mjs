import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import {createWorkerFixture} from './test-fixture.mjs';
const {db,env,f}=createWorkerFixture();
assert.equal((await f('/')).status,200);
let req=await f('/api/save','POST',{kind:'task',title:'Тестовый пункт',status:'inbox'});assert.equal(req.status,200);let t=await req.json();assert.equal(t.source,'manual');assert.equal(t.status,'inbox');
let list=await (await f('/api/bootstrap')).json();assert.equal(list.records.length,2);
assert.equal((await f('/api/save','POST',{...t,status:'done'})).status,200);list=await (await f('/api/bootstrap')).json();assert.equal(list.records.find(x=>x.kind==='task').status,'done');
let r=await f('/api/snapshot','POST',{source:'dot_activity',records:[{id:'sample1',kind:'task',title:'Фикстура',status:'complete'}]});assert.equal(r.status,200);r=await f('/api/save','POST',{id:'dot_activity:sample1',kind:'task',title:'Ошибка',status:'working'});assert.equal(r.status,500);
r=await f('/mcp','POST',{jsonrpc:'2.0',id:1,method:'tools/list'});{const names=(await r.json()).result.tools.map(t=>t.name);assert.equal(names.length,11);assert(names.includes('dot_os_registry_for_role'));}
r=await f('/mcp','POST',{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'dot_os_read',arguments:{}}});assert.equal((await r.json()).result.structuredContent.result.length,5);
console.log('PASS: HTTP, persistence, task create/update, source protection, MCP read. Test database only.');
const fixture=Array.from({length:312},(_,i)=>({id:'c'+i,kind:'calendar',title:'Тестовый календарь '+i,status:'scheduled',start:'2027-01-01T10:00:00+03:00',calendar_name:'Тест'}));r=await f('/api/snapshot','POST',{source:'google_calendar',records:fixture});assert.equal(r.status,200);list=await (await f('/api/bootstrap')).json();assert.equal(list.records.filter(x=>x.kind==='calendar').length,312);assert(list.records.find(x=>x.id===t.id));console.log('PASS: large snapshot 312 events, manual task preserved.');
// Exercise public Worker routes, not private helper functions. All content is synthetic.
let requestId=10;
async function call(name,args) {
  const id=requestId++;
  const response=await f('/mcp','POST',{jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}});
  assert.equal(response.status,200,name);
  const message=await response.json();
  assert.equal(message.id,id,name);
  assert(!message.error,name);
  return message.result;
}
async function ok(name,args) {
  const result=await call(name,args);
  assert(!result.isError,name+': '+JSON.stringify(result.content));
  return result.structuredContent.result;
}
async function denied(name,args) {
  assert.equal((await call(name,args)).isError,true,name+' should decline');
}
async function dashboard() {
  const r=await f('/api/team');
  assert.equal(r.status,200);
  return r.json();
}
await denied('team_read',{}); // The unfiltered owner overview is HTTP-only.
const title='Тест очереди владельца';
const enqueue=await f('/api/team/enqueue','POST',{title,description:'Синтетическое поручение, временная база.'});
assert.equal(enqueue.status,200);
const item=await enqueue.json();
assert.equal(item.status,'queued');
const second=await ok('team_enqueue',{title:'Отдельная тестовая задача',role_hint:'designer'});
const before=await ok('team_read',{role_id:'research'});
assert.equal(before.queue.find(t=>t.id===item.id).status,'queued');
assert.equal((await dashboard()).queue.find(t=>t.id===item.id).title,title);

const contenders=['research','developer'];
const claims=await Promise.all(contenders.map(role_id=>call('team_claim',{role_id,task_id:item.id})));
assert.equal(claims.filter(x=>!x.isError).length,1,'one competing request must win');
const winner=contenders[claims.findIndex(c=>!c.isError)];
const loser=contenders.find(role=>role!==winner);
const claim=claims.find(c=>!c.isError).structuredContent.result;
assert.equal(claim.id,item.id);
assert.equal(claim.claimant,winner);
assert.equal(claim.status,'claimed');
await denied('team_claim',{role_id:winner,task_id:item.id});
await denied('team_finish',{role_id:loser,task_id:item.id,status:'done',summary:'Другая роль'});

const note={name:'notes.md',content:'    результат\n    = 5\n'};
await denied('team_workspace_write',{role_id:loser,task_id:item.id,...note});
await ok('team_workspace_write',{role_id:winner,task_id:item.id,...note});
const ownerNote=await f('/api/team/workspace?'+new URLSearchParams({role_id:winner,name:note.name}));
assert.equal(ownerNote.status,200);
assert.equal((await ownerNote.json()).content,note.content,'owner sees exact saved text in detail');
const missingNote=await f('/api/team/workspace?'+new URLSearchParams({role_id:loser,name:note.name}));
assert.equal(missingNote.status,404);
const own=await ok('team_read',{role_id:winner});
assert(own.workspace.some(w=>w.role_id===winner&&w.name===note.name&&w.content===note.content));
const payload={role_id:winner,to_role:'lead',task_id:item.id,report:'Фикстура адресного отчёта'};
await denied('team_report',{...payload,role_id:loser});
const {id:reportId}=await ok('team_report',payload);
const inbox=await ok('team_read',{role_id:'lead'});
const report=inbox.reports.find(r=>r.id===reportId);
assert(report,'recipient sees this report');
assert.equal(report.sender_role,winner);
assert.equal(report.recipient_role,'lead');
assert.equal(report.task_id,item.id);
assert.equal(report.body,payload.report);
assert.equal(report.read_at,null);
assert.equal(inbox.workspace.length,0);
const other=await ok('team_read',{role_id:loser});
assert(!other.reports.some(r=>r.id===reportId));
assert.equal(other.workspace.length,0);

await denied('team_acknowledge',{role_id:loser,report_id:reportId});
await denied('team_acknowledge',{role_id:winner,report_id:reportId});
const unread=(await ok('team_read',{role_id:'lead'})).reports.find(r=>r.id===reportId);
assert.equal(unread.read_at,null,'nonrecipients must not set the timestamp');
const receipt=await ok('team_acknowledge',{role_id:'lead',report_id:reportId});
assert.equal(receipt.id,reportId);
assert(Number.isFinite(Date.parse(receipt.read_at)));
await denied('team_acknowledge',{role_id:'lead',report_id:reportId});
const finish={role_id:winner,task_id:item.id,status:'done',summary:'Тест протокола пройден'};
await denied('team_finish',{...finish,status:'pending'});
await denied('team_finish',{...finish,summary:' '});
assert.equal((await dashboard()).queue.find(t=>t.id===item.id).status,'claimed');
await ok('team_finish',finish);
await denied('team_finish',finish);
await denied('team_claim',{role_id:loser,task_id:item.id});

const final=await dashboard();
const task=final.queue.find(t=>t.id===item.id);
assert.equal(task.status,'done');
assert.equal(task.claimant,winner);
assert.equal(final.queue.find(t=>t.id===second.id).status,'queued');
assert.equal(final.reports.find(r=>r.id===reportId).read_at,receipt.read_at);
const taskEvents=final.events.filter(e=>e.task_id===item.id);
const expected={queued:'dot',claimed:winner,workspace:winner,reported:winner,received:'lead',done:winner};
assert.equal(taskEvents.length,Object.keys(expected).length);
for (const [action,actor] of Object.entries(expected)) {
  const matches=taskEvents.filter(e=>e.action===action);
  assert.equal(matches.length,1,'exactly one event: '+action);
  assert.equal(matches[0].actor,actor,action);
}
assert(final.workspace.some(w=>w.role_id===winner&&w.name===note.name));
assert(final.workspace.every(w=>!Object.hasOwn(w,'content')),'dashboard lists only note metadata');
// The hint is advisory; the unsuccessful-status branch remains available to a real claimant.
await ok('team_claim',{role_id:loser,task_id:second.id});
const failed=await ok('team_finish',{role_id:loser,task_id:second.id,status:'failed',summary:'Фикстура: нет входных данных'});
assert.equal(failed.status,'failed');
assert.equal((await dashboard()).events.filter(e=>e.task_id===second.id&&e.action==='failed'&&e.actor===loser).length,1);
console.log('PASS: owner HTTP queue → competing MCP claims → role workspace → addressed report → acknowledgement → completion. Declared roles, retries, unchanged second task and exact audit counts; local fixture only.');
// A current claim must survive the display window. Seed with public protocol
// calls, not direct inserts, and verify unrelated activity cannot refresh it.
const old=await ok('team_enqueue',{title:'Старая открытая задача'});
const oldArgs={task_id:old.id,role_id:'analyst'};
const oldClaim=await ok('team_claim',oldArgs);
for(let n=0;n<205;n++) await ok('team_enqueue',{title:'Свежая свободная '+n});
let snapshot=await dashboard();
const active=()=>snapshot.active_claims.find(c=>c.id===old.id);
assert.equal(snapshot.queue.length,200);
assert(!snapshot.queue.some(c=>c.id===old.id));
const wholeBoard=await (await f('/api/team/board')).json();
assert(wholeBoard.cards.length>200&&wholeBoard.cards.some(c=>c.id===old.id&&c.stage==='working'),'board does not use truncated history windows');
assert.equal(snapshot.events.length,200);
assert(!snapshot.events.some(e=>e.task_id===old.id));
assert.equal(active()?.title,old.title);
assert.equal(active().claimant,'analyst');
assert.equal(active().status,'claimed');
assert.equal(active().last_action,'claimed');
assert.equal(active().last_action_at,oldClaim.updated_at);
assert(Number.isFinite(Date.parse(snapshot.server_time)));
await ok('team_workspace_write',{role_id:'analyst',name:'loose.md',content:'Без привязки'});
await ok('team_report',{task_id:old.id,role_id:'lead',to_role:'reviewer',report:'От координатора'});
snapshot=await dashboard();
assert.equal(active().last_action,'claimed','unrelated note or other actor must not refresh claim');
assert.equal(active().last_action_at,oldClaim.updated_at);
const noteWrite=await ok('team_workspace_write',{...oldArgs,name:'result.md',content:'Пример результата'});
snapshot=await dashboard();
assert.equal(active().last_action,'workspace');
assert.equal(active().last_action_at,noteWrite.updated_at);
const sent=await ok('team_report',{...oldArgs,to_role:'reviewer',report:'Тестовый результат'});
await ok('team_acknowledge',{report_id:sent.id,role_id:'reviewer'});
snapshot=await dashboard();
assert.equal(active().last_action,'reported','recipient ack does not refresh sender');
assert.equal(active().last_action_at,sent.created_at);
const mcpView=await ok('team_read',{role_id:'analyst'});
assert.deepEqual(mcpView.active_claims,snapshot.active_claims);
await ok('team_finish',{...oldArgs,status:'done',summary:'Завершено'});
snapshot=await dashboard();
assert(!active(),'finish removes even a claim outside the history window');
console.log('PASS: active_claims remains complete beyond both 200-row windows and only its own task/actor advances the action.');
// Public route parity for an already-authorized caller. No hosted credentials,
// network calls, identity simulation or authentication conclusions in this test.
async function testOperationRoute(){
  const target='https://test.invalid/api/team/operation';
  const post=async(name,args)=>{
    const response=await f('/api/team/operation','POST',{name,arguments:args});
    assert.equal(response.status,200,name);
    const data=await response.json();assert.deepEqual(Object.keys(data),['result'],name);
    return data.result;
  };
  const make=(body,options={})=>{
    const {method='POST',contentType='application/json',origin='https://test.invalid'}=options;
    const headers={'Content-Type':contentType};
    if(origin!==null) headers.Origin=origin;
    return worker.fetch(new Request(target,{method,headers,body:method==='GET'?undefined:body}),env);
  };
  const deny=async(response,expected)=>{
    assert.equal(response.status,expected);
    const e=await response.json();assert.equal(typeof e.error,'string');
    if(expected===405) assert.equal(response.headers.get('Allow'),'POST');
  };
  const stable=async()=>{const {server_time,...data}=await dashboard();return data;};
  const createTitle='Тест HTTP команд роли';
  const create=await make(JSON.stringify({name:'team_enqueue',arguments:{title:createTitle,description:'Синтетическое поручение',role_hint:'reviewer'}}),{origin:null});
  assert.equal(create.status,200);
  const {result:item}=await create.json();
  assert.equal(item.status,'queued');assert.equal(item.title,createTitle);
  const bare=await post('team_enqueue',{title:'Только название'});
  const list=(await dashboard()).queue;
  const queued=list.find(x=>x.id===item.id),minimal=list.find(x=>x.id===bare.id);
  assert.equal(queued.status,'queued');assert.equal(queued.claimant,null);
  assert.equal(queued.description,'Синтетическое поручение');assert.equal(queued.role_hint,'reviewer');
  assert.equal(minimal.status,'queued');assert.equal(minimal.claimant,null);
  assert.equal(minimal.role_hint,'');assert.equal(minimal.description,'');
  const args={role_id:'analyst',task_id:item.id},cmd={name:'team_claim',arguments:args};
  const serialized=JSON.stringify(cmd),unchanged=await stable();
  for(const [request,opts,status] of [
    ['',{method:'GET'},405],
    [serialized,{contentType:'text/plain'},415],
    [serialized,{origin:'https://elsewhere.invalid'},403],
    ['[]',{},400],
    ['{',{},400],
    [JSON.stringify({name:'invalid_operation',arguments:{}}),{},400],
    [JSON.stringify({name:'dot_os_save_task',arguments:{title:'Не создано'}}),{},400],
    [JSON.stringify({name:'team_enqueue',arguments:{title:'   '}}),{},400],
    [JSON.stringify({name:'team_enqueue',arguments:{title:'Не создано',role_hint:'unlisted'}}),{},400],
    [JSON.stringify({name:'team_enqueue',arguments:{title:'Не создано',description:17}}),{},400],
    [JSON.stringify({name:'team_enqueue',arguments:{title:'т'.repeat(251)}}),{},400],
    [JSON.stringify({name:'team_enqueue',arguments:{title:'Не создано',description:'я'.repeat(3001)}}),{},400],
    [JSON.stringify({...cmd,extra:true}),{},400],
    [JSON.stringify({...cmd,arguments:[args]}),{},400],
    [JSON.stringify({...cmd,arguments:{...args,extra:1}}),{},400],
    [JSON.stringify({...cmd,arguments:{task_id:item.id}}),{},400],
    [JSON.stringify({name:'team_workspace_write',arguments:{role_id:'analyst',name:'test.md',content:'Я'.repeat(33000)}}),{},413],
  ]) await deny(await make(request,opts),status);
  assert.deepEqual(await stable(),unchanged,'invalid requests leave queue, notes, reports and journal unchanged');
  const readArgs={role_id:'analyst'};
  const r=await make(JSON.stringify({name:'team_read',arguments:readArgs}),{origin:null,contentType:'application/json; charset=utf-8'});
  assert.equal(r.status,200,'service dispatch may omit Origin');const {result:firstRead}=await r.json();
  assert(firstRead.queue.some(t=>t.id===item.id&&t.status==='queued'));
  assert.equal((await post('team_claim',args)).claimant,args.role_id);
  const ownState=await stable();
  await deny(await make(serialized),409);
  await deny(await make(JSON.stringify({name:'team_finish',arguments:{...args,role_id:'reviewer',status:'done',summary:'Другая роль'}})),409);
  assert.deepEqual(await stable(),ownState);
  const note={name:'http.md',content:'Синтетическая заметка'};
  assert.equal((await post('team_workspace_write',{...note,...args})).role_id,'analyst');
  const report=await post('team_report',{...args,to_role:'reviewer',report:'Синтетический отчёт'});
  const incoming=await post('team_read',{role_id:'reviewer'});
  assert.equal(incoming.reports.find(x=>x.id===report.id)?.read_at,null);
  assert(!(await post('team_read',{role_id:'designer'})).reports.some(x=>x.id===report.id));
  const ack=await post('team_acknowledge',{role_id:'reviewer',report_id:report.id});
  assert.equal(ack.id,report.id);assert(Number.isFinite(Date.parse(ack.read_at)));
  assert.equal((await post('team_finish',{...args,status:'done',summary:'Результат сохранён'})).status,'done');
  const owner=await dashboard(),read=await ok('team_read',{role_id:'reviewer'});
  assert(!owner.active_claims.some(c=>c.id===item.id));
  assert.equal(read.queue.find(t=>t.id===item.id).status,'done');
  assert.equal(read.reports.find(x=>x.id===report.id).read_at,ack.read_at);
  assert.deepEqual(owner.events.filter(e=>e.task_id===item.id).map(e=>e.action).sort(),
    ['queued','claimed','workspace','reported','received','done'].sort());
  console.log('PASS: HTTP operation route (7 operations), addressed lifecycle visible through owner GET and MCP, contract failures leave state unchanged; in-process fixture only.');
}
await testOperationRoute();
async function testArchive(){
 const run='[TEST-CLEAN]', ids=[], roles=['research','developer','analyst','designer','reviewer'];
 const create=async title=>(await (await f('/api/team/enqueue','POST',{title})).json()).id;
 for(const [i,role] of roles.entries()){
  const id=await create(run+' item '+i);ids.push(id);
  await ok('team_claim',{role_id:role,task_id:id});
  await ok('team_workspace_write',{role_id:role,task_id:id,name:'retained.md',content:'Retained '+i});
  await ok('team_report',{role_id:role,to_role:'lead',task_id:id,report:'Archive fixture '+i});
  if(i<3)await ok('team_finish',{role_id:role,task_id:id,status:'done',summary:'Before stop'});
 }
 const untouched=await create('Separate owner task');
 const call=(body,header='archive-selected')=>worker.fetch(new Request('https://test.invalid/api/team/admin/archive',{method:'POST',headers:{'Content-Type':'application/json','X-Dot-Owner-Action':header},body:JSON.stringify(body)}),env);
 const before=await (await f('/api/team')).json();
 const ownerRecords=JSON.stringify((await (await f('/api/bootstrap')).json()).records);
 assert.equal((await call({run,ids},'missing')).status,403);
 assert.equal((await call({run,ids:[...ids,untouched]})).status,409);
 assert.equal((await call({run,ids:[ids[0],ids[0]]})).status,400);
 assert.equal((await call({run,ids:[]})).status,400);
 assert.equal((await call({run:'*',ids})).status,400);
 assert.equal((await call({run,ids:[...ids,crypto.randomUUID()]})).status,409);
 assert.equal((await (await f('/api/team?archived=1')).json()).queue.length,0);
 const accepted=await call({run,ids}); assert.equal(accepted.status,200);const receipt=await accepted.json();assert.equal(receipt.archived,5);assert.equal(receipt.items.filter(t=>t.status==='done').length,3);assert.equal(receipt.items.filter(t=>t.status==='cancelled').length,2);
 const after=await (await f('/api/team')).json(), archived=await (await f('/api/team?archived=1')).json();
 assert.equal(after.queue.filter(t=>ids.includes(t.id)).length,0);
 assert.equal(after.reports.filter(r=>ids.includes(r.task_id)).length,0);
 assert(!after.active_claims.some(t=>ids.includes(t.id)));
 assert.equal(after.queue.find(t=>t.id===untouched).status,'queued');
 assert.equal(archived.queue.length,5);assert.equal(archived.reports.length,5);assert(archived.queue.every(t=>t.archived_at));
 for(const role of roles)assert.equal((await (await f('/api/team/workspace?role_id='+role+'&name=retained.md')).json()).content,'Retained '+roles.indexOf(role));
 assert.equal(after.events.filter(e=>ids.includes(e.task_id)&&e.action==='cancelled').length,2);
 assert.equal(after.events.filter(e=>ids.includes(e.task_id)&&e.action==='archived').length,5);
 assert.equal(before.events.filter(e=>ids.includes(e.task_id)).length+7,after.events.filter(e=>ids.includes(e.task_id)).length);
 assert.equal((await (await call({run,ids})).json()).archived,0);
 assert.equal(after.events[0].id,(await (await f('/api/team')).json()).events[0].id);
 assert.equal(ownerRecords,JSON.stringify((await (await f('/api/bootstrap')).json()).records));
 assert(!(await ok('team_read',{role_id:'lead'})).reports.some(r=>ids.includes(r.task_id)));
 console.log('PASS: exact-ID archive (3 done preserved, 2 open cancelled), reports/notes/history preserved, owner records untouched, normal queue hides archived, limited & idempotent.');
}
await testArchive();
db.close();
await import('./test-hq.mjs');
await import('./test-kanban.mjs');
await import('./test-kanban-entry.mjs');
