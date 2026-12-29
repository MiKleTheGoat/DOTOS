/*
 * Import already selected public metadata. No file API, outbound URL, command,
 * manifest body, platform observation or role assignment is accepted here.
 */
const kindOf={skills_dir:'skill',plugin_cache:'plugin',mcp_bundle:'mcp',mcp_config:'mcp'};
const details={skills_dir:'маркер навыка',plugin_cache:'маркер пакета плагина',mcp_bundle:'маркер пакета MCP',mcp_config:'имя в конфигурации MCP'};
const keyOf=(kind,name)=>kind+':'+name.normalize('NFKC').toLowerCase();
const shape=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const safeName=n=>typeof n==='string'&&n===n.trim()&&n===n.normalize('NFKC')&&n.length<=64&&/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(n)&&!n.includes('..')&&!/[0-9a-f]{24,}/i.test(n)&&!/(?:^|[ ._-])(?:sk-|gh[pousr]_|github_pat_|xox[a-z]-|eyJ[a-z0-9_-]{12}|AKIA[A-Z0-9]{12})/i.test(n)&&!/^\w{8}-\w{4}-\w{4}-\w{4}-\w{12}$/i.test(n);
export async function importSelection(db,body,invalid){
 const check=(test,msg)=>{if(!test)throw invalid(msg)};
 check(shape(body,['items','generated_at'])&&Array.isArray(body.items)&&body.items.length>=1&&body.items.length<=100,'Выберите от 1 до 100 записей.');
 const t=body.generated_at,detected=Date.parse(t),now=Date.now();check(typeof t==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(t)&&Number.isFinite(detected)&&detected>=Date.UTC(2000,0)&&detected<=now+300000,'Некорректная дата инвентаризации.');
 const existing=await db.prepare('SELECT kind,name FROM registry_entries').all(),existingKeys=new Set(existing.results.map(e=>keyOf(e.kind,e.name))),seen=new Set(),pending=[];
 for(const item of body.items){
  check(shape(item,['name','kind','source'])&&typeof item.source==='string'&&Object.hasOwn(kindOf,item.source)&&item.kind===kindOf[item.source]&&safeName(item.name),'Недопустимые метаданные: принимаются только безопасное имя, тип и причина статической проверки.');
  const k=keyOf(item.kind,item.name);check(!seen.has(k),'Повтор одного имени и типа в запросе.');seen.add(k);
  if(!existingKeys.has(k))pending.push({id:crypto.randomUUID(),event:crypto.randomUUID(),k,n:item.name,t:item.kind,s:item.source,d:'Добавлено по выбору владельца: '+details[item.source]+'. Запуск не проверялся.'});
 }
 if(!pending.length)return {selected:seen.size,added:0,skipped:seen.size};
 const stamp=new Date(now).toISOString(),payload=JSON.stringify(pending);
 // Conditional insert plus evidence and audit are one transaction. Retry only
 // skips an already present entry; it does not change policy or observations.
 const rows="SELECT json_extract(value,'$.id') id,json_extract(value,'$.event') ev,json_extract(value,'$.k') k,json_extract(value,'$.n') n,json_extract(value,'$.t') t,json_extract(value,'$.s') s,json_extract(value,'$.d') d FROM json_each(?)";
 const [inserted]=await db.batch([
  db.prepare("WITH i AS ("+rows+") INSERT INTO registry_entries(id,kind,name,note,origin,created_at,updated_at) SELECT id,t,n,'','manual',?,? FROM i WHERE NOT EXISTS(SELECT 1 FROM registry_entries e WHERE e.kind=i.t AND e.name=i.n COLLATE NOCASE) AND NOT EXISTS(SELECT 1 FROM registry_discoveries d WHERE d.item_key=i.k) RETURNING id").bind(payload,stamp,stamp),
  db.prepare("WITH i AS ("+rows+") INSERT INTO registry_discoveries(entry_id,item_key,source,detected_at,imported_at) SELECT i.id,i.k,i.s,?,? FROM i JOIN registry_entries e ON e.id=i.id").bind(payload,new Date(detected).toISOString(),stamp),
  db.prepare("WITH i AS ("+rows+") INSERT INTO registry_events(id,entry_id,action,scope,detail,created_at) SELECT i.ev,i.id,'imported_static','owner',i.d,? FROM i JOIN registry_discoveries d ON d.entry_id=i.id").bind(payload,stamp)
 ]);
 const added=inserted.results.length;return {selected:seen.size,added,skipped:seen.size-added};
}
