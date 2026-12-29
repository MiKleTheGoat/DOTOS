import {importSelection} from './inventory-selection.js';
/*
 * Owner-private metadata catalogue. Never fetch, resolve, install, import or
 * execute a URL. Observations are supplied by an authorized caller, not proof
 * that a role can use a connector. Assignment is a team convention.
 */
export const registryRoles=['lead','research','developer','analyst','designer','reviewer'];
const kinds=['mcp','plugin','skill'], policies=['allow','deny','unassigned'];
const sources=['tool_catalog','skill_catalog','authorized_read'],states=['listed','verified','unavailable'];
const uuid=()=>crypto.randomUUID(), time=()=>new Date().toISOString();
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
class InputError extends Error{constructor(message,code=400){super(message);this.code=code;}}
function requireField(test,detail){if(!test)throw new InputError(detail);}
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const keys=(v,allowed)=>requireField(object(v)&&Object.keys(v).every(k=>allowed.includes(k)),'Недопустимые поля.');
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/i.test(s);
function line(v,max,required=false){
 requireField(typeof v==='string'&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)&&(!required||!!v.trim()),'Пустая строка или превышен лимит текста.');
 return v.trim();
}
function safeLink(v){
 if(v==null||v==='')return null;
 const s=line(v,1500,true);let u;try{u=new URL(s)}catch{throw new InputError('Нужна полная публичная HTTPS-ссылка.');}
 const host=u.hostname.toLowerCase();
 requireField(/^https:\/\//i.test(s)&&u.protocol==='https:'&&!u.username&&!u.password&&host.includes('.')&&!host.endsWith('.local')&&!host.endsWith('.internal')&&!/^\d+\.\d+\.\d+\.\d+$/.test(host)&&!host.startsWith('['),'Нужна публичная HTTPS-ссылка без учётных данных.');
 requireField(![...u.searchParams.keys()].some(k=>/(?:token|secret|passw|authorization|signature|api.?key|credential|session|^code$)/i.test(k))&&!/(?:access_token|api_key|password|signature)=/i.test(u.hash),'Не сохраняйте секреты или закрытые подписанные ссылки.');
 return u.href;
}
async function bodyOf(req){
 if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(req.headers.get('content-type')||''))throw new InputError('Требуется JSON.',415);
 const cap=65536;if(Number(req.headers.get('content-length'))>cap)throw new InputError('Слишком большой запрос.',413);
 const reader=req.body?.getReader();if(!reader)throw new InputError('Нет данных.');const decoder=new TextDecoder('utf-8',{fatal:true});
 let n=0,s='';try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>cap){await reader.cancel();throw new InputError('Слишком большой запрос.',413)}s+=decoder.decode(value,{stream:true})}return JSON.parse(s+decoder.decode())}
 catch(e){if(e instanceof InputError)throw e;throw new InputError('Некорректный JSON.')}finally{reader.releaseLock()}
}
const event=(db,id,action,scope,detail,at)=>db.prepare('INSERT INTO registry_events(id,entry_id,action,scope,detail,created_at) VALUES (?,?,?,?,?,?)').bind(uuid(),id,action,scope,detail,at);
const roleOK=r=>registryRoles.includes(r);
async function exists(db,id){requireField(validId(id),'Неверный ID записи.');return db.prepare('SELECT * FROM registry_entries WHERE id=?').bind(id).first();}
export async function registryRead(env,role=null){
 if(role!==null)requireField(roleOK(role),'Неизвестная роль.');
 const db=env.DB;
 const q=[db.prepare('SELECT e.id,e.kind,e.name,e.url,e.note,e.origin,e.created_at,e.updated_at,d.source AS discovery_source,d.detected_at,d.imported_at FROM registry_entries e LEFT JOIN registry_discoveries d ON d.entry_id=e.id ORDER BY e.name,e.id'),
 role?db.prepare('SELECT entry_id,role_id,policy,updated_at FROM registry_policy WHERE role_id=?').bind(role):db.prepare('SELECT * FROM registry_policy'),
 role?db.prepare("SELECT * FROM registry_observations WHERE scope IN (?, 'dot')").bind(role):db.prepare('SELECT * FROM registry_observations')];
 if(!role)q.push(db.prepare('SELECT e.id,e.entry_id,r.name,e.action,e.scope,e.detail,e.created_at FROM registry_events e JOIN registry_entries r ON r.id=e.entry_id ORDER BY e.created_at DESC,e.rowid DESC LIMIT 100'));
 const [catalog,assigned,observed,audit]=await db.batch(q),entries=catalog.results.map(({discovery_source,detected_at,imported_at,...row})=>{
  const policy=Object.fromEntries((role?[role]:registryRoles).map(r=>[r,'unassigned'])),observations={};
  return {...row,policy,observations,discovery:discovery_source?{source:discovery_source,detected_at,imported_at}:null};
 });
 const idx=new Map(entries.map(v=>[v.id,v]));
 assigned.results.forEach(x=>{const e=idx.get(x.entry_id);if(e)e.policy[x.role_id]=x.policy});
 if(!env.DOTOS_LOCAL)observed.results.forEach(x=>{const e=idx.get(x.entry_id);if(e)e.observations[x.scope]={state:x.state,source:x.source,observed_at:x.observed_at,last_verified_at:x.last_verified_at}});
 return {mode:env.DOTOS_LOCAL?'local':'hosted',entries,audit:audit?.results||[],scope:role,roles:registryRoles,server_time:time()};
}
async function save(db,v){
 keys(v,['id','kind','name','url','note']);requireField(kinds.includes(v.kind),'Неизвестный тип.');
 const name=line(v.name,100,true),url=safeLink(v.url),note=line(v.note??'',500),at=time();
 const previous=v.id?await exists(db,v.id):null;if(v.id&&!previous)throw new InputError('Запись не найдена.',404);
 if(previous&&(previous.name!==name||previous.kind!==v.kind)&&await db.prepare('SELECT entry_id FROM registry_discoveries WHERE entry_id=?').bind(v.id).first())throw new InputError('Нельзя перенести признак статической проверки на другое имя или тип.',409);
 if(!previous&&!url)throw new InputError('Для ручного добавления нужна HTTPS-ссылка.');
 if(url){const hit=await db.prepare('SELECT id FROM registry_entries WHERE kind=? AND url=?').bind(v.kind,url).first();if(hit&&hit.id!==v.id)throw new InputError('Ссылка этого типа уже есть в реестре.',409);}
 // An observation is bound to the identity (catalog key/type/URL), not a mutable hyperlink.
 if(previous&&(previous.catalog_key||previous.origin==='catalog')&&(previous.kind!==v.kind||(previous.url??null)!==url))throw new InputError('Тип и ссылка подтверждённой позиции неизменяемы. Добавьте новую запись.',409);
 const id=previous?.id??uuid();if(previous&&previous.name===name&&previous.url===url&&previous.note===note&&previous.kind===v.kind)return {id,changed:false};
 await db.batch([previous?db.prepare('UPDATE registry_entries SET kind=?,name=?,url=?,note=?,updated_at=? WHERE id=?').bind(v.kind,name,url,note,at,id):db.prepare("INSERT INTO registry_entries(id,kind,name,url,note,origin,created_at,updated_at) VALUES(?,?,?,?,?,'manual',?,?)").bind(id,v.kind,name,url,note,at,at),event(db,id,previous?'edited':'created','owner',previous?'Изменены метаданные.':'Добавлена ссылка. Ничего не установлено.',at)]);
 return {id,changed:true};
}
async function assign(db,v){
 keys(v,['id','role_id','policy']);requireField(roleOK(v.role_id)&&policies.includes(v.policy),'Неверная роль или политика.');
 if(!await exists(db,v.id))throw new InputError('Запись не найдена.',404);
 const from=(await db.prepare('SELECT policy FROM registry_policy WHERE entry_id=? AND role_id=?').bind(v.id,v.role_id).first())?.policy??'unassigned';
 if(from===v.policy)return {changed:false,policy:from};
 const at=time();await db.batch([db.prepare('INSERT INTO registry_policy(entry_id,role_id,policy,updated_at) VALUES(?,?,?,?) ON CONFLICT(entry_id,role_id) DO UPDATE SET policy=excluded.policy,updated_at=excluded.updated_at').bind(v.id,v.role_id,v.policy,at),event(db,v.id,'policy',v.role_id,from+' → '+v.policy,at)]);
 return {changed:true,policy:v.policy};
}
async function observe(env,v){
 if(env.DOTOS_LOCAL)throw new InputError('Облачные наблюдения недоступны в локальной копии.',403);
 keys(v,['scope','source','items']);requireField(v.scope==='dot'||roleOK(v.scope),'Неверная область.');
 requireField(sources.includes(v.source)&&Array.isArray(v.items)&&v.items.length>0&&v.items.length<=100,'Неверный источник или размер партии (1–100).');
 const normalized=v.items.map(x=>{
  keys(x,['key','kind','name','url','state','verified_at']);requireField(typeof x.key==='string'&&/^[a-z0-9][a-z0-9_.:-]{0,119}$/.test(x.key)&&kinds.includes(x.kind)&&states.includes(x.state),'Неверная запись каталога.');
  requireField(x.state!=='verified'||v.source==='authorized_read','Запись в каталоге не считается проверкой использования.');
  let checked=null;
  if(x.verified_at!==undefined){
   requireField(x.state==='verified'&&typeof x.verified_at==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(x.verified_at)&&Number.isFinite(Date.parse(x.verified_at))&&Date.parse(x.verified_at)<=Date.now()+60000,'Укажите известное время успешной проверки в UTC.');
   checked=new Date(x.verified_at).toISOString();
  }
  return {...x,checked,name:line(x.name,100,true),url:safeLink(x.url)};
 });
 const names=new Set(),links=new Set();for(const x of normalized){const k=x.kind+':'+x.key,l=x.kind+':'+x.url;requireField(!names.has(k)&&(!x.url||!links.has(l)),'Повтор ключа или ссылки.');names.add(k);links.add(l);}
 const at=time(),db=env.DB,sql=[];
 for(const x of normalized){
  const k=x.kind+':'+x.key;
  let row=await db.prepare('SELECT id,catalog_key,kind,url FROM registry_entries WHERE catalog_key=?').bind(k).first();
  if(!row&&x.url){row=await db.prepare('SELECT id,catalog_key,kind,url FROM registry_entries WHERE kind=? AND url=?').bind(x.kind,x.url).first();if(row?.catalog_key&&row.catalog_key!==k)throw new InputError('Ссылка связана с другим ключом каталога.',409);}
  const id=row?.id||uuid();
  if(!row)sql.push(db.prepare("INSERT INTO registry_entries(id,catalog_key,kind,name,url,origin,created_at,updated_at) VALUES(?,?,?,?,?,'catalog',?,?)").bind(id,k,x.kind,x.name,x.url,at,at));
  else if(!row.catalog_key)sql.push(db.prepare('UPDATE registry_entries SET catalog_key=?,updated_at=? WHERE id=?').bind(k,at,id));
  sql.push(db.prepare('INSERT INTO registry_observations(entry_id,scope,state,source,observed_at,last_verified_at) VALUES(?,?,?,?,?,?) ON CONFLICT(entry_id,scope) DO UPDATE SET state=excluded.state,source=excluded.source,observed_at=excluded.observed_at,last_verified_at=CASE WHEN excluded.last_verified_at IS NULL THEN registry_observations.last_verified_at WHEN registry_observations.last_verified_at IS NULL THEN excluded.last_verified_at ELSE max(registry_observations.last_verified_at, excluded.last_verified_at) END').bind(id,v.scope,x.state,v.source,at,x.checked),
    event(db,id,'observed',v.scope,x.source+' · '+x.state,at));
 }
 await db.batch(sql);return {count:normalized.length,scope:v.scope,source:v.source,observed_at:at};
}
export async function registryRoute(req,env,url){
 try{
  const path=url.pathname;
  if(req.method==='GET'){
   if(path==='/api/registry')return json(await registryRead(env));
   if(path==='/api/registry/role')return json(await registryRead(env,url.searchParams.get('role_id')??''));
   return json({error:'Не найдено.'},404);
  }
  if(req.method!=='POST'||!['/api/registry/save','/api/registry/assign','/api/registry/observe','/api/registry/import-selection'].includes(path))return json({error:'Операция недоступна.'},405);
  const origin=req.headers.get('origin');
  if(req.headers.get('x-dot-registry')!=='owner'||(origin!==null&&origin!==url.origin)||(env.DOTOS_LOCAL&&origin!==url.origin))return json({error:'Требуется операция владельца в разрешённом контексте.'},403);
  if(path==='/api/registry/import-selection'&&origin!==url.origin)return json({error:'Выбор подтверждается в интерфейсе владельца.'},403);
  const body=await bodyOf(req);
  if(path==='/api/registry/import-selection')return json(await importSelection(env.DB,body,msg=>new InputError(msg)));
  return json(path.endsWith('/save')?await save(env.DB,body):path.endsWith('/assign')?await assign(env.DB,body):await observe(env,body));
 }catch(e){return json({error:e instanceof InputError?e.message:'Не удалось сохранить или прочитать реестр.'},e instanceof InputError?e.code:500)}
}
