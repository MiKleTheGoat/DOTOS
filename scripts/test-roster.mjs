// Real Worker + SQLite and the compiled UI, without production data or model launches.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import {createWorkerFixture,startTestPage} from './test-fixture.mjs';
const base='https://test.invalid';
const {db,env,f}=createWorkerFixture({beforeMigration(db,file){if(file==='0006_team_members.sql')db.prepare("INSERT INTO team_queue(id,title,description,role_hint,status,claimant,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run('00000000-0000-4000-8000-000000000001','Legacy task','','','done','developer','2026-01-01','2026-01-01')}});
const change=(body,header=true,origin=base)=>worker.fetch(new Request(base+'/api/team/roster/change',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(header?{'X-Dot-Owner-Action':'team-roster'}:{})},body:JSON.stringify(body)}),env);
const list=async()=> (await (await f('/api/team/roster')).json()).members;
const op=async(name,args,status=200)=>{const r=await f('/api/team/operation','POST',{name,arguments:args});assert.equal(r.status,status,name+' '+JSON.stringify(args));return (await r.json()).result};
const active=xs=>xs.filter(x=>x.active);
try{
 const initial=await list();assert.equal(initial.length,36);assert.equal(active(initial).length,6);assert(active(initial).every(x=>x.slot==='A'&&x.role===x.id));
 assert.equal(db.prepare("SELECT claimant FROM team_queue WHERE title='Legacy task'").get().claimant,'developer');
 assert.equal((await change({action:'add',role:'developer'},false)).status,403);assert.equal((await change({action:'add',role:'developer'},true,'https://evil.invalid')).status,403);assert.equal((await change({action:'add',role:'unknown'})).status,400);
 const added=await Promise.all([change({action:'add',role:'developer'}),change({action:'add',role:'developer'})]);assert(added.every(x=>x.status===200));const ids=await Promise.all(added.map(async x=>(await x.json()).member.id));assert.deepEqual(ids.sort(),['developer-B','developer-C']);
 for(const slot of ['D','E','F'])assert.equal((await (await change({action:'add',role:'developer'})).json()).member.id,'developer-'+slot);
 assert.equal((await change({action:'add',role:'developer'})).status,409);
 assert.equal((await change({action:'retire',id:'developer-C'})).status,200);assert.equal((await change({action:'retire',id:'developer-C'})).status,409);assert.equal((await (await change({action:'add',role:'developer'})).json()).member.id,'developer-C');
 const a=await op('team_enqueue',{title:'Instance A task',role_hint:'developer'}),b=await op('team_enqueue',{title:'Instance B task',role_hint:'developer-B'});await op('team_claim',{role_id:'developer',task_id:a.id});await op('team_claim',{role_id:'developer-B',task_id:b.id});
 assert.equal((await change({action:'retire',id:'developer-B'})).status,409,'cannot hide claimed worker');
 await op('team_workspace_write',{role_id:'developer-B',task_id:b.id,name:'sample.md',content:'Independent B'});await op('team_workspace_write',{role_id:'developer',task_id:a.id,name:'sample.md',content:'Independent A'});
 const report=await op('team_report',{role_id:'developer-B',to_role:'developer',task_id:b.id,report:'Indexed report'});
 await op('team_acknowledge',{role_id:'developer-C',report_id:report.id},409);await op('team_finish',{role_id:'developer',task_id:b.id,status:'done',summary:'wrong'},409);
 await op('team_finish',{role_id:'developer-B',task_id:b.id,status:'done',summary:'B finished'});await op('team_finish',{role_id:'developer',task_id:a.id,status:'done',summary:'A finished'});
 assert.equal((await change({action:'retire',id:'developer'})).status,409,'unread directed report must be read first');await op('team_acknowledge',{role_id:'developer',report_id:report.id});
 assert.equal((await change({action:'retire',id:'developer-B'})).status,200);
 const later=await op('team_enqueue',{title:'Later task'});await op('team_claim',{role_id:'developer-B',task_id:later.id},409);
 const hist=await op('team_read',{role_id:'developer-B'});assert(hist.reports.some(x=>x.id===report.id));assert(hist.workspace.some(x=>x.name==='sample.md'&&x.content==='Independent B'));assert.equal(hist.members.find(x=>x.id==='developer-B').active,0);
 const cards=(await (await f('/api/team/board')).json()).cards;assert.equal(cards.find(x=>x.id===a.id).claimant,'developer');assert.equal(cards.find(x=>x.id===b.id).claimant,'developer-B');
 const rpc=await f('/mcp','POST',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'dot_os_registry_for_role',arguments:{role_id:'developer-B'}}});assert.equal((await rpc.json()).result.isError,undefined);
 // The plus is part of the actual stage, not a settings-only control.
 const ui=await startTestPage('/',env);assert.equal(ui.qa('#agentStage button[data-stage-role]').length,10);assert(ui.q('#agentStage [data-stage-add]'));
 await ui.click(ui.q('#agentStage [data-stage-add]'));assert(ui.q('#stageRolePicker'));const select=ui.q('[data-add-role="developer"]');assert(select&&!Object.hasOwn(select.attrs,'disabled'));await ui.click(select);await ui.poll();assert(ui.q('#agentStage [data-stage-role="developer-B"]'));
 await ui.click(ui.q('#agentStage [data-stage-role="developer-B"]'));assert.match(ui.q('#agentWorkCard').textContent,/Разработчик B/);assert(ui.q('[data-retire-role="developer-B"]'));await ui.click(ui.q('[data-retire-role="developer-B"]'));await ui.click(ui.q('[data-retire-id="developer-B"]'));await ui.poll();assert(!ui.q('#agentStage [data-stage-role="developer-B"]'));assert(ui.q('#agentStage [data-stage-add]'));
 console.log('PASS roster: legacy IDs preserved, six slots per template, atomic add/retirement guard, distinct claim/report/workspace/registry, stage add and removal, history unchanged.');
}finally{db.close()}
