// The shipped page, real Worker routes and all SQL migrations; synthetic content only.
// No service credentials, browser connections, persistence or production requests.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import {createWorkerFixture,startTestPage} from './test-fixture.mjs';

const {env,db,f}=createWorkerFixture(),base='https://kanban-fixture.invalid',prefix='[TEST-BOARD]';
async function get(path){const r=await f(path);assert.equal(r.status,200,path);return r.json();}
async function op(name,args,expected=200){const r=await f('/api/team/operation','POST',{name,arguments:args});const data=await r.json();assert.equal(r.status,expected,name+': '+JSON.stringify(data));return data.result;}
const enqueue=(title,parent)=>op('team_enqueue',{title:prefix+' '+title,...(parent?{parent_task_id:parent,role_id:'lead'}:{})});
const of=id=>'/api/team/task?id='+encodeURIComponent(id);
const work=(id,role)=>({task_id:id,role_id:role});
const stages=['queued','working','reported','received','closed'];
const board=()=>get('/api/team/board');
const card=async(id)=>(await board()).cards.find(c=>c.id===id);
const detail=id=>get(of(id));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const startPage=(address,siteEnv=env)=>startTestPage(address,siteEnv);

try{
  const manual=(await (await f('/api/save','POST',{kind:'task',title:'Отдельный ручной план',status:'planned'})).json());
  const root=await enqueue('Исходное поручение');
  const ui=await startPage('#kanban');
  await ui.click(ui.q('#kanban [data-k-focus="new"]'));
  const form=ui.q('#qForm');assert(form&&ui.q('#qParent').textContent.includes(root.title));
  const title=prefix+' Подзадача A';
  ui.q('#qTitle').value=title;ui.q('#qDesc').value='Работу выбирает исполнитель';ui.q('#qParent').value=root.id;
  await form.onsubmit({target:form,preventDefault(){}});await tick();
  const a=(await board()).cards.find(t=>t.title===title);assert(a,'owner form created child');
  const b=await enqueue('Подзадача B',root.id);await ui.poll();
  for(const t of [a,b]){
    const c=await card(t.id);assert.equal(c.parent_task_id,root.id);assert.equal(c.parent_title,root.title);
    assert.equal(c.stage,'queued');assert.equal(c.claimant,null);assert.equal(c.role_hint,'');
  }
  assert(!(await card(manual.id)),'manual task must not become a team card');
  assert.equal((await f('/api/team/task')).status,400);
  assert.equal((await f(of(crypto.randomUUID()))).status,404);
  await op('team_enqueue',{title:'Лишний третий уровень',parent_task_id:a.id},409);
  const column=stage=>ui.q('[data-kanban-stage="'+stage+'"]');
  const entry=id=>ui.q('button[data-task-card="'+id+'"]');
  const where=(id,stage)=>assert(column(stage)?.contains(entry(id)),id+' must appear in '+stage);
  const drawer=()=>ui.q('#drawer.open #kanbanTaskDetail');
  assert(ui.q('#kanban'),'direct /#kanban mounts board');
  assert.deepEqual(ui.qa('[data-kanban-stage]').map(n=>n.dataset.kanbanStage).sort(),[...stages].sort());
  where(a.id,'queued');where(b.id,'queued');assert(!entry(manual.id));

  const aa=work(a.id,'analyst'),bb=work(b.id,'designer'),rr=work(root.id,'lead');
  await op('team_claim',rr);await op('team_claim',aa);await op('team_claim',bb);
  await ui.poll();where(a.id,'working');where(root.id,'working');
  await ui.click(entry(a.id));assert.equal(drawer()?.dataset.taskId,a.id);
  assert(drawer().textContent.includes(root.title),'parent title shown on child');
  const v1='  Таблица <A>\n  Строка 1',v2='\nСтрока 2 & итог\n',neighbor='Другая задача, не источник для A';
  const note=(args,content)=>op('team_workspace_write',{...args,name:'notes.md',content});
  await note(aa,v1);await note(aa,v2);await note(bb,neighbor);
  // Same name and same writer without task binding: not an artifact of A.
  await op('team_workspace_write',{role_id:'analyst',name:'notes.md',content:'Глобальная версия'});
  const rep1=await op('team_report',{...aa,to_role:'reviewer',report:'Отчёт одному: <сверка> & подробности'});
  const rep2=await op('team_report',{...aa,to_role:'lead',report:'Отчёт другому: результат A'});
  const repB=await op('team_report',{...bb,to_role:'lead',report:'Дизайнер: результат по B'});
  const stageA=await card(a.id);assert.equal(stageA.stage,'reported');assert.equal(stageA.unread_count,2);
  await ui.poll();where(a.id,'reported');
  assert.equal(drawer()?.dataset.taskId,a.id,'poll must refresh open card, not navigate away');assert(ui.requests.includes(of(a.id)));
  const d=await detail(a.id);
  assert.deepEqual(d.artifacts.map(x=>x.content).sort(),[v1,v2].sort());
  assert(d.artifacts.every(x=>x.versioned&&x.name==='notes.md'&&x.role_id==='analyst'));
  assert.equal(new Set(d.artifacts.map(x=>x.event_id)).size,2);assert(!d.reports.some(x=>x.id===repB.id));
  assert.equal(d.parent.id,root.id);assert.equal(d.parent.title,root.title);
  assert.deepEqual(d.child_reports,[]);
  for(const r of d.reports){const row=drawer().querySelector('[data-task-report="'+r.id+'"]');assert(row,r.id);assert(row.textContent.includes(r.body));}
  assert(drawer().textContent.includes(v1)&&drawer().textContent.includes(v2),'show exact saved versions, including whitespace');
  const openedVersion=d.artifacts.find(v=>v.content===v1);
  const art=()=>drawer().querySelector('[data-k-art="'+openedVersion.event_id+'"]');
  assert(art().querySelector('summary'),'native disclosure can be expanded');
  assert.equal(art().querySelector('pre').textContent,v1);
  art().open=true; // Native disclosure state; verify subsequent app-render preserves it.
  assert(drawer().querySelector('[data-task-report="'+rep1.id+'"]').textContent.includes('Аналитик A → Проверяющий A'));
  assert(drawer().querySelector('[data-task-report="'+rep2.id+'"]').textContent.includes('Аналитик A → Лид A'));
  assert(!drawer().textContent.includes(neighbor)&&!drawer().textContent.includes('Глобальная версия'));
  const ack=async(rep,role)=>op('team_acknowledge',{role_id:role,report_id:rep.id});
  await ack(rep2,'lead');await ui.poll();where(a.id,'reported');
  const partial=await card(a.id);assert.equal(partial.unread_count,1);assert.equal(partial.latest_report.id,rep2.id);assert(partial.latest_report.read_at);assert.equal(partial.stage_at,rep1.created_at);
  assert(art().open,'poll with new receipt must not collapse the chosen artifact version');
  assert(drawer().querySelector('[data-task-report="'+rep2.id+'"]').textContent.includes('Получение подтверждено'));
  assert(drawer().querySelector('[data-task-report="'+rep1.id+'"]').textContent.includes('Ожидает подтверждения'));
  const remaining=(await detail(a.id)).reports;
  assert(remaining.find(r=>r.id===rep2.id).read_at);assert.equal(remaining.find(r=>r.id===rep1.id).read_at,null);
  const finalAck=await ack(rep1,'reviewer');await ack(repB,'lead');await ui.poll();where(a.id,'received');where(b.id,'received');
  const allRead=await detail(a.id);assert(allRead.reports.every(r=>r.read_at));assert.equal(allRead.task.stage_at,finalAck.read_at);
  for(const msg of [rep1,rep2]){
    assert(allRead.events.some(e=>e.action==='received'&&e.report_id===msg.id));
    assert(allRead.events.some(e=>e.action==='reported'&&e.report_id===msg.id));
  }
  const finish=(args,status)=>op('team_finish',{...args,status,summary:status==='done'?'Сдано':'Зафиксирована ошибка'});
  await finish(aa,'done');await finish(bb,'failed');await ui.poll();where(a.id,'closed');where(b.id,'closed');where(root.id,'working');
  assert.equal(drawer()?.dataset.taskId,a.id);assert.equal((await card(b.id)).status,'failed');
  await ui.click(drawer().querySelector('[data-k-jump="'+root.id+'"]'));assert.equal(drawer()?.dataset.taskId,root.id);
  await ui.click(drawer().querySelector('[data-k-jump="'+b.id+'"]'));assert.equal(drawer()?.dataset.taskId,b.id);
  assert(drawer().textContent.includes(neighbor));assert(!drawer().textContent.includes(v1));
  await ui.click(drawer().querySelector('[data-k-jump="'+root.id+'"]'));
  const parent=await detail(root.id);
  assert.equal(parent.task.status,'claimed');assert.equal(parent.reports.length,0);
  assert.deepEqual(new Set(parent.children.map(x=>x.id)),new Set([a.id,b.id]));
  assert.deepEqual(new Set(parent.child_reports.map(x=>x.id)),new Set([rep1.id,rep2.id,repB.id]));
  for(const msg of parent.child_reports){assert(msg.task_title);assert(drawer().textContent.includes(msg.body));assert(drawer().textContent.includes(msg.task_title));}
  const summary=await op('team_report',{...rr,to_role:'dot',report:'Сводка лида о двух подзадачах'});
  await ui.poll();where(root.id,'reported');assert(drawer().textContent.includes('Сводка лида о двух подзадачах'));
  await ack(summary,'dot');await finish(rr,'done');await ui.poll();where(root.id,'closed');
  const archived=await worker.fetch(new Request(base+'/api/team/admin/archive',{method:'POST',headers:{'Content-Type':'application/json','X-Dot-Owner-Action':'archive-selected'},body:JSON.stringify({run:prefix,ids:[a.id,b.id,root.id]})}),env);
  assert.equal(archived.status,200);
  const historical=(await get('/api/team/board?archived=1')).cards;assert.equal(historical.length,3);assert(historical.every(c=>c.stage==='closed'));
  assert.deepEqual((await board()).cards,[]);assert.equal((await detail(root.id)).child_reports.length,3);
  assert.equal((await detail(a.id)).artifacts.length,2);
  await ui.poll();await ui.click(ui.q('#drawer .close'));assert(!entry(a.id));
  await ui.click(ui.q('#kanban [data-k-focus="archive"]'));
  assert(ui.q('#teamArchiveList')?.textContent.includes(root.title),'archived task is discoverable in the archive UI');
  assert(ui.q('#teamArchiveList').textContent.includes(a.title)&&ui.q('#teamArchiveList').textContent.includes(b.title));
  await ui.click(ui.q('#teamArchiveList button[data-task-card="'+a.id+'"]'));
  assert.equal(drawer()?.dataset.taskId,a.id);assert(drawer().textContent.includes(v1)&&drawer().textContent.includes(v2));
  assert(drawer().querySelector('[data-task-report="'+rep2.id+'"]').textContent.includes('Получение подтверждено'));
  await ui.click(ui.q('[data-k-back="archive"]'));
  assert(ui.q('#teamArchiveList').textContent.includes(root.title));
  // Entry paths linked from both the roster page and the original manual task board.
  const agentView=await startPage('#agents'),openFromAgent=agentView.q('button[data-open-kanban]');
  await agentView.click(openFromAgent);assert(agentView.q('#kanban'));
  const taskNav=agentView.qa('#nav button').find(n=>n.textContent.includes('Задачи'));
  await agentView.click(taskNav);assert(agentView.q('#kanban'),'Tasks defaults to team board');
  await agentView.click(agentView.q('[data-task-source="manual"]'));assert(agentView.q('#main').textContent.includes(manual.title));assert(!agentView.q('#kanban'));
  await agentView.click(agentView.q('[data-task-source="team"]'));assert(agentView.q('#kanban'));
  assert.equal((await get('/api/bootstrap')).records.find(x=>x.id===manual.id).status,manual.status);
  console.log('PASS: actual Worker SQLite + compiled Kanban UI callbacks; Agents/Tasks/deep link, parent and 2 self-claimed children, 5 stages, 3 addressed reports, exact versioned artifacts, polling in open detail, parent summary, terminal/archived records and unchanged manual board. DOM, not pixel rendering.');
}finally{db.close();}


// Migrate an actual v0.6-shaped tiny fixture. The new detail must label what is
// missing; the current global note is not the historical content of this task.
const historicId=crypto.randomUUID(), oldEvent=crypto.randomUUID(), at='2026-01-01T00:00:00.000Z';
const historical=createWorkerFixture({beforeMigration(db,migration){
  if(!migration.startsWith('0003_'))return;
  db.prepare('INSERT INTO team_queue(id,title,description,status,claimant,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(historicId,'Старая карточка','Сохранена до версии 0.7','done','analyst',at,at);
  db.prepare('INSERT INTO team_events(id,task_id,actor,action,description,created_at) VALUES (?,?,?,?,?,?)')
    .run(oldEvent,historicId,'analyst','workspace','Сохранена рабочая заметка old.md',at);
  db.prepare('INSERT INTO team_workspace(role_id,name,content,updated_at) VALUES (?,?,?,?)')
    .run('analyst','old.md','Текущий текст не является исторической версией',at);
}});
try{
  const old=await (await historical.f(of(historicId))).json();
  assert.equal(old.artifacts.length,1);
  assert.deepEqual([old.artifacts[0].name,old.artifacts[0].event_id,old.artifacts[0].versioned,old.artifacts[0].content],['old.md',oldEvent,false,null]);
  const ui=await startPage('#kanban',historical.env);
  await ui.click(ui.q('button[data-task-card="'+historicId+'"]'));
  const disclosure=ui.q('details[data-k-art="'+oldEvent+'"]');
  assert(disclosure&&!disclosure.querySelector('pre'));
  assert(disclosure.textContent.includes('не сохранён'));
  assert(!ui.q('#kanbanTaskDetail').textContent.includes('Текущий текст не является исторической версией'));
  console.log('PASS: v0.6 → v0.7 migration keeps an old note event explicitly unversioned in the actual task detail.');
}finally{historical.db.close();}
