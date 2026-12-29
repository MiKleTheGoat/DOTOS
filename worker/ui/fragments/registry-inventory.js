// Inventory is an in-memory preview. regInvCommit is the only network mutation.
// The browser scanner only asks for read handles; it never opens a manifest.
const invSourceKinds={skills_dir:'skill',plugin_cache:'plugin',mcp_bundle:'mcp',mcp_config:'mcp'};
const invReasons={skills_dir:'В папке навыка есть SKILL.md',plugin_cache:'В кэше есть маркер plugin.json',mcp_bundle:'В папке пакета есть manifest.json или server.json',mcp_config:'Имя зарегистрировано в конфигурации · запуск не проверялся'};
const invRootKinds=new Map([['skills','skill'],['cache','plugin'],['claude extensions','mcp'],['mcp','mcp'],['mcp-bundles','mcp']]);
const regInvFresh=()=>({items:null,selected:new Set(),hidden:false,stamp:'',method:'',mode:'',message:'',busy:false,partial:false});
let inv=regInvFresh();
function regInvReset(){inv=regInvFresh()}
function regInvEvidence(d){
 const reason=invReasons[d.source]||'Источник не указан';
 return 'Локальная статическая проверка · '+esc(reason)+(d.detected_at?' · '+esc(dateTime(d.detected_at)):'');
}
const regInvName=n=>typeof n==='string'&&n===n.trim()&&n===n.normalize('NFKC')&&n.length<=64&&/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(n)&&!n.includes('..')&&!/[0-9a-f]{24,}/i.test(n)&&!/(?:^|[ ._-])(?:sk-|gh[pousr]_|github_pat_|xox[a-z]-|eyJ[a-z0-9_-]{12}|AKIA[A-Z0-9]{12})/i.test(n)&&!/^\w{8}-\w{4}-\w{4}-\w{4}-\w{12}$/i.test(n);
const regInvKey=x=>x.kind+':'+x.name.normalize('NFKC').toLowerCase();
function regInvDupe(i){
 const x=inv.items[i],key=regInvKey(x);
 if(regData.entries.some(e=>regInvKey(e)===key))return 'Уже есть в реестре';
 return inv.items.slice(0,i).some(y=>regInvKey(y)===key)?'Повтор в списке':'';
}
function regInvChosen(){return [...inv.selected].filter(i=>inv.items?.[i]&&!regInvDupe(i))}
const regInvCommitText=n=>'Добавить выбранные (+'+n+')';
function regInvPreview(){
 if(!inv.items)return '';
 const count=regInvChosen().length;
 const rows=inv.items.map((x,i)=>{
   const dup=regInvDupe(i);
   if(dup&&inv.hidden)return '';
   return '<li><label class="inv-row"><input type="checkbox" data-inv-index="'+i+'" onchange="regInvToggle(this)" '+(dup||inv.busy?'disabled ':'')+(!dup&&inv.selected.has(i)?'checked':'')+'><span><strong>'+esc(x.name)+'</strong><small>'+esc(invReasons[x.source])+'</small></span><span class="inv-kind">'+esc(regKinds[x.kind])+(dup?' · '+esc(dup):'')+'</span></label></li>';
 }).join('');
 return '<div id="regInventoryPreview" class="inv-preview" tabindex="-1" aria-labelledby="invPreviewTitle"><h4 id="invPreviewTitle">Предпросмотр · '+inv.items.length+'</h4><p>'+esc(inv.method)+' · дата проверки '+esc(dateTime(inv.stamp))+' · назначений ролям нет.</p>'+
 (inv.partial?'<p class="kb-warning">Достигнут предел просмотра. Это неполный список.</p>':'')+
 (inv.items.length?'<label class="inv-hide"><input type="checkbox" onchange="regInvHide(this)" '+(inv.hidden?'checked ':'')+(inv.busy?'disabled':'')+'> Скрыть повторы</label>':'')+
 (rows?'<ul>'+rows+'</ul>':'<p class="reg-empty">'+(inv.items.length?'Новых позиций нет.':'Подходящих позиций не найдено.')+'</p>')+
 '<div class="inv-actions"><button id="regInventoryCommit" type="button" class="primary" onclick="return regInvCommit()" '+(!count||inv.busy||regError?'disabled':'')+'>'+regInvCommitText(count)+'</button><button type="button" onclick="regInvDiscard()" '+(inv.busy?'disabled':'')+'>Сбросить список</button></div></div>';
}
function regInventoryMarkup(){
 if(!regData||!['local','hosted'].includes(regData.mode))return '';
 const local=regData.mode==='local',disabled=inv.busy||regError?'disabled':'';
 return '<section class="inv" id="regInventory" aria-labelledby="invTitle"><div class="eyebrow">'+(local?'LOCAL · на этом компьютере':'HOSTED · в облачной базе')+'</div><h3 id="invTitle">'+(local?'Просмотр локальных возможностей':'Импортировать проверенный инвентарь')+'</h3><p>'+
 (local?'Выберите только папку навыков skills, кэш плагинов cache, Claude Extensions или отдельную папку mcp / mcp-bundles. Браузер проверит названия папок и наличие файлов-маркеров, не открывая их.':'Облачный сайт не просматривает компьютер. Подготовьте инвентарь локально и выберите его здесь.')+
 '</p><p class="note">Файл создаётся командой <code>dotos scan --output dotos-inventory.json</code>. Не выбирайте конфигурации. До подтверждения ничего не сохраняется и не отправляется.</p><div class="inv-actions">'+
 (local?'<button type="button" id="regLocalScan" onclick="return regInvScan()" '+disabled+'>Просмотреть локально</button>':'')+
 '<label class="inv-file">Импортировать проверенный инвентарь<input type="file" id="regInventoryFile" accept=".json" onchange="return regInvFile(this)" oncancel="regInvCancelled()" '+disabled+'></label></div><p class="inv-status" id="regInventoryStatus" role="status" aria-live="polite">'+esc(inv.message)+'</p>'+regInvPreview()+'</section>';
}
// Update just this panel; keep the matrix and its filters untouched.
function regInvDraw(focus){
 const host=document.querySelector('#regInventory');
 if(host){
   // A fixed inner wrapper avoids replacing the focus target for registry filters.
   const markup=regInventoryMarkup();
   host.innerHTML=markup.slice(markup.indexOf('>')+1,markup.lastIndexOf('</section>'));
   if(focus==='status'){const s=document.querySelector('#regInventoryStatus');s?.setAttribute('tabindex','-1');s?.focus()}
   if(focus==='preview')document.querySelector('#regInventoryPreview')?.focus();
   if(focus==='input')document.querySelector('#regInventoryFile')?.focus();
 }
}
function regInvDiscard(){if(inv.busy)return;regInvReset();inv.message='Предпросмотр очищен.';regInvDraw('input')}
function regInvCancelled(){if(inv.busy)return;regInvReset();inv.message='Выбор отменён. Ничего не отправлено.';regInvDraw('status')}
function regInvToggle(el){
 if(inv.busy||!inv.items)return;
 const i=Number(el.dataset.invIndex);if(!Number.isInteger(i)||!inv.items[i]||regInvDupe(i))return;
 if(el.checked)inv.selected.add(i);else inv.selected.delete(i);
 const n=regInvChosen().length,b=document.querySelector('#regInventoryCommit');if(b){b.disabled=!n||!!regError;b.textContent=regInvCommitText(n)}
}
function regInvHide(el){if(inv.busy)return;inv.hidden=el.checked;regInvDraw();document.querySelector('#regInventory .inv-hide input')?.focus()}
function regInvComplete(run,items,stamp,method,partial=false){
 if(inv!==run||regData?.mode!==run.mode)return;
 Object.assign(inv,{busy:false,items,stamp,method,partial,message:'Предпросмотр готов. Пока ничего не отправлено.'});
 regInvDraw('preview');
}
function regInvFail(run,msg){
 if(inv!==run)return;
 regInvReset();inv.message=msg;regInvDraw('status');
}
function regInvBegin(message){
 regInvReset();Object.assign(inv,{mode:regData.mode,busy:true,message});regInvDraw();return inv;
}
// The bytes of ONE explicitly chosen inventory export are the only file contents
// this module ever accepts. Reject wrong filenames and oversized files before text().
async function regInvFile(input){
 if(inv.busy||regError||!['local','hosted'].includes(regData?.mode))return;
 const f=input.files?.[0];if(!f){regInvCancelled();return}
 const run=regInvBegin('Проверяем формат выбранного инвентаря…');
 if(!/^dotos-inventory(?:-[A-Za-z0-9_-]{1,32})?\.json$/.test(f.name)||!(f.size>0&&f.size<=65536)){regInvFail(run,'Нужен файл dotos-inventory.json или dotos-inventory-имя.json до 64 КиБ, созданный командой dotos scan.');return}
 try{
   const d=JSON.parse(await f.text());
   const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
   if(!exact(d,['format','generated_at','items'])||d.format!=='dotos-inventory-v1'||typeof d.generated_at!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(d.generated_at)||!Number.isFinite(Date.parse(d.generated_at))||Date.parse(d.generated_at)<Date.UTC(2000,0)||Date.parse(d.generated_at)>Date.now()+300000||!Array.isArray(d.items)||d.items.length>100)throw Error();
   if(!d.items.every(x=>exact(x,['name','kind','source'])&&regInvName(x.name)&&typeof x.source==='string'&&Object.hasOwn(invSourceKinds,x.source)&&invSourceKinds[x.source]===x.kind))throw Error();
   regInvComplete(run,d.items.map(({name,kind,source})=>({name,kind,source})),d.generated_at,'Файл инвентаря; дата из экспорта');
 }catch{regInvFail(run,'Файл не принят: проверьте формат экспорта, дату и список позиций (до 100). Ничего не отправлено.')}
}
async function regInvScan(){
 if(inv.busy||regError||regData?.mode!=='local')return;
 const run=regInvBegin('Ожидаем выбор папки…');
 if(typeof window.showDirectoryPicker!=='function'){regInvFail(run,'Выбор папки не поддерживается этим браузером. Выполните dotos scan и выберите готовый JSON.');return}
 try{
   const root=await window.showDirectoryPicker({mode:'read'});
   const type=invRootKinds.get(String(root?.name||'').toLowerCase());
   if(root?.kind!=='directory'||!type){regInvFail(run,'Папка не подходит. Выберите только skills, cache, Claude Extensions, mcp или mcp-bundles. Просмотр не начат.');return}
   run.message='Проверяем наличие маркеров…';regInvDraw();
   const {items,partial}=await regInvWalk(root,type);
   regInvComplete(run,items,new Date().toISOString(),'Локальный просмотр папки',partial);
 }catch(e){
   regInvFail(run,e?.name==='AbortError'?'Выбор папки отменён. Ничего не отправлено. Можно выбрать JSON после dotos scan.':'Папка недоступна для просмотра. Проверьте выбор или используйте JSON после dotos scan. Ничего не отправлено.');
 }
}
async function regInvWalk(root,type){
 const items=[],seen=new Set(),stop={};let budget=600,partial=false;
 const step=()=>{if(--budget<0)throw stop};
 const ignored=new Set(['node_modules','vendor_modules','documents','downloads','desktop','library','windows','system','users','appdata','src','dist','bin','lib','assets','tmp','logs','data']);
 async function *dirs(d){
   for await(const h of d.values()){
     step();if(h.kind==='directory'&&regInvName(h.name)&&!ignored.has(h.name.toLowerCase()))yield h;
   }
 }
 async function handle(d,name,dir=false){
   step();try{
     const h=dir?await d.getDirectoryHandle(name):await d.getFileHandle(name);
     return h?.kind===(dir?'directory':'file')?h:null;
   }catch(e){if(e?.name==='NotFoundError'||e?.name==='TypeMismatchError')return null;throw e}
 }
 const add=(name,source)=>{
   const key=name.normalize('NFC').toLowerCase();if(seen.has(key))return;seen.add(key);
   items.push({name,kind:invSourceKinds[source],source});if(items.length>=100)throw stop;
 };
 async function plugin(d){
   for(const prefix of ['.codex-plugin','.claude-plugin']){
     const m=await handle(d,prefix,true);
     if(m&&await handle(m,'plugin.json'))return true;
   }
   return false;
 }
 try{
   for await(const a of dirs(root)){
     if(type==='skill'){if(await handle(a,'SKILL.md'))add(a.name,'skills_dir');continue}
     if(type==='mcp'){if(await handle(a,'manifest.json')||await handle(a,'server.json'))add(a.name,'mcp_bundle');continue}
     // Only a dedicated cache selected by the owner: plugin, namespace/plugin or namespace/plugin/version.
     if(await plugin(a)){add(a.name,'plugin_cache');continue}
     for await(const b of dirs(a)){
       if(await plugin(b)){add(b.name,'plugin_cache');continue}
       for await(const v of dirs(b)){
         if(!/^(?:v?\d[\w.-]{0,62}|latest|current|stable|local|dev)$/i.test(v.name))continue;
         if(await plugin(v)){add(b.name,'plugin_cache');break}
       }
     }
   }
 }catch(e){if(e!==stop)throw e;partial=true}
 return {items,partial};
}
async function regInvCommit(){
 if(inv.busy||regError||!inv.items||!inv.mode||inv.mode!==regData?.mode)return;
 const items=regInvChosen().map(i=>{const {name,kind,source}=inv.items[i];return {name,kind,source}});
 if(!items.length)return;
 const run=inv;inv.busy=true;inv.message='Сохраняем только отмеченные позиции…';regInvDraw();
 try{
   const r=await regPost('import-selection',{items,generated_at:run.stamp});
   if(!Number.isInteger(r.added)||!Number.isInteger(r.skipped)||r.selected!==items.length)throw Error();
   if(run!==inv)return;
   regInvReset();inv.message='Добавлено: '+r.added+'. Пропущено повторов: '+r.skipped+'. Назначения и доступы не изменены.';
   await loadRegistry();regInvDraw('status');
 }catch{if(run!==inv)return;inv.busy=false;inv.message='Не удалось подтвердить сохранение. Обновите список перед повторной отправкой.';regInvDraw('status')}
}
