// Metadata only. Browser never fetches a registry link in the background.
const regRoleNames={lead:'Лид',research:'Исследователь',developer:'Разработчик',analyst:'Аналитик',designer:'Дизайнер',reviewer:'Проверяющий'};
const regKinds={mcp:'MCP',plugin:'Плагин',skill:'Навык'};
const regPolicies={unassigned:'Не назначено',allow:'Разрешено',deny:'Запрещено'};
const regStates={listed:'Есть в каталоге',verified:'Проверено использованием',unavailable:'Недоступно'};
const regSources={tool_catalog:'Каталог инструментов',skill_catalog:'Каталог навыков',authorized_read:'Проверка разрешённой операцией'};
let regData=null,regError='',regSeq=0,regFilterKind='',regFilterRole='',regFilterPolicy='',regQuery='';
function registryPage(){return head('Возможности команды','Интеграции','Реестр ссылок и правила для шести ролей. Права самого ChatGPT настраиваются отдельно.')+
 '<section class="panel box reg" id="registry"><div class="reg-head"><div><h2>MCP, плагины и навыки</h2><p class="note">Запись в каталоге Dot не подтверждает запуск или доступ роли. Назначение в таблице меняет правило команды, но не выдаёт системные права.</p></div><div><button type="button" onclick="loadRegistry()">Обновить список</button> <button type="button" class="primary" onclick="regEdit()">+ Добавить ссылку</button></div></div><div id="regBody" aria-live="polite">'+regMarkup()+'</div></section>'}
function regOptions(obj,val,first){return (first?'<option value="">'+esc(first)+'</option>':'')+Object.entries(obj).map(([v,n])=>'<option value="'+esc(v)+'" '+(v===val?'selected':'')+'>'+esc(n)+'</option>').join('')}
function regStamp(x){if(!x)return 'Не проверено';const t=new Date(x.observed_at);const label=x.state==='listed'&&['skill_catalog','tool_catalog'].includes(x.source)?'Подтверждено каталогом Dot':regStates[x.state]||'Не проверено';return esc(label)+' · '+esc(regSources[x.source]||'Источник неизвестен')+' · записано '+esc(Number.isFinite(t.getTime())?dateTime(x.observed_at):'без даты')+(x.last_verified_at?' · проверка '+esc(dateTime(x.last_verified_at)):x.state==='verified'?' · время использования не указано':'')}
function regMarkup(){
 if(!regData)return '<p role="status">'+esc(regError||'Загружаем реестр…')+'</p>';
 const local=regData.mode==='local',roles=regFilterRole?[regFilterRole]:regData.roles;
 const rows=regData.entries.filter(e=>(!regFilterKind||e.kind===regFilterKind)&&(!regQuery||e.name.toLowerCase().includes(regQuery.toLowerCase()))&&(!regFilterPolicy||roles.some(r=>e.policy[r]===regFilterPolicy)));
 return (regError?'<p role="status" class="kb-warning">'+esc(regError)+' Показан предыдущий срез.</p>':'')+
 '<p class="reg-location">'+(local?'LOCAL · личная база этого компьютера. Облачные подключения здесь не проверяются.':'DOT OS · облачная рабочая область. Список обновляет Dot по проверенным сведениям. Наблюдение Dot не означает доступ для каждой роли.')+'</p>'+
 regInventoryMarkup()+
 '<div class="reg-filters"><label>Поиск<input id="regQuery" type="search" value="'+esc(regQuery)+'" placeholder="По названию" oninput="regQuery=this.value;regDraw(true)"></label>'+
 '<label>Тип<select onchange="regFilterKind=this.value;regDraw()">'+regOptions(regKinds,regFilterKind,'Все типы')+'</select></label>'+
 '<label>Роль<select onchange="regFilterRole=this.value;regDraw()">'+regOptions(regRoleNames,regFilterRole,'Все роли')+'</select></label>'+
 '<label>Назначение<select onchange="regFilterPolicy=this.value;regDraw()">'+regOptions(regPolicies,regFilterPolicy,'Все')+'</select></label></div>'+
 (!rows.length?'<p class="reg-empty">'+(regData.entries.length?'По этому фильтру ничего не найдено.':'Реестр пока пуст. Выберите позиции из инвентаря или добавьте ссылку вручную. Роли по умолчанию не назначены.')+'</p>':
 '<div class="reg-scroll" tabindex="0" aria-label="Доступы по ролям"><table class="reg-matrix"><thead><tr><th>Возможность / источник</th>'+roles.map(r=>'<th>'+esc(regRoleNames[r])+'</th>').join('')+'</tr></thead><tbody>'+rows.map(e=>{
 const src=e.observations.dot, discovery=e.discovery;
 return '<tr><th scope="row"><button class="linkbtn" type="button" data-reg-id="'+esc(e.id)+'" onclick="regEdit(this.dataset.regId)">'+esc(e.name)+'</button><small>'+esc(regKinds[e.kind])+' · '+(discovery?'Из инвентаря владельца':e.origin==='manual'?'Ручная запись владельца':'Из каталога')+'</small>'+(discovery?'<small>'+regInvEvidence(discovery)+'</small>':'')+'<small>'+((local||!src)?'Использование Dot не подтверждено':'Dot: '+regStamp(src))+'</small></th>'+
 roles.map(r=>'<td><label class="sr-reg" for="rg-'+esc(e.id)+'-'+r+'">'+esc(e.name)+' — '+esc(regRoleNames[r])+'</label><select id="rg-'+esc(e.id)+'-'+r+'" data-reg-id="'+esc(e.id)+'" data-reg-role="'+r+'" data-policy="'+esc(e.policy[r])+'" onchange="regAssign(this)">'+regOptions(regPolicies,e.policy[r])+'</select><small>'+regStamp(e.observations[r])+'</small></td>').join('')+'</tr>'}).join('')+'</tbody></table></div>')+
 '<details class="reg-log"><summary>Журнал изменений реестра · '+regData.audit.length+'</summary>'+(regData.audit.length?regData.audit.slice(0,100).map(e=>'<p><strong>'+esc(e.name)+'</strong> · '+esc(regRoleNames[e.scope]||({dot:'Dot',owner:'Владелец'}[e.scope])||e.scope)+' · '+esc(dateTime(e.created_at))+'<br>'+esc(e.detail)+'</p>').join(''):'<p>Записей пока нет.</p>')+'</details>';
}
function regDraw(search=false){const el=document.querySelector('#regBody');if(!el)return;const x=el.querySelector('.reg-scroll')?.scrollLeft||0,log=el.querySelector('.reg-log')?.open;el.innerHTML=regMarkup();const scroll=el.querySelector('.reg-scroll');if(scroll)scroll.scrollLeft=x;if(log&&el.querySelector('.reg-log'))el.querySelector('.reg-log').open=true;if(search){const f=el.querySelector('#regQuery');f?.focus();f?.setSelectionRange(f.value.length,f.value.length)}}
async function loadRegistry(){const seq=++regSeq;try{const r=await fetch('/api/registry',{cache:'no-store'});if(!r.ok)throw Error();const v=await r.json();if(!Array.isArray(v.entries)||!Array.isArray(v.roles)||!Array.isArray(v.audit))throw Error();if(seq!==regSeq)return;if(regData&&regData.mode!==v.mode)regInvReset();regData=v;regError='';}catch{if(seq!==regSeq)return;regError='Не удалось загрузить реестр.'}regDraw()}
async function regPost(action,body){const r=await fetch('/api/registry/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Dot-Registry':'owner'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Изменение не сохранено.');return d;}
async function regAssign(el){const id=el.dataset.regId,r=el.dataset.regRole,old=el.dataset.policy;el.disabled=true;try{await regPost('assign',{id,role_id:r,policy:el.value});await loadRegistry();toast('Правило команды сохранено.')}catch(err){el.value=old;el.disabled=false;toast(err.message)}}
function regEdit(id=null){
 const e=regData?.entries.find(x=>x.id===id),found=!!e?.discovery,catalog=!!(e&&(found||e.origin==='catalog'||Object.keys(e.observations||{}).length));
 drawer('<div class="eyebrow">Настройка владельца</div><h2>'+(e?'Свойства возможности':'Добавить ссылку')+'</h2><form id="regForm"><label for="rgName">Название</label><input id="rgName" name="name" required maxlength="100" '+(found?'readonly':'')+' value="'+esc(e?.name||'')+'"><label for="rgType">Тип</label><select id="rgType" name="kind" '+(catalog?'disabled':'')+'>'+regOptions(regKinds,e?.kind||'mcp')+'</select>'+
 '<label for="rgURL">Публичная HTTPS-ссылка</label><input id="rgURL" name="url" type="url" '+(catalog?'readonly': 'required')+' maxlength="1500" placeholder="https://…" value="'+esc(e?.url||'')+'">'+
 (found?'<p class="note">'+regInvEvidence(e.discovery)+'. Название и тип сохранены как в проверке. URL не требуется.</p>':'')+
 (e?.url?'<a href="'+esc(e.url)+'" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Открыть ссылку ↗</a>':'')+
 '<label for="rgNote">Заметка без секретов</label><textarea id="rgNote" name="note" maxlength="500" rows="3">'+esc(e?.note||'')+'</textarea>'+
 '<p class="note">URL сохраняется как закладка. Код, OAuth и разрешения не загружаются. Не вставляйте токены или приватные подписанные ссылки.</p><button class="primary submit" type="submit">Сохранить</button></form>');
 const f=document.querySelector('#regForm');f.onsubmit=async ev=>{ev.preventDefault();const submit=f.querySelector('[type=submit]');if(submit.disabled)return;submit.disabled=true;
 try{await regPost('save',{...(e?{id:e.id}:{}),name:f.elements.name.value,kind:f.elements.kind.value,url:f.elements.url.value||null,note:f.elements.note.value});closeDrawer();await loadRegistry();toast('Сохранено в реестре.')}catch(err){toast(err.message);submit.disabled=false}};
}
