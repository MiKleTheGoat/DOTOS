// In-process DOM contract for the compiled owner page. No browser, pixels or WebGL.
// Use the actual inline handlers, page startup, poll callbacks and state patches.
// This intentionally supports only the selectors/markup needed by this page.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createTestDocument} from './test-fixture.mjs';
import worker from '../dist/server/index.js';

const page=await (await worker.fetch(new Request('https://fixture.invalid/'),{})).text();
const code=page.match(/<script>([\s\S]*?)<\/script>/)[1];
const shell=page.match(/<body>([\s\S]*?)<script>/)[1];
const ids=['lead','research','developer','analyst','designer','reviewer'];
const base=Date.parse('2027-01-03T13:00:00Z'), iso=n=>new Date(base+n).toISOString();
const reference={task_id:'q1',actor:'designer'};
const event=(id,action,ms)=>({id,action,...reference,created_at:iso(ms),description:'Тест'});
const task=(id,title,action='claimed',ms=0)=>({id,title,claimant:'designer',status:'claimed',updated_at:iso(0),last_action:action,last_action_at:iso(ms)});
const snap=(ms,active_claims=[],events=[])=>({server_time:iso(ms),queue:[],workspace:[],reports:[],events,active_claims});

const doc=createTestDocument(shell);
const intervals=[],timers=new Map(),storage={getItem:()=>null,setItem(){}};
let ms=0,serial=0,view=null,unblock,loads=0,mounted=[];
const gate=new Promise(done=>{unblock=done;});
const ctx={document:doc,performance:{now:()=>ms},Date,Intl,URLSearchParams,localStorage:storage,sessionStorage:storage,
  location:{pathname:'/',search:'',hash:''},history:{replaceState(){}},window:{scrollTo(){},DotWorld:{mount:async(_el,kind)=>{mounted.push(kind);},dispose(){}}},
  setTimeout:(fn,delay)=>{timers.set(++serial,{fn,at:ms+delay});return serial;},clearTimeout:id=>timers.delete(id),
  setInterval:(fn,delay)=>{intervals.push({delay,fn});return ++serial;},
  fetch:async path=>{
    if(path==='/api/bootstrap')return Response.json({server_time:iso(0),records:[]});
    assert.equal(path,'/api/team');
    if(loads++===0)await gate;
    return view instanceof Error?Response.json({error:view.message},{status:503}):Response.json(view);
  }
};
vm.createContext(ctx);
const run=(s)=>vm.runInContext(s,ctx);
const step=()=>new Promise(r=>setImmediate(r));
const query=s=>doc.querySelector(s),btn=id=>query('button[data-stage-role="'+id+'"]'),card=()=>query('#drawer.open #agentWorkCard');
const advance=n=>{ms+=n;for(const [key,t] of timers)if(t.at<=ms){timers.delete(key);t.fn();}};
const poll=async d=>{view=d;const n=loads;for(const t of intervals.filter(x=>x.delay===10000))await t.fn();await step();assert.equal(loads,n+1,'real team polling callback should fetch');};
const activate=el=>{
  assert(el&&el.tagName==='BUTTON'&&!Object.hasOwn(el.attrs,'disabled')&&el.attrs.tabindex!=='-1','keyboard-addressable native control');
  assert(el.attrs.onclick);ctx.testControl=el;run('(function(){'+el.attrs.onclick+'}).call(testControl)');
};
const allIn=state=>ids.forEach(role=>assert.equal(btn(role)?.dataset.state,state,role));
run(code);await step();
const scene=query('#scene #worldclip #world'),stage=query('#agentStage');
assert.doesNotMatch(query('#main').textContent,/Статусы из Activity или планов|Ручное перемещение задачи не запускает агента/);
assert.match(query('#main').textContent,/Активные планы/);
assert(scene&&scene.children.includes(stage),'stage must share the world transform with both islands');
const islands=scene.querySelectorAll('button.island');assert.equal(islands.length,2);
assert(islands.every(i=>!i.contains(stage)&&!stage.contains(i)),'islands and role buttons remain separate native targets');
assert(!scene.contains(query('[data-stage-hint]')),'status legend is outside the zoomed scene');
assert.deepEqual(query('#agentStage').querySelectorAll('button[data-stage-role]').map(b=>b.dataset.stageRole).sort(),[...ids].sort());
allIn('unknown'); // Still waiting on first protocol fetch, not the idle state.
view=snap(0);unblock();await step();allIn('idle');

const t=task('q1','Проверить макет <вариант B>'), head=event('e1','claimed',0);
await poll(snap(0,[t],[head]));
assert.equal(btn('designer').dataset.state,'working');assert.equal(btn('lead').dataset.state,'idle');
assert.match(btn('designer').attrs['aria-label'],/Дизайнер/);
activate(btn('designer'));assert.equal(card().dataset.role,'designer');
assert(card().textContent.includes(t.title));assert.equal(doc.activeElement,query('#drawer .close'));
const workingCard=card();
const w=task('q1',t.title,'workspace',2000);
await poll(snap(2000,[w],[event('e2','workspace',2000),head]));
assert.equal(card(),workingCard);assert(card().textContent.includes('Рабочая заметка'));
assert(!btn('designer').classList.contains('report-pulse'));
const r=task('q1',t.title,'reported',3000), report=event('e3','reported',3000);
await poll(snap(3000,[r],[report,head]));
assert(btn('designer').classList.contains('report-pulse'),'new addressed report should flash once');
assert(!btn('lead').classList.contains('report-pulse'));
advance(1300);assert(!btn('designer').classList.contains('report-pulse'));
await poll(snap(5000,[r],[report,head]));assert(!btn('designer').classList.contains('report-pulse'),'do not replay observed report on refresh');
assert(card().textContent.includes('Передан отчёт'));
await poll(snap(6000,[],[event('e4','done',6000),report]));allIn('idle');
assert(!card().textContent.includes(t.title));assert.equal(card().dataset.state,'idle');

const old=task('q2','Давняя задача','claimed',-1000000);
await poll(snap(6000,[old]));assert.equal(btn('designer').dataset.state,'stale');assert(card().textContent.includes(old.title));
await poll(snap(7000,[old,r]));assert.equal(btn('designer').dataset.state,'working');
assert(card().textContent.includes(old.title)&&card().textContent.includes(t.title));
advance(36000);intervals.find(x=>x.delay===5000).fn();allIn('unknown');
await poll(new Error('Нет тестового соединения'));allIn('unknown');assert.equal(card().dataset.state,'unknown');
await poll(snap(9000,[r],[report]));assert.equal(btn('designer').dataset.state,'working');assert(!btn('designer').classList.contains('report-pulse'),'first read after outage cannot replay history');
const bad=snap(10000);delete bad.active_claims;await poll(bad);allIn('unknown');
await poll({...snap(11000),server_time:'неизвестно'});allIn('unknown');
await poll(snap(12000,[{...t,last_action_at:'неизвестно'}]));assert.equal(btn('designer').dataset.state,'unknown');
await poll(snap(14000));allIn('idle');
activate(query('#drawer .close'));assert(!card());assert.equal(doc.activeElement,btn('designer'));
assert.match(page,/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.agent-stage[^}]+animation:\s*none\s*!important/);
assert.match(page,/\[data-state=working\]\s*\.tool-arm\s*\{[^}]*animation:[^;}]*infinite/);

for(const kind of ['mac','cloud']){
  const island=query('#scene').querySelectorAll('button.island').find(b=>b.attrs.onclick.includes("'"+kind+"'"));
  activate(island);const viewer=query('#drawer #island3d');
  assert(viewer);assert(query('#drawer img.island-art'));
  assert.match(query('#drawer').textContent,/Общая команда DOT OS/);
  assert.deepEqual(query('#islandTeam').querySelectorAll('button[data-island-role]').map(b=>b.dataset.islandRole).sort(),[...ids].sort());
  assert.doesNotMatch(query('#drawer').textContent,/Нет подтверждённых данных об агентах/);
  const rotate=query('#drawer').querySelectorAll('button').find(b=>b.attrs.onclick?.includes('open3D('));
  activate(rotate);assert.equal(mounted.at(-1),kind);
  const bytes=new Uint8Array(await (await worker.fetch(new Request('https://fixture.invalid/assets/'+kind+'.glb'),{})).arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(0,4)),'glTF');
  activate(query('#drawer .close'));
}
assert.match(run("status({source:'dot_activity',status:'complete',category:'Фоновый мониторинг'})"),/Готово · мониторинг/);
assert.match(run("status({source:'dot_activity',status:'in_progress'})"),/Активная тема/);
assert.match(run("status({source:'manual',status:'working'})"),/Выполняется/);
console.log('PASS: compiled HQ DOM contract: six buttons, unknown/idle/working/stale, task card, note/report pulse once, finish, outage/recovery, reduced-motion CSS, native button/focus and both GLB entry points. Not a pixel or keyboard-engine test.');

