// Reproduce the confusing "empty Kanban" using six completed, never-archived
// in-memory cards. Fetch the exact requested HTML route; no live Site traffic.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import {createWorkerFixture,startTestPage} from './test-fixture.mjs';
const {db,f,env}=createWorkerFixture();
async function op(name,args){const r=await f('/api/team/operation','POST',{name,arguments:args});assert.equal(r.status,200,name);return (await r.json()).result;}
try{
  const cards=[];
  for(let n=0;n<6;n++)cards.push(await op('team_enqueue',{title:(n<3?'[SCAN-10] ':n<5?'[OLD-1] ':'')+'Проверка маршрута '+n,...(n===1||n===2?{parent_task_id:cards[0].id}:{})}));
  for(const c of cards){
    const args={role_id:'reviewer',task_id:c.id};
    await op('team_claim',args);
    await op('team_finish',{...args,status:'done',summary:'Синтетический результат'});
  }
  const nav=(ui,label)=>ui.qa('#nav button').find(b=>b.textContent.includes(label));
  const closed=ui=>ui.q('#kanban [data-k-stage-jump="closed"]');
  for(const url of ['/kanban','/kanban/','/#kanban']){
    const u=await startTestPage(url,env,{viewportWidth:390});
    assert.equal(u.location.pathname,new URL(url,'https://fixture.invalid').pathname);
    assert(u.requests.includes('/api/team/board'));
    assert(u.q('#kanban'));assert.match(closed(u)?.textContent||'',/\b6\b/,'closed count visible alongside stage shortcuts');
    assert.equal(u.qa('#kanban [data-k-stage-jump]').length,5);
    assert(u.q('[data-k-summary]').textContent.includes('Все задачи завершены (6)'));
    assert.equal(u.qa('#kanban .kb-single .kb-stage-empty').length,4);
    assert.equal(u.qa('#kanban .kb-single [data-kanban-stage="closed"] button[data-task-card]').length,6);
    assert.match(u.page,/\.kb-single\s+\.kb-stage-empty\s*\{[^}]*display:\s*none/,'empty lanes hidden when one stage is occupied');
    await u.click(closed(u));assert.equal(u.qa('#kanban [data-kanban-stage]').length,1);
    const folders=u.qa('#kanban details[data-k-closed-group]');assert.equal(folders.length,2,'real parent and legacy prefix folders');
    const parentFolder=folders.find(x=>x.dataset.kClosedGroup==='parent:'+cards[0].id),legacy=folders.find(x=>x.dataset.kClosedGroup==='tag:OLD-1');
    assert(parentFolder&&legacy&&!parentFolder.open&&!legacy.open,'completed folders default collapsed');
    assert.equal(parentFolder.querySelectorAll('button[data-task-card]').length,3);assert.equal(legacy.querySelectorAll('button[data-task-card]').length,2);
    parentFolder.open=true;await u.poll();assert(u.qa('#kanban details[data-k-closed-group]').find(x=>x.dataset.kClosedGroup==='parent:'+cards[0].id).open,'folder expansion survives polling');
    assert(u.q('#kanban button[data-task-card="'+cards[5].id+'"]'),'standalone card remains outside folders');

    assert(u.q('[data-k-all]'),'all-results view present even when first lanes are empty');
    await u.click(u.q('[data-k-all]'));
    for(const c of cards)assert(u.q('#kanban [data-k-all-list] button[data-task-card="'+c.id+'"]'),'all-results view includes '+c.id);
    await u.click(u.q('#kanban button[data-task-card="'+cards[5].id+'"]'));
    assert.equal(u.q('#kanbanTaskDetail')?.dataset.taskId,cards[5].id);
  }
  for(const entry of ['/kanban?task='+cards[3].id,'/#kanban/'+cards[3].id]){
    const u=await startTestPage(entry,env);
    assert.equal(u.q('#drawer.open #kanbanTaskDetail')?.dataset.taskId,cards[3].id,'direct item entry '+entry);
  }
  const ui=await startTestPage('/',env);
  await ui.click(nav(ui,'Задачи'));
  assert(ui.q('#kanban')&&closed(ui).textContent.includes('6'),'empty manual board cannot hide the team board');
  await ui.click(ui.q('[data-task-source="manual"]'));assert(!ui.q('#kanban'));
  const title='Ручной план отдельно';
  await f('/api/save','POST',{kind:'task',title,status:'planned'});
  await ui.click(ui.q('#refreshBtn'));assert(ui.q('#main').textContent.includes(title));
  await ui.click(ui.q('[data-task-source="team"]'));assert(ui.q('#kanban'));
  await ui.click(nav(ui,'Агенты'));assert(ui.q('#kanban')&&closed(ui).textContent.includes('6'));
  const group=ui.q('#kanban select[data-k-focus="group"]');assert(group);
  await ui.change(group,cards[0].id);
  assert(!ui.q('#kanban button[data-task-card="'+cards[5].id+'"]'));
  await ui.click(ui.q('#kanban [data-k-reset-group]'));
  assert(ui.q('#kanban button[data-task-card="'+cards[5].id+'"]'),'clear filter restores unrelated tasks');

  const local=createWorkerFixture();local.env.DOTOS_LOCAL=true;
  try{
    await local.f('/api/snapshot','POST',{source:'dot_automations',records:[{id:'sample',kind:'automation',title:'Тест расписания',status:'scheduled',schedule:'Каждый час',last_run:'2026-12-29T11:00:00Z',next_run:'2026-12-29T12:00:00Z'}]});
    const u=await startTestPage('/',local.env);
    assert.match(u.q('#main').textContent,/SQLite/);assert.doesNotMatch(u.q('#main').textContent,/Статусы из Activity или планов/);
    for(const label of ['Мой день','Агенты','Задачи','Проекты','Планировщик','Интеграции']){await u.click(nav(u,label));assert(u.q('#main').textContent.trim().length>0,label);}
    for(const label of ['Автоматизации','Файлы','Журнал','Аналитика','Память','Настройки']){await u.click(nav(u,'Ещё'));const link=u.qa('#drawer button').find(b=>b.textContent.trim()===label);assert(link,label);await u.click(link);assert(u.q('#main').textContent.trim().length>0,label);if(label==='Автоматизации'){assert.match(u.q('#main').textContent,/Каждый час/);assert.match(u.q('#main').textContent,/Следующий:/);}if(label==='Настройки')assert.match(u.q('#main').textContent,/Локальная SQLite/);}
    console.log('PASS: all main sections, compact overview, actual local storage label and automation schedule fields. Compiled DOM fixture.');
  }finally{local.db.close()}

  // A failed real Worker read against an unavailable D1 binding is not an empty board.
  let offline=true;
  const broken={DB:{prepare(){throw Error('fixture storage unavailable');}}};
  const status=await startTestPage('/kanban',env,{intercept:async u=>{
    if(offline&&u.pathname==='/api/team/board')return worker.fetch(new Request(u),broken);
  }});
  assert(status.q('#kanban .kb-warning'));assert(!status.q('#kanban [data-kanban-stage]'));
  assert(!status.q('#kanban').textContent.includes('На этом этапе нет задач'));
  offline=false;await status.click(status.q('[data-k-focus="retry"]'));assert(!status.q('#kanban .kb-warning'));assert.match(closed(status).textContent,/\b6\b/);
  offline=true;await status.poll();assert(status.q('#kanban .kb-warning'));assert.match(closed(status).textContent,/\b6\b/);
  console.log('PASS: six completed cards, direct /kanban and /kanban/, legacy hash, per-card links, visible counts/all-results control, auto parent/tag folders and preserved expansion, Tasks vs manual, Agents, reset scope, failed D1 vs stale snapshot. Local URL/DOM checks; no pixel rendering.');
}finally{db.close();}

