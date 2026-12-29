function workerBase(k){return typeof k==='string'?k.replace(/-[B-F]$/, ''):''}
function workerSlot(k){return /-[B-F]$/.test(k||'')?k.slice(-1):'A'}
function teamRole(k){const base=workerBase(k);return base==='dot'?'Dot':Object.hasOwn(unitStyles,base)?roleNames[base]+' '+workerSlot(k):roleNames[k]||k||'—'}
function taskLabel(id){const title=teamState.queue.find(t=>t.id===id)?.title||teamState.events.find(e=>e.task_id===id&&e.task_title)?.task_title;return title?title+' · '+id.slice(0,8):id}
function teamNotice(){return teamError?'<p class="sysnotice" role="status">Журнал не обновлён: '+esc(teamError)+(teamState.loaded?'. Показаны последние доступные записи.':'. Нет доступных данных.')+'</p>':teamState.loaded?'':'<p class="note" role="status">Загружаем журнал…</p>'}
function teamEmpty(message){return teamState.loaded?empty(message):''}
async function loadTeam(silent=true){const id=++teamRequest;let signals=[];try{
 const r=await fetch('/api/team',{cache:'no-store'}),d=await r.json();if(!r.ok||!['queue','reports','workspace','events'].every(k=>Array.isArray(d[k])))throw Error(d.detail||d.error||'Ошибка протокола');
 if(id!==teamRequest)return;signals=takeStageSnapshot(d);teamState={...d,loaded:true};teamError='';
 }catch(e){if(id!==teamRequest)return;stagePrevious=null;teamError=e.message;if(!silent)toast('Не удалось прочитать очередь')}
 updateTeamPanel();syncAgentStage(signals)
}
function teamEventRow(e){return '<div class="record"><div class="bullet">'+icon(e.action==='reported'||e.action==='received'?'file':e.action==='workspace'?'project':'task')+'</div><div class="body"><b>'+esc(teamRole(e.actor))+' · '+esc(teamAction[e.action]||e.action)+'</b><small>'+esc(e.task_id?taskLabel(e.task_id)+' — ':'')+esc(e.description||'')+'</small></div><span class="note">'+esc(dateTime(e.created_at))+'</span></div>'}
function teamHistory(){const events=teamState.events;return '<section class="panel box" style="margin-top:16px"><div class="box-head"><h3>Хронология командного протокола</h3><span class="chip">Журнал операций</span></div><p class="note">Здесь записаны изменения очереди, заметок и отчётов. Роль указывает вызывающая сторона. Журнал не подтверждает личность исполнителя или запуск модели.</p>'+(events.length?events.map(teamEventRow).join(''):teamEmpty('Операций пока нет.'))+'</section>'}
