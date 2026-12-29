const roleNames={dot:'Dot',lead:'Лид',research:'Исследователь',developer:'Разработчик',analyst:'Аналитик',designer:'Дизайнер',reviewer:'Проверяющий'},teamAction={queued:'Добавлено в очередь',claimed:'Задание взято',reported:'Передан отчёт',received:'Отчёт получен',archived:'Перенесено в архив',cancelled:'Снято с исполнения',done:'Завершено',failed:'Ошибка',workspace:'Рабочая заметка'};
let teamRequest=0;
let teamState={queue:[],reports:[],workspace:[],events:[],loaded:false},teamError='';
// Six specialist figures; the original Dot on the island remains part of its artwork.
const unitStyles={
 lead:['#ffce87','#97632e','Лид','M13 21L21 15L43 14L51 21L50 34L42 40L23 40L14 34Z','M25 14L24 8L31 12L37 7L39 13'],
 research:['#75dccc','#327e79','Исслед.','M12 28Q12 15 27 14L43 14Q51 15 52 24L51 32Q47 38 31 39L17 37Z','M17 18L12 12M39 14L43 8'],
 developer:['#91b8ff','#4e70ac','Разраб.','M12 24L17 17L45 16L52 22L51 34L45 39L19 39L12 32Z','M17 17V12H26M42 16L46 10'],
 analyst:['#92d28a','#52804b','Аналитик','M15 22L25 14L43 15L49 23L47 36L40 40L23 38L16 32Z','M29 14L30 8H38'],
 designer:['#ff9fbb','#a75b77','Дизайнер','M11 27Q10 19 21 15L41 13Q53 16 52 26L49 33Q43 40 26 39Q13 37 11 27Z','M19 16L17 11L27 12L32 7'],
 reviewer:['#ebaf80','#915f46','Ревьюер','M12 20L20 16L46 17L52 21L49 32L34 42L18 36Z','M24 15L25 10H37L39 16']};
const unitStateText={working:'В работе',idle:'Нет задач',stale:'Давняя запись',unknown:'Нет данных'};
const stageFresh=15*60*1000,stageReadTTL=35*1000,reportTTL=30*1000;
let stageReadAt=NaN,stagePrevious=null;
function stageClock(){return performance.now()}
function stageWindow(){return Date.parse(teamState.server_time)+(stageClock()-stageReadAt)}
function claimState(t,now){
 const stamp=Date.parse(t.last_action_at);
 if(!['claimed','workspace','reported','received'].includes(t.last_action)||!Number.isFinite(stamp)||!Number.isFinite(now)||stamp>now+2000)return 'unknown';
 return now-stamp<=stageFresh?'working':'stale'
}
function agentStageModel(role,now=stageWindow()){
 const index=teamState.active_claims,items=Array.isArray(index)?index.filter(t=>t.claimant===role&&t.status==='claimed'):[];
 const fresh=teamState.loaded&&!teamError&&Array.isArray(index)&&Number.isFinite(now)&&Number.isFinite(stageReadAt)&&stageClock()-stageReadAt<stageReadTTL;
 const states=items.map(t=>claimState(t,now));
 return {role,items,states,state:!fresh?'unknown':!items.length?'idle':states.includes('working')?'working':states.includes('unknown')?'unknown':'stale',fresh}
}
function unitSVG(role){const base=workerBase(role),[color,shade,,head,aerial]=unitStyles[base],uid='su-'+role,paint='url(#'+uid+')';
 const eyes=base==='research'?'<circle cx="27" cy="27" r="5" fill="#162137" stroke="'+color+'" stroke-width="2.1"/><circle cx="39" cy="26.5" r="2" fill="'+color+'"/>':base==='analyst'?'<path d="M22 30v-3m5 3v-6m5 6v-8m5 7v-4" stroke="'+color+'" stroke-width="2.6" stroke-linecap="round"/>':base==='reviewer'?'<path d="m22 27 3 2 4-5m6 3 3 2 4-5" fill="none" stroke="'+color+'" stroke-width="2.3" stroke-linecap="round"/>':role==='developer'?'<path d="m25 24-4 3 4 2m10-6 4 3-4 3" fill="none" stroke="'+color+'" stroke-width="2.2" stroke-linecap="round"/>':'<path d="M24 25v3m13-4v3" stroke="'+color+'" stroke-width="3.6" stroke-linecap="round"/>';
 return '<svg class="unit-svg" viewBox="0 0 64 68" aria-hidden="true" focusable="false"><defs><linearGradient id="'+uid+'" x1="0%" y1="0%" x2="90%" y2="100%"><stop stop-color="#f6f7ff"/><stop offset=".31" stop-color="'+color+'"/><stop offset=".77" stop-color="'+shade+'"/><stop offset="1" stop-color="#2b304b"/></linearGradient></defs>'+
 '<ellipse cx="32" cy="61" rx="22" ry="5.6" fill="#080d18" opacity=".8"/><ellipse class="foot-light" cx="32" cy="60" rx="20" ry="4.3" fill="none" stroke="'+color+'" stroke-width="1"/><ellipse class="report-ring" cx="32" cy="60" rx="21" ry="5.6" fill="none" stroke="#dcfff2" stroke-width="2"/>'+
 '<path d="M22 51L29 52L29 59Q24 62 18 59L20 55ZM36 51L43 49L45 56Q41 60 34 58Z" fill="'+paint+'" stroke="#21283d" stroke-width="1.2"/>'+
 '<path d="M16 40L20 39L22 44L18 51L14 50L13 47Z" fill="'+paint+'"/><path d="M20 39L39 36L45 39L43 50L36 54L23 53L20 48Z" fill="'+paint+'" stroke="#262c40" stroke-width="1.4"/><path d="m23 40 15-2-2 4-11 1z" fill="#f3f5ff" opacity=".55"/><circle class="status-pip" cx="34" cy="48" r="1.8" fill="#57657b"/>'+
 '<g class="work-trace" aria-hidden="true"><path d="m46 57 7-5 8 1-7 5z" fill="#a2ffe4" opacity=".23"/><path d="m49 56 5-3 5 .4m-10.5 5.2 6.5-1" fill="none" stroke="#abffe5" stroke-width="1.5" stroke-linecap="round"/></g><g class="tool-arm"><path d="m45 39 4 1 2 5 5-2 2 3-8 5-6-4z" fill="'+paint+'" stroke="#262c40" stroke-width="1.1"/><path d="m54 44 3-3" stroke="'+color+'" stroke-width="2" stroke-linecap="round"/></g>'+
 '<g class="unit-head"><path d="'+aerial+'" fill="none" stroke="'+color+'" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="'+head+'" fill="'+paint+'" stroke="#252c43" stroke-width="1.5"/><path d="M17 26Q17 22 22 21L40 20Q45 20 45 24L44 29Q44 32 40 33L23 35Q18 35 17 31Z" fill="#172333"/><path d="M20 24Q29 19 39 22" fill="none" stroke="#c5eafb" opacity=".43" stroke-width="1.3"/>'+eyes+'<path d="M47 24l2-1-1 7-2 1z" fill="'+shade+'"/></g></svg>'
}
function stageLabel(m){return !m.fresh&&teamError?'Нет связи':unitStateText[m.state]}
function activeMembers(){return Array.isArray(teamState.members)?teamState.members.filter(x=>x.active===1||x.active===true).sort((a,b)=>String(a.activated_at||'').localeCompare(String(b.activated_at||''))||Object.keys(unitStyles).indexOf(a.role)-Object.keys(unitStyles).indexOf(b.role)||a.slot.localeCompare(b.slot)):Object.keys(unitStyles).map(role=>({id:role,role,slot:'A',active:1}))}
function stageBot(member,i){const role=member.id,base=member.role,m=agentStageModel(role),label=stageLabel(m);
 return '<button type="button" class="stage-bot" data-stage-role="'+esc(role)+'" data-state="'+m.state+'" aria-haspopup="dialog" aria-label="'+esc(teamRole(role)+': '+label)+'" onclick="openStageAgent(this.dataset.stageRole)" oncontextmenu="event.preventDefault();openStageRetire(this.dataset.stageRole);return false" style="--beat:-'+(i*.27).toFixed(2)+'s">'+unitSVG(role)+'<span class="stage-name">'+esc(unitStyles[base][2]+' '+member.slot)+'</span><span class="stage-status">'+esc(label)+'</span></button>'}
function stageAddButton(){const available=Array.isArray(teamState.members)&&teamState.members.some(x=>!x.active);return available?'<button type="button" class="stage-add" data-stage-add aria-label="Добавить агента на площадку" onclick="openStageAdd()" title="Добавить агента"><span class="stage-add-ring">+</span><span>Добавить</span></button>':''}
function stageMembersKey(){return activeMembers().map(x=>x.id).join(',')+'|'+(Array.isArray(teamState.members)?'ready':'loading')}
function stageRow(){return '<div class="stage-row">'+activeMembers().map(stageBot).join('')+stageAddButton()+'</div>'}
function agentStage(){return '<section id="agentStage" class="agent-stage" aria-label="Команда DOTOS" data-members-key="'+esc(stageMembersKey())+'">'+stageRow()+'</section>'}
function agentRosterPanel(){return '<div id="agentRosterPanel" data-members-key="'+esc(stageMembersKey())+'" class="team-roster-controls">'+activeMembers().map(x=>'<button class="record" type="button" data-stage-roster="'+esc(x.id)+'" onclick="openStageAgent(this.dataset.stageRoster)" oncontextmenu="event.preventDefault();openStageRetire(this.dataset.stageRoster);return false"><span class="bullet">'+icon('bot')+'</span><span class="body"><b>'+esc(teamRole(x.id))+'</b><small>'+esc(stageLabel(agentStageModel(x.id)))+'</small></span></button>').join('')+(Array.isArray(teamState.members)&&teamState.members.some(x=>!x.active)?'<button class="primary" type="button" onclick="openStageAdd()">+ Добавить агента</button>':'')+'</div>'}
function openStageAdd(){if(!Array.isArray(teamState.members)||teamError){toast('Состав команды ещё не загружен');return}const roles=Object.keys(unitStyles),choices=roles.map(role=>{const free=teamState.members.find(x=>x.role===role&&!x.active);return '<button type="button" class="record stage-role-choice" data-add-role="'+esc(role)+'" '+(!free?'disabled':'')+' onclick="changeStageMember(\'add\',this.dataset.addRole,this)"><span class="bullet" style="color:'+unitStyles[role][0]+'">'+icon('bot')+'</span><span class="body"><b>'+esc(roleNames[role])+'</b><small>'+esc(free?'Свободный слот '+free.slot:'Все слоты A–F заняты')+'</small></span><span>+</span></button>'}).join('');drawer('<div class="eyebrow">Командная площадка</div><h2>Добавить агента</h2><p class="note">Выбери роль. Слот получит свободную букву A–F.</p><div id="stageRolePicker">'+choices+'</div><p class="note">Добавление слота не запускает модель.</p>');document.querySelector('#drawer .close')?.focus({preventScroll:true})}
function openStageRetire(id){if(!activeMembers().some(x=>x.id===id))return;drawer('<div class="eyebrow">Управление командой</div><h2>Убрать '+esc(teamRole(id))+'?</h2><p class="note">Задачи, отчёты и история сохранятся. Слот с активной задачей или непрочитанным отчётом отключить нельзя.</p><button class="primary" type="button" data-retire-id="'+esc(id)+'" onclick="changeStageMember(\'retire\',this.dataset.retireId,this)">Убрать с площадки</button> <button type="button" onclick="closeDrawer()">Отмена</button>');document.querySelector('#drawer .close')?.focus({preventScroll:true})}
async function changeStageMember(action,value,button){if(button?.disabled)return;if(button)button.disabled=true;try{const r=await fetch('/api/team/roster/change',{method:'POST',headers:{'Content-Type':'application/json','X-Dot-Owner-Action':'team-roster'},body:JSON.stringify(action==='add'?{action,role:value}:{action,id:value})}),d=await r.json();if(!r.ok||!Array.isArray(d.members))throw Error(d.error||'Не удалось изменить состав');teamRequest++;teamState={...teamState,members:d.members};closeDrawer();syncAgentStage();if(action==='add'){const bot=document.querySelector('[data-stage-role="'+d.member.id+'"]');if(bot){bot.classList.add('stage-arrive');setTimeout(()=>bot.classList.remove('stage-arrive'),750)}}await loadTeam();if(kbVisible())await loadKanban();toast(action==='add'?teamRole(d.member.id)+' добавлен на площадку':'Слот убран; история сохранена.')}catch(e){toast(e.message)}finally{if(button)button.disabled=false}}
function stageCardBody(m){const messages={working:'Есть свежая запись по взятой задаче',idle:'В очереди нет взятых задач',stale:'Задача числится за ролью, но запись давняя',unknown:'Текущий статус не подтверждён'};
 const latest=teamState.events.find(e=>e.actor===m.role);
 return '<span class="stage-card-state">'+esc(messages[m.state])+'</span><p class="note">'+esc(!m.fresh?'Данные неполные или не обновлены. Ниже — только последний доступный срез.':'Расположение фигуры условно. Движение означает запись исполнителя по задаче за последние 15 минут, а не сигнал компьютера.')+'</p>'+
 (m.items.length?'<h3>Взятые задачи · '+m.items.length+'</h3><ul class="stage-tasks">'+m.items.map((t,i)=>'<li><b>'+esc(t.title)+'</b><small>'+esc(!m.fresh?'Последний известный статус':m.states[i]==='working'?'Свежая запись':m.states[i]==='stale'?'Давняя запись':'Время не подтверждено')+' · '+esc(teamAction[t.last_action]||'Действие не определено')+' · '+esc(dateTime(t.last_action_at))+'</small></li>').join('')+'</ul>':'')+
 '<dl><dt>Последнее действие роли в журнале</dt><dd>'+esc(latest?(teamAction[latest.action]||latest.action)+' · '+dateTime(latest.created_at):'Нет записей в доступной истории')+'</dd><dt>Время среза протокола</dt><dd>'+esc(dateTime(teamState.server_time))+'</dd></dl>'
}
function openStageAgent(role){if(!Object.hasOwn(unitStyles,workerBase(role)))return;const m=agentStageModel(role);
 drawer('<section id="agentWorkCard" data-role="'+role+'" data-state="'+m.state+'"><div class="eyebrow">Командная площадка · роль</div><h2>'+esc(teamRole(role))+'</h2><div data-stage-detail>'+stageCardBody(m)+'</div>'+(activeMembers().some(x=>x.id===role)?'<button type="button" data-retire-role="'+esc(role)+'" onclick="openStageRetire(this.dataset.retireRole)">Убрать с площадки</button>':'')+'</section>');document.querySelector('#drawer .close')?.focus({preventScroll:true})
}
function syncAgentStage(signals=[]){const stage=document.querySelector('#agentStage'),key=stageMembersKey();
 if(stage&&stage.dataset.membersKey!==key){const focused=stage.contains(document.activeElement)?document.activeElement.dataset.stageRole:null;stage.dataset.membersKey=key;stage.innerHTML=stageRow();if(focused)stage.querySelector('[data-stage-role="'+focused+'"]')?.focus({preventScroll:true})}
 const panel=document.querySelector('#agentRosterPanel');if(panel&&panel.dataset.membersKey!==key){const temp=agentRosterPanel();panel.dataset.membersKey=key;panel.innerHTML=temp.slice(temp.indexOf('>')+1,temp.lastIndexOf('</div>'))}
 const count=document.querySelector('#activeRosterCount');if(count)count.textContent=String(activeMembers().length);if(panel)for(const button of panel.querySelectorAll('button[data-stage-roster]')){const label=stageLabel(agentStageModel(button.dataset.stageRoster)),small=button.querySelector('small');if(small&&small.textContent!==label)small.textContent=label;}
 if(stage){for(const b of stage.querySelectorAll('button[data-stage-role]')){
  const role=b.dataset.stageRole,m=agentStageModel(role),label=stageLabel(m);b.dataset.state=m.state;b.setAttribute('aria-label',teamRole(role)+': '+label);let text=b.querySelector('.stage-status');if(text.textContent!==label)text.textContent=label;
  if(m.state!=='working')b.classList.remove('report-pulse');
  else if(signals.includes(role)){b.classList.add('report-pulse');clearTimeout(b._reportTimer);b._reportTimer=setTimeout(()=>b.classList.remove('report-pulse'),1100)}
 }}
 const card=document.querySelector('#drawer.open #agentWorkCard');if(card){const m=agentStageModel(card.dataset.role);card.dataset.state=m.state;const el=card.querySelector('[data-stage-detail]'),html=stageCardBody(m);if(el._stageHTML!==html){el.innerHTML=html;el._stageHTML=html}}
}
function takeStageSnapshot(d){
 const stamp=Date.parse(d.server_time),signals=[];
 if(stagePrevious&&Number.isFinite(stamp)&&stamp>=stagePrevious.stamp&&Array.isArray(d.active_claims)){
  for(const e of d.events){const at=Date.parse(e.created_at);if(e.id&&e.action==='reported'&&!stagePrevious.ids.has(e.id)&&at>=stagePrevious.stamp&&at<=stamp&&stamp-at<=reportTTL&&d.active_claims.some(t=>t.id===e.task_id&&t.claimant===e.actor&&t.status==='claimed'))signals.push(e.actor)}
 }
 stageReadAt=stageClock();stagePrevious=Number.isFinite(stamp)?{stamp,ids:new Set(d.events.map(e=>e.id))}:null;return signals
}
