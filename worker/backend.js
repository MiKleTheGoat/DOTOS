import {registryRoles,registryRead,registryRoute} from './registry.js';
const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
const now=()=>new Date().toISOString();
const kinds=new Set(['task','project','calendar','automation','file','agent','environment','event','source']);
const statuses=new Set(['inbox','planned','queued','working','waiting','review','done','paused','error','archived','unknown','online','offline','available','unavailable','scheduled','complete','in_progress','needs_attention','cancelled','failed','upcoming']);
const text=(v,max=400)=>typeof v==='string'?v.slice(0,max):'';
const idOk=(v)=>typeof v==='string' && /^[a-zA-Z0-9_.:-]{1,140}$/.test(v);
function normalize(r,source,forcedKind){
 if(!r||typeof r!=='object')throw Error('Неверная запись');
 const kind=forcedKind||r.kind;if(!kinds.has(kind))throw Error('Неизвестный тип');
 const title=text(r.title,300).trim();if(!title)throw Error('Укажите название');
 const id=r.id||crypto.randomUUID();if(!idOk(id))throw Error('Неверный ID');
 const status=statuses.has(r.status)?r.status:'unknown';
 const payload={};for(const k of ['description','priority','category','project_id','deadline','start','end','role','environment','source_url','last_action','observed_at','execution','note','parent_id','schedule','last_run','next_run','color','calendar_name','series_id','recurrence_rule'])payload[k]=text(r[k],k==='description'?2000:500);
 if(Array.isArray(r.checklist))payload.checklist=r.checklist.slice(0,30).map(x=>({text:text(x?.text,300),done:!!x?.done})).filter(x=>x.text);
 return {id,kind,title,status,source,updated_at:now(),created_at:now(),...payload};
}
const row=(r)=>{let p={};try{p=JSON.parse(r.payload)}catch{} return {...p,id:r.id,kind:r.kind,title:r.title,status:r.status,source:r.source,updated_at:r.updated_at,created_at:r.created_at};};
async function readAll(env){const q=await env.DB.prepare('SELECT * FROM records ORDER BY updated_at DESC LIMIT 2500').all();return (q.results||[]).map(row);}
const upsert=(db,r)=>db.prepare('INSERT INTO records (id,kind,title,status,source,payload,updated_at,created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,title=excluded.title,status=excluded.status,source=excluded.source,payload=excluded.payload,updated_at=excluded.updated_at WHERE records.source=excluded.source').bind(r.id,r.kind,r.title,r.status,r.source,JSON.stringify(r),r.updated_at,r.created_at);
async function writeManual(env,r,kind){const n=normalize(r,'manual',kind);if(r.id){const e=await env.DB.prepare('SELECT source,kind FROM records WHERE id=?').bind(r.id).first();if(e&&(e.source!=='manual'||e.kind!==kind))throw Error('Запись источника доступна только для чтения');}await upsert(env.DB,n).run();return n;}
async function snapshot(env,args){
 const allowed=new Set(['dot_activity','dot_agents','device_snapshot','google_calendar','dot_automations','dot_files','dot_journal']);
 const source=args.source;if(!allowed.has(source)||!Array.isArray(args.records)||args.records.length>1200)throw Error('Неверный источник или размер снимка');
 const expected={dot_activity:['task'],dot_agents:['agent'],device_snapshot:['environment'],google_calendar:['calendar'],dot_automations:['automation'],dot_files:['file'],dot_journal:['event']}[source];
 const stamp=now();const entries=args.records.map(r=>{if(!expected.includes(r.kind))throw Error('Неверный тип записи для источника');const data=normalize({...r,id:source+':'+r.id,observed_at:r.observed_at||stamp},source);return data;});
 const marker=normalize({id:'source:'+source,kind:'source',title:source,status:args.available===false?'unavailable':'available',description:text(args.note,1500),observed_at:stamp},source);
 // Batch chunks of JSON rows to stay below D1 bound-variable and statement limits, while replacing atomically.
 const statements=[];for(let i=0;i<entries.length;i+=75){const chunk=entries.slice(i,i+75);statements.push(env.DB.prepare("INSERT INTO records (id,kind,title,status,source,payload,updated_at,created_at) SELECT json_extract(value,'$.id'),json_extract(value,'$.kind'),json_extract(value,'$.title'),json_extract(value,'$.status'),json_extract(value,'$.source'),value,json_extract(value,'$.updated_at'),json_extract(value,'$.created_at') FROM json_each(?)").bind(JSON.stringify(chunk)));}
 await env.DB.batch([env.DB.prepare('DELETE FROM records WHERE source=? AND kind<>?').bind(source,'source'),...statements,upsert(env.DB,marker)]);
 return {source,records:entries.length,observed_at:stamp};
}
class TeamStateConflict extends Error {}
const memberRoles=['lead','research','developer','analyst','designer','reviewer'];
const workerIds=memberRoles.flatMap(role=>[role,...'BCDEF'.split('').map(slot=>role+'-'+slot)]);
const teamRoles=new Set(['dot',...workerIds]);
const baseRole=id=>String(id).replace(/-[B-F]$/, '');
const activeMemberSql="(?='dot' OR EXISTS (SELECT 1 FROM team_members WHERE id=? AND active=1))";
async function rosterRows(env){return (await env.DB.prepare("SELECT id,role,slot,active,activated_at,retired_at FROM team_members ORDER BY CASE role WHEN 'lead' THEN 0 WHEN 'research' THEN 1 WHEN 'developer' THEN 2 WHEN 'analyst' THEN 3 WHEN 'designer' THEN 4 ELSE 5 END,slot").all()).results||[]}
function validRole(x){if(!teamRoles.has(x))throw Error('Неизвестная роль');return x}
const bounded=(x,n)=>text(x,n).trim();
function required(x,max,trim=true){
 if(typeof x!=='string'||!x.trim())throw Error('Не заполнено обязательное поле');
 if(x.length>max)throw Error('Превышена допустимая длина поля: '+max);
 return trim?x.trim():x;
}
const columns='(id,task_id,actor,action,description,created_at)';
const teamEvent=(db,task,actor,action,description,at)=>db.prepare('INSERT INTO team_events '+columns+' VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),task,actor,action,description,at);
const order=' ORDER BY created_at DESC, rowid DESC LIMIT 200';
// The activity tiles cannot infer idle from either 200-row history window.
// Summarize only persisted, open claims and actions by their own claimant on that
// task since claim. Never fetch note/report bodies, device data or lifecycle data.
const activeClaimsSql=`
 WITH active AS (
  SELECT id,title,claimant,status,updated_at FROM team_queue WHERE status='claimed' AND archived_at IS NULL AND claimant IS NOT NULL
 ), ranked AS (
  SELECT e.task_id,e.action,e.created_at,
         row_number() OVER (PARTITION BY e.task_id ORDER BY e.created_at DESC,e.rowid DESC) AS position
  FROM team_events e JOIN active q ON q.id=e.task_id AND q.claimant=e.actor AND e.created_at>=q.updated_at
  WHERE e.action IN ('claimed','workspace','reported','received')
 )
 SELECT q.id,q.title,q.claimant,q.status,q.updated_at,
        coalesce(r.action,'claimed') AS last_action,
        coalesce(r.created_at,q.updated_at) AS last_action_at
 FROM active q LEFT JOIN ranked r ON r.task_id=q.id AND r.position=1
 ORDER BY last_action_at DESC,q.id`;
async function teamRead(env,role,archive=false){
 const db=env.DB,where=archive?'archived_at IS NOT NULL':'archived_at IS NULL';
 const related='task_id IN (SELECT id FROM team_queue WHERE '+where+')';
 // One coherent snapshot; role scope is a caller-selected view, not an identity boundary.
 const [queue,reports,workspace,events,activeClaims,members]=await db.batch([
  db.prepare('SELECT * FROM team_queue WHERE '+where+order),
  role?db.prepare('SELECT * FROM team_reports WHERE '+related+' AND (recipient_role=? OR sender_role=?)'+order).bind(role,role):db.prepare('SELECT * FROM team_reports WHERE '+related+order),
  role?db.prepare('SELECT role_id,name,content,updated_at FROM team_workspace WHERE role_id=? ORDER BY updated_at DESC,rowid DESC LIMIT 100').bind(role):db.prepare('SELECT role_id,name,updated_at FROM team_workspace ORDER BY updated_at DESC,rowid DESC LIMIT 100'),
  db.prepare('SELECT *, (SELECT title FROM team_queue q WHERE q.id=team_events.task_id) AS task_title FROM team_events'+order),db.prepare(activeClaimsSql),db.prepare("SELECT id,role,slot,active,activated_at,retired_at FROM team_members ORDER BY CASE role WHEN 'lead' THEN 0 WHEN 'research' THEN 1 WHEN 'developer' THEN 2 WHEN 'analyst' THEN 3 WHEN 'designer' THEN 4 ELSE 5 END,slot")
 ]);
 return {members:members.results,active_claims:activeClaims.results,server_time:now(),queue:queue.results,reports:reports.results,workspace:workspace.results,events:events.results,note:'События протокола MCP, не независимая системная телеметрия. Роль заявлена вызывающим агентом.'};
}
// Board stages come from the full task state and all its report receipts. A
// receipt is a read acknowledgement, never an independent review or approval.
function boardStatement(db,where,...args){
 const sql=`WITH scope AS (SELECT * FROM team_queue WHERE ${where}),
 ranked AS (
  SELECT r.task_id,r.id AS rid,r.sender_role,r.recipient_role,r.created_at,r.read_at,substr(r.body,1,180) AS preview,
         count(*) OVER(PARTITION BY r.task_id) AS report_count,
         sum(r.read_at IS NULL) OVER(PARTITION BY r.task_id) AS unread_count,
         max(r.read_at) OVER(PARTITION BY r.task_id) AS last_ack,
         max(CASE WHEN r.read_at IS NULL THEN r.created_at END) OVER(PARTITION BY r.task_id) AS pending_sent_at,
         row_number() OVER(PARTITION BY r.task_id ORDER BY r.created_at DESC,r.rowid DESC) AS position
  FROM team_reports r JOIN scope s ON s.id=r.task_id
 )
 SELECT s.*,p.title AS parent_title,coalesce(r.report_count,0) AS report_count,coalesce(r.unread_count,0) AS unread_count,
        r.rid,r.sender_role,r.recipient_role,r.created_at AS sent_at,r.read_at,r.preview,r.last_ack,r.pending_sent_at
 FROM scope s LEFT JOIN team_queue p ON p.id=s.parent_task_id LEFT JOIN ranked r ON r.task_id=s.id AND r.position=1
 ORDER BY s.created_at DESC,s.id`;
 const st=db.prepare(sql);return args.length?st.bind(...args):st;
}
function boardCard({rid,sender_role,recipient_role,sent_at,read_at,preview,last_ack,pending_sent_at,...q}){
 const stage=q.status==='queued'?'queued':q.status!=='claimed'?'closed':q.unread_count?'reported':q.report_count?'received':'working';
 const stage_at=stage==='received'?last_ack:stage==='reported'?pending_sent_at:stage==='queued'?q.created_at:q.updated_at;
 return {...q,stage,stage_at,latest_report:rid?{id:rid,sender_role,recipient_role,created_at:sent_at,read_at,preview}:null};
}
async function boardSnapshot(db,archived){
 const result=await boardStatement(db,archived?'archived_at IS NOT NULL':'archived_at IS NULL').all();
 return {cards:result.results.map(boardCard),server_time:now()};
}
async function taskSnapshot(db,id){
 // Only explicit data associated with this exact ID (and the children's own
 // reports for the parent summary). No lookup of a mutable global note by name.
 const [card,parent,children,reports,childReports,events,artifacts]=await db.batch([
  boardStatement(db,'id=?',id),
  db.prepare('SELECT id,title,status,archived_at FROM team_queue WHERE id=(SELECT parent_task_id FROM team_queue WHERE id=?)').bind(id),
  db.prepare('SELECT id,title,status,claimant,archived_at FROM team_queue WHERE parent_task_id=? ORDER BY created_at,rowid').bind(id),
  db.prepare('SELECT * FROM team_reports WHERE task_id=? ORDER BY created_at,rowid').bind(id),
  db.prepare('SELECT r.*,q.title AS task_title FROM team_reports r JOIN team_queue q ON q.id=r.task_id WHERE q.parent_task_id=? ORDER BY r.created_at,r.rowid').bind(id),
  db.prepare('SELECT * FROM team_events WHERE task_id=? ORDER BY created_at,rowid').bind(id),
  db.prepare("SELECT e.id AS event_id,e.actor AS role_id,e.created_at,e.description,v.name,v.content FROM team_events e LEFT JOIN team_task_artifact_versions v ON v.event_id=e.id WHERE e.task_id=? AND e.action='workspace' ORDER BY e.created_at,e.rowid").bind(id)
 ]);
 if(!card.results.length)return null;
 const task=boardCard(card.results[0]),roles=new Set();
 const add=x=>{if(x)roles.add(x);};
 add(task.claimant);events.results.forEach(e=>add(e.actor));children.results.forEach(c=>add(c.claimant));
 for(const r of [...reports.results,...childReports.results]){add(r.sender_role);add(r.recipient_role);}
 return {task,parent:parent.results[0]||null,children:children.results,participants:[...roles],reports:reports.results,child_reports:childReports.results,events:events.results,
  artifacts:artifacts.results.map(({description,...v})=>({...v,name:v.name??(/^Сохранена рабочая заметка ([a-zA-Z0-9_.-]{1,100})$/.exec(description)?.[1]??null),versioned:v.content!==null}))};
}
const uuidId=x=>typeof x==='string'&&/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(x);
async function enqueue(env,a){
 const title=required(a.title,250),description=bounded(a.description,3000),hint=a.role_hint?validRole(a.role_hint):'',id=crypto.randomUUID(),at=now();
 const parent=a.parent_task_id===undefined?null:a.parent_task_id,actor=a.role_id===undefined?'dot':a.role_id;
 if(a.parent_task_id!==undefined&&!uuidId(parent))throw Error('Некорректный ID родительской задачи');
 if(!teamRoles.has(actor)||!['dot','lead'].includes(baseRole(actor)))throw Error('Некорректная роль автора поручения');
 const [saved]=await env.DB.batch([
  env.DB.prepare("INSERT INTO team_queue(id,title,description,role_hint,status,created_at,updated_at,parent_task_id) SELECT ?,?,?,?,'queued',?,?,? WHERE (? IS NULL OR EXISTS (SELECT 1 FROM team_queue WHERE id=? AND parent_task_id IS NULL AND archived_at IS NULL AND status IN ('queued','claimed'))) AND "+activeMemberSql+" AND (?='' OR "+activeMemberSql+") RETURNING id,title,status,parent_task_id").bind(id,title,description,hint,at,at,parent,parent,parent,actor,actor,hint,hint,hint),
  env.DB.prepare("INSERT INTO team_events "+columns+" SELECT ?,id,?,'queued',?,? FROM team_queue WHERE id=?").bind(crypto.randomUUID(),actor,'Задача поставлена в общую очередь. Не является запуском агента.',at,id)
 ]);
 if(!saved.results.length)throw new TeamStateConflict('Родитель должен быть существующей открытой задачей верхнего уровня');
 return saved.results[0];
}
// D1 batch is transactional. Check the same source-row predicate for the event
// and its mutation: losing/repeated claims, finishes and receipts emit no event.
async function transition(env,a,claiming){
 const db=env.DB,who=validRole(a.role_id),id=required(a.task_id,140),at=now();
 const status=claiming?'claimed':a.status;
 if(!claiming&&!['done','failed'].includes(status))throw Error('Укажите статус done или failed');
 const description=claiming?'Роль выбрала задание из очереди.':required(a.summary,1000);
 const where=(claiming?"id=? AND status='queued' AND archived_at IS NULL":"id=? AND status='claimed' AND claimant=? AND archived_at IS NULL")+' AND '+activeMemberSql;
 const whereArgs=claiming?[id,who,who]:[id,who,who,who];
 const [,updated]=await db.batch([
  db.prepare('INSERT INTO team_events '+columns+' SELECT ?,id,?,?,?,? FROM team_queue WHERE '+where).bind(crypto.randomUUID(),who,status,description,at,...whereArgs),
  db.prepare('UPDATE team_queue SET status=?, claimant=?, updated_at=? WHERE '+where+' RETURNING *').bind(status,who,at,...whereArgs)
 ]);
 const t=updated.results[0];if(!t)throw new TeamStateConflict(claiming?'Свободное задание не найдено':'Завершить может только роль, взявшая активное задание');
 return t;
}
const claim=(env,a)=>transition(env,a,true),finish=(env,a)=>transition(env,a,false);
async function report(env,a){
 const db=env.DB,sender=validRole(a.role_id),recipient=validRole(a.to_role),task=required(a.task_id,140),body=required(a.report,6000,false),at=now(),id=crypto.randomUUID();
 if(sender===recipient)throw Error('Выберите другую роль');
 const [inserted]=await db.batch([
  db.prepare("INSERT INTO team_reports(id,task_id,sender_role,recipient_role,body,created_at) SELECT ?,id,?,?,?,? FROM team_queue WHERE id=? AND archived_at IS NULL AND (claimant=? OR ?=1) AND "+activeMemberSql+" AND "+activeMemberSql+" RETURNING id,task_id,sender_role,recipient_role,created_at").bind(id,sender,recipient,body,at,task,sender,['dot','lead'].includes(baseRole(sender))?1:0,sender,sender,recipient,recipient),
  db.prepare("INSERT INTO team_events (id,task_id,actor,action,description,created_at,report_id) SELECT ?,task_id,sender_role,'reported',?,created_at,id FROM team_reports WHERE id=?").bind(crypto.randomUUID(),'Отчёт отправлен роли '+recipient,id)
 ]);
 const t=inserted.results[0];if(!t)throw new TeamStateConflict('Отчёт разрешён исполнителю выбранного задания или координатору по существующему заданию');
 return t;
}
async function acknowledge(env,a){
 const db=env.DB,who=validRole(a.role_id),id=required(a.report_id,140),at=now();
 const where='id=? AND recipient_role=? AND read_at IS NULL AND task_id IN (SELECT id FROM team_queue WHERE archived_at IS NULL)';
 const [,updated]=await db.batch([
  db.prepare("INSERT INTO team_events (id,task_id,actor,action,description,created_at,report_id) SELECT ?,task_id,recipient_role,'received','Подтверждено чтение отчёта от '||sender_role,?,id FROM team_reports WHERE "+where).bind(crypto.randomUUID(),at,id,who),
  db.prepare('UPDATE team_reports SET read_at=? WHERE '+where+' RETURNING id,read_at').bind(at,id,who)
 ]);
 const t=updated.results[0];if(!t)throw new TeamStateConflict('Нет непрочитанного отчёта для указанной роли');
 return t;
}
function workspaceName(x){
 const name=required(x,100);if(!/^[a-zA-Z0-9_.-]{1,100}$/.test(name))throw Error('Имя заметки допускает только буквы латиницы, цифры и ._-');
 return name;
}
async function workspaceWrite(env,a){
 const db=env.DB,who=validRole(a.role_id),name=workspaceName(a.name),content=required(a.content,16000,false),at=now();
 const task=a.task_id===undefined?null:required(a.task_id,140),eventId=crypto.randomUUID();
 const where=" WHERE (? IS NULL OR EXISTS (SELECT 1 FROM team_queue WHERE id=? AND claimant=? AND status='claimed' AND archived_at IS NULL)) AND "+activeMemberSql;
 const [saved]=await db.batch([
  db.prepare('INSERT INTO team_workspace(role_id,name,content,updated_at) SELECT ?,?,?,?'+where+' ON CONFLICT(role_id,name) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at RETURNING role_id,name,updated_at').bind(who,name,content,at,task,task,who,who,who),
  db.prepare('INSERT INTO team_events '+columns+' SELECT ?,?,?,?,?,?'+where).bind(eventId,task,who,'workspace','Сохранена рабочая заметка '+name,at,task,task,who,who,who),
  db.prepare('INSERT INTO team_task_artifact_versions(event_id,name,content) SELECT id,?,? FROM team_events WHERE id=? AND task_id IS NOT NULL').bind(name,content,eventId)
 ]);
 if(!saved.results.length)throw new TeamStateConflict('Рабочую заметку можно связать только со своим активным заданием');
 return saved.results[0];
}
async function memberChange(request,env,url){
 if(request.method!=='POST')return json({error:'Требуется POST'},405);
 if(request.headers.get('origin')!==url.origin||request.headers.get('x-dot-owner-action')!=='team-roster')return json({error:'Требуется явное действие владельца'},403);
 if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(request.headers.get('content-type')||''))return json({error:'Требуется JSON'},415);
 let a;try{a=await boundedOperationPayload(request)}catch(e){return json({error:'Недопустимый запрос'},e instanceof RangeError?413:400)}
 if(!objectRecord(a)||Object.keys(a).length!==2||!['add','retire'].includes(a.action))return json({error:'Недопустимое действие'},400);
 const db=env.DB,at=now();
 if(a.action==='add'){
  if(!memberRoles.includes(a.role))return json({error:'Выберите роль'},400);
  const where="id=(SELECT id FROM team_members WHERE role=? AND active=0 ORDER BY slot LIMIT 1) AND active=0";
  const [,changed]=await db.batch([
   db.prepare("INSERT INTO team_events "+columns+" SELECT ?,NULL,'dot','member_added','Добавлен слот '||id,? FROM team_members WHERE "+where).bind(crypto.randomUUID(),at,a.role),
   db.prepare("UPDATE team_members SET active=1,activated_at=?,retired_at=NULL WHERE "+where+" RETURNING *").bind(at,a.role)
  ]);
  if(!changed.results.length)return json({error:'Все шесть слотов этой роли заняты'},409);
  return json({member:changed.results[0],members:await rosterRows(env)});
 }
 if(!workerIds.includes(a.id))return json({error:'Неизвестный слот'},400);
 const guard="id=? AND active=1 AND NOT EXISTS (SELECT 1 FROM team_queue WHERE claimant=team_members.id AND status='claimed' AND archived_at IS NULL) AND NOT EXISTS (SELECT 1 FROM team_reports JOIN team_queue ON team_queue.id=team_reports.task_id WHERE recipient_role=team_members.id AND read_at IS NULL AND archived_at IS NULL)";
 const [,changed]=await db.batch([
  db.prepare("INSERT INTO team_events "+columns+" SELECT ?,NULL,'dot','member_retired','Слот убран с площадки: '||id,? FROM team_members WHERE "+guard).bind(crypto.randomUUID(),at,a.id),
  db.prepare("UPDATE team_members SET active=0,retired_at=? WHERE "+guard+" RETURNING *").bind(at,a.id)
 ]);
 if(!changed.results.length)return json({error:'Слот уже отключён либо у него есть активное задание или непрочитанный отчёт. Сначала завершите работу.'},409);
 return json({member:changed.results[0],members:await rosterRows(env)});
}
const roleSchema={type:'string',enum:[...teamRoles]},idSchema={type:'string'};
const teamTool=(name,description,required,properties)=>({name,description,inputSchema:{type:'object',required,properties,additionalProperties:false}});
const teamTools=[
 teamTool('team_read','Прочитать очередь, журнал заявленных действий, отчёты и рабочие заметки. Фильтр role_id открывает адресованные роли отчёты и её логическую рабочую область. Не запускает агента.',['role_id'],{role_id:roleSchema}),
 teamTool('team_enqueue','Поставить явно порученное владельцем задание в общую очередь. Не запускает вычислительный процесс.',['title'],{title:{type:'string'},description:{type:'string'},role_hint:roleSchema,parent_task_id:{type:'string',format:'uuid'},role_id:{type:'string',enum:['dot',...workerIds.filter(id=>baseRole(id)==='lead')]}}),
 teamTool('team_claim','Реальная операция протокола: выбранная роль атомарно забирает свободное задание. Не подтверждает идентичность или фактический запуск модели.',['role_id','task_id'],{role_id:roleSchema,task_id:idSchema}),
 teamTool('team_report','Передать результат/отчёт другой роли по взятому заданию. Появляется в журнале.',['role_id','to_role','task_id','report'],{role_id:roleSchema,to_role:roleSchema,task_id:idSchema,report:{type:'string'}}),
 teamTool('team_acknowledge','Подтвердить получение и чтение адресованного роли отчёта.',['role_id','report_id'],{role_id:roleSchema,report_id:idSchema}),
 teamTool('team_finish','Завершить задачу после фактического результата. Не отмечай завершенным без результата.',['role_id','task_id','status','summary'],{role_id:roleSchema,task_id:idSchema,status:{type:'string',enum:['done','failed']},summary:{type:'string'}}),
 teamTool('team_workspace_write','Сохранить текстовую рабочую заметку роли. Это логическое хранилище, а не отдельная VM или защищенный файловый sandbox.',['role_id','name','content'],{role_id:roleSchema,name:{type:'string'},content:{type:'string'},task_id:idSchema})
];
const teamFunctions={team_read:(e,a)=>teamRead(e,validRole(a.role_id)),team_enqueue:enqueue,team_claim:claim,team_report:report,team_acknowledge:acknowledge,team_finish:finish,team_workspace_write:workspaceWrite};
// Only for the existing shared team tables behind owner-private Sites dispatch.
// Dispatch authenticates access before the Worker, not individual role assertions.
// An absent Origin supports service callers; it does not confer any identity.
const operationNames=new Set(['team_read','team_enqueue','team_claim','team_workspace_write','team_report','team_acknowledge','team_finish']);
const operationSchemas=new Map(teamTools.filter(t=>operationNames.has(t.name)).map(t=>[t.name,t.inputSchema]));
const operationBodyLimit=65536;
const objectRecord=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
function validOperationPayload(payload){
 if(!objectRecord(payload)||Object.keys(payload).length!==2||!Object.hasOwn(payload,'name')||!Object.hasOwn(payload,'arguments'))return false;
 const schema=operationSchemas.get(payload.name),args=payload.arguments;
 if(!schema||!objectRecord(args)||!schema.required.every(k=>Object.hasOwn(args,k)))return false;
 for(const [k,v] of Object.entries(args)){
  if(!Object.hasOwn(schema.properties,k)||typeof v!=='string'||(k!=='description'&&!v.trim()))return false;
  const allowed=schema.properties[k].enum;
  if(allowed&&!allowed.includes(v))return false;
  if((k==='task_id'||k==='report_id')&&!idOk(v))return false;
  if(k==='parent_task_id'&&!uuidId(v))return false;
  if(k==='name'&&!/^[a-zA-Z0-9_.-]{1,100}$/.test(v))return false;
  if((k==='title'&&v.length>250)||(k==='description'&&v.length>3000)||(k==='content'&&v.length>16000)||(k==='report'&&v.length>6000)||(k==='summary'&&v.length>1000))return false;
 }
 return payload.name!=='team_report'||args.role_id!==args.to_role;
}
async function boundedOperationPayload(request){
 if(Number(request.headers.get('content-length'))>operationBodyLimit)throw new RangeError();
 const reader=request.body?.getReader();if(!reader)throw new Error();
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let bytes=0,body='';
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   bytes+=value.byteLength;
   if(bytes>operationBodyLimit){await reader.cancel();throw new RangeError();}
   body+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(body+decoder.decode());
 }finally{reader.releaseLock();}
}
async function teamOperation(request,env,url){
 if(request.method!=='POST'){
  const r=json({error:'Требуется POST'},405);r.headers.set('Allow','POST');return r;
 }
 const origin=request.headers.get('origin');
 if(origin!==null&&origin!==url.origin)return json({error:'Недопустимый источник'},403);
 if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(request.headers.get('content-type')||''))return json({error:'Требуется application/json в UTF-8'},415);
 let body;try{body=await boundedOperationPayload(request);}catch(e){return e instanceof RangeError?json({error:'Слишком большой запрос'},413):json({error:'Требуется корректный JSON в UTF-8'},400);}
 if(!validOperationPayload(body))return json({error:'Недопустимая операция или аргументы'},400);
 try{return json({result:await teamFunctions[body.name](env,body.arguments)});}
 catch(e){return e instanceof TeamStateConflict?json({error:e.message},409):json({error:'Не удалось выполнить операцию'},500);}
}
// Explicit maintenance action of the private Site owner, never an agent/MCP tool.
// Names are not selectors: every test UUID must be enumerated. The prefix is
// an additional safety fence, never a way to include more tasks.
async function ownerArchive(request,env,url){
 if(request.method!=='POST')return json({error:'Требуется POST'},405);
 const origin=request.headers.get('origin');
 if(origin!==null&&origin!==url.origin)return json({error:'Недопустимый источник'},403);
 if(request.headers.get('x-dot-owner-action')!=='archive-selected')return json({error:'Требуется явная операция владельца'},403);
 if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(request.headers.get('content-type')||''))return json({error:'Требуется application/json'},415);
 let body;try{body=await boundedOperationPayload(request)}catch(e){return json({error:'Недопустимый запрос'},e instanceof RangeError?413:400)}
 if(!objectRecord(body)||Object.keys(body).length!==2||!Object.hasOwn(body,'ids')||!Object.hasOwn(body,'run')||
   !Array.isArray(body.ids)||!body.ids.length||body.ids.length>20||new Set(body.ids).size!==body.ids.length||
   !body.ids.every(id=>typeof id==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))||
   typeof body.run!=='string'||!/^\[(?:LIVE|TEST)-[A-Z0-9][A-Z0-9_-]{0,40}\]$/.test(body.run))
   return json({error:'Нужны точные уникальные UUID (1–20) и метка тестового запуска'},400);
 const ids=body.ids,n=ids.length,ph=ids.map(()=>'?').join(','),tag=body.run+' ',at=now(),db=env.DB;
 const pop='id IN ('+ph+') AND substr(title,1,length(?))=?',popArgs=[...ids,tag,tag];
 const guard=' WHERE '+pop+' AND archived_at IS NULL AND (SELECT count(*) FROM team_queue WHERE '+pop+')=?';
 const args=[...popArgs,...popArgs,n],cols='(id,task_id,actor,action,description,created_at)';
 const event=(action,label,condition='')=>db.prepare('INSERT INTO team_events '+cols+" SELECT lower(hex(randomblob(16))),id,'dot',?,?,? FROM team_queue"+guard+condition).bind(action,label,at,...args);
 const [matched,cancelEvents,archiveEvents,changed]=await db.batch([
   db.prepare('SELECT id FROM team_queue WHERE '+pop).bind(...popArgs),
   event('cancelled','По поручению владельца тестовая задача снята с исполнения.'," AND status IN ('queued','claimed')"),
   event('archived','По поручению владельца задача перенесена в архив. История и материалы сохранены.'),
   db.prepare("UPDATE team_queue SET archived_at=?,updated_at=CASE WHEN status IN ('queued','claimed') THEN ? ELSE updated_at END,status=CASE WHEN status IN ('queued','claimed') THEN 'cancelled' ELSE status END"+guard+' RETURNING id,status,archived_at').bind(at,at,...args)
 ]);
 if(matched.results.length!==n)return json({error:'Один из UUID не соответствует указанному тестовому запуску. Изменений нет.'},409);
 return json({matched:n,archived:changed.results.length,unchanged:n-changed.results.length,items:changed.results});
}
const mcpTools=[...teamTools,
{name:'dot_os_registry_for_role',description:'Получить метаданные возможностей и договорённости этой роли: allow, deny, unassigned. Не устанавливает интеграции и не меняет системные разрешения.',inputSchema:{type:'object',required:['role_id'],properties:{role_id:{type:'string',enum:[...teamRoles]}},additionalProperties:false}},
{name:'dot_os_read',description:'Получить сохранённые задачи, источники и записи приватного DOT OS; это срез, а не live-состояние.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
{name:'dot_os_replace_snapshot',description:'Обновить один источник только проверенными сведениями. Не выдумывать статусы. Источник доступности и timestamp сохраняются.',inputSchema:{type:'object',required:['source','records'],properties:{source:{type:'string',enum:['dot_activity','dot_agents','device_snapshot','google_calendar','dot_automations','dot_files','dot_journal']},records:{type:'array',maxItems:1200,items:{type:'object',required:['id','kind','title','status'],additionalProperties:true}},available:{type:'boolean'},note:{type:'string'}},additionalProperties:false}},
{name:'dot_os_save_task',description:'Создать или обновить ручную задачу DOT OS по явному поручению владельца; не запускает агента.',inputSchema:{type:'object',required:['title'],properties:{id:{type:'string'},title:{type:'string'},status:{type:'string'},description:{type:'string'},priority:{type:'string'},deadline:{type:'string'},category:{type:'string'},project_id:{type:'string'},checklist:{type:'array',items:{type:'object',properties:{text:{type:'string'},done:{type:'boolean'}}}}},additionalProperties:false}}
];
function rpc(id,result){return json({jsonrpc:'2.0',id,result})}
async function mcp(request,env){
 let b;try{b=await request.json();}catch{return json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}},400)}
 if(b.method==='server/discover') return rpc(b.id,{supportedVersions:['2026-07-28'],capabilities:{tools:{}}});
 if(b.method==='initialize')return rpc(b.id,{protocolVersion:b.params?.protocolVersion||'2026-07-28',capabilities:{tools:{}},serverInfo:{name:'DOT OS',version:'1.0.0'}});
 if(b.method==='notifications/initialized')return new Response(null,{status:202});
 if(b.method==='tools/list')return rpc(b.id,{tools:mcpTools});
 if(b.method==='tools/call'){
  try{const a=b.params?.arguments||{};let result;if(b.params?.name==='dot_os_registry_for_role'){const role=baseRole(validRole(a.role_id));if(!registryRoles.includes(role))throw Error('Неизвестная роль');result=await registryRead(env,role);}else if(b.params?.name==='dot_os_read')result=await readAll(env);else if(b.params?.name==='dot_os_replace_snapshot')result=await snapshot(env,a);else if(b.params?.name==='dot_os_save_task')result=await writeManual(env,a,'task');else if(Object.hasOwn(teamFunctions,b.params?.name))result=await teamFunctions[b.params.name](env,a);else throw Error('Unknown tool');return rpc(b.id,{content:[{type:'text',text:JSON.stringify(result)}],structuredContent:{result}});}
  catch(e){return rpc(b.id,{isError:true,content:[{type:'text',text:e.message}]});}
 }
 return json({jsonrpc:'2.0',id:b.id,error:{code:-32601,message:'Method not found'}});
}
export default {async fetch(request,env){
 const url=new URL(request.url);try{
 if(url.pathname.startsWith('/assets/') && request.method==='GET'){
 const a=ASSETS[url.pathname.slice(8)];if(!a)return new Response('Not found',{status:404});
 const bytes=Uint8Array.from(atob(a.b64),c=>c.charCodeAt(0));return new Response(bytes,{headers:{'Content-Type':a.mime,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'}});
 }
 if(url.pathname==='/mcp'&&request.method==='POST'){
  const origin=request.headers.get('origin');if(origin!==null&&origin!==url.origin)return json({error:'Недопустимый источник'},403);
  return mcp(request,env);
 }
 if(url.pathname==='/api/registry'||url.pathname.startsWith('/api/registry/'))return registryRoute(request,env,url);
 if(url.pathname==='/api/bootstrap'&&request.method==='GET')return json({records:await readAll(env),server_time:now(),mode:env.DOTOS_LOCAL?'local':'hosted'});
 if(url.pathname==='/api/team/roster'&&request.method==='GET')return json({members:await rosterRows(env),server_time:now()});
 if(url.pathname==='/api/team/roster/change')return memberChange(request,env,url);
 if(url.pathname==='/api/team/board'&&request.method==='GET')return json(await boardSnapshot(env.DB,url.searchParams.get('archived')==='1'));
 if(url.pathname==='/api/team/task'&&request.method==='GET'){
  const id=url.searchParams.get('id');if(!uuidId(id))return json({error:'Некорректный ID задачи'},400);
  const detail=await taskSnapshot(env.DB,id);return detail?json(detail):json({error:'Задача не найдена'},404);
 }
 if(url.pathname==='/api/team/admin/archive')return ownerArchive(request,env,url);
 if(url.pathname==='/api/team/operation')return teamOperation(request,env,url);
 if(url.pathname==='/api/team'&&request.method==='GET')return json(await teamRead(env,null,url.searchParams.get('archived')==='1'));
 if(url.pathname==='/api/team/workspace'&&request.method==='GET'){
  let role,name;try{role=validRole(url.searchParams.get('role_id'));name=workspaceName(url.searchParams.get('name'));}catch(e){return json({error:e.message},400);}
  const note=await env.DB.prepare('SELECT role_id,name,content,updated_at FROM team_workspace WHERE role_id=? AND name=?').bind(role,name).first();
  return note?json(note):json({error:'Заметка не найдена'},404);
 }
 if(url.pathname==='/api/team/enqueue'&&request.method==='POST'){if(request.headers.get('origin')!==url.origin)return json({error:'Недопустимый источник'},403);return json(await enqueue(env,await request.json()));}
 // Hosted Sites checks private owner or service authentication before forwarding.
 if(url.pathname==='/api/snapshot'&&request.method==='POST'){
  if(request.headers.get('origin')&&request.headers.get('origin')!==url.origin)return json({error:'Недопустимый источник'},403);
  return json(await snapshot(env,await request.json()));
 }
 if(url.pathname==='/api/save'&&request.method==='POST'){
  if(request.headers.get('origin')!==url.origin)return json({error:'Недопустимый источник'},403);
  let b=await request.json();if(!['task','project','calendar','file'].includes(b.kind))return json({error:'Недопустимый тип'},400);
  const rec=await writeManual(env,b,b.kind);
  const ev=normalize({kind:'event',title:(b.id?'Изменена запись: ':'Создана запись: ')+rec.title,status:'done',description:'В DOT OS, без запуска внешнего процесса.',observed_at:now()},'manual');
  await upsert(env.DB,ev).run();return json(rec);
 }
 if(['/','/kanban','/kanban/','/integrations','/integrations/'].includes(url.pathname)&&request.method==='GET')return new Response(HTML,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 return new Response('Not found',{status:404});
 }catch(e){return json({error:'Не удалось выполнить операцию',detail:e.message},500);}
}};
