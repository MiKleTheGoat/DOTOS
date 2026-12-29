// A stateless, explicitly scoped local MCP surface. Configuration is
// local-only; it never requests an OAuth grant, installs tools, or connects to a cloud.
import {closeSync,constants,existsSync,fstatSync,lstatSync,openSync,readFileSync,realpathSync} from 'node:fs';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {timingSafeEqual} from 'node:crypto';

const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const templates=['lead','research','developer','analyst','designer','reviewer'];
export const roles=new Set(templates.flatMap(x=>[x,...'BCDEF'.split('').map(slot=>x+'-'+slot)]));
const baseRole=role=>role.replace(/-[B-F]$/, '');
const readNames=['team_read','dot_os_registry_for_role'];
const writeNames=['team_claim','team_workspace_write','team_report','team_acknowledge','team_finish'];
const idField={type:'string',minLength:1,maxLength:140};
const textField=(maxLength)=>({type:'string',minLength:1,maxLength});
const operations={
  team_read:['Общая очередь и журнал, отчёты и рабочие заметки этой роли.',{},[]],
  dot_os_registry_for_role:['Метаданные локального реестра для этой роли; ничего не устанавливает.',{},[]],
  team_claim:['Взять одну свободную карточку своей ролью.',{task_id:idField},['task_id']],
  team_workspace_write:['Сохранить явный результат в собственной активной задаче.',{task_id:idField,name:textField(100),content:textField(16000)},['task_id','name','content']],
  team_report:['Отправить отчёт по своей активной задаче другой роли.',{task_id:idField,to_role:{type:'string',enum:[...roles]},report:textField(6000)},['task_id','to_role','report']],
  team_acknowledge:['Подтвердить получение отчёта, адресованного этой роли.',{report_id:idField},['report_id']],
  team_finish:['Завершить собственную активную задачу после фактического результата.',{task_id:idField,status:{type:'string',enum:['done','failed']},summary:textField(1000)},['task_id','status','summary']],
  team_enqueue:['Лид: создать дочернее поручение под своим активным родителем.',{parent_task_id:idField,title:textField(250),description:{type:'string',maxLength:3000},role_hint:{type:'string',enum:[...roles]}},['parent_task_id','title']]
};
const versions=['2025-11-25','2025-06-18','2025-03-26','2026-07-28'];
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const rpc=(id,result)=>({jsonrpc:'2.0',id,result});
const error=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});

export function externalKeyPath(input) {
  if(typeof input!=='string'||!isAbsolute(input)) throw Error('MCP key file must have an absolute path outside the app.');
  const target=resolve(input);
  let existing=dirname(target);
  while(!existsSync(existing)){const next=dirname(existing);if(next===existing)throw Error('Key directory is not accessible.');existing=next;}
  const canonical=join(realpathSync(existing),relative(existing,target));
  const within=relative(root,canonical);
  if(!isAbsolute(within)&&within!=='..'&&!within.startsWith('..'+sep))throw Error('Store the MCP key outside the checkout or package.');
  return target;
}
export function localMcp(config) {
  if(config.DOTOS_MCP_MODE===undefined||config.DOTOS_MCP_MODE===''||config.DOTOS_MCP_MODE==='off')return null;
  if(!['read-only','team'].includes(config.DOTOS_MCP_MODE)||!roles.has(config.DOTOS_MCP_ROLE))throw Error('Select one supported MCP mode and role.');
  const team=config.DOTOS_MCP_MODE==='team';
  const role=config.DOTOS_MCP_ROLE;
  const file=externalKeyPath(config.DOTOS_MCP_TOKEN_FILE);
  if(!lstatSync(file).isFile())throw Error('MCP key must be an ordinary, non-symlink file.');
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));let secret;
  try {
    const s=fstatSync(fd);
    if(!s.isFile()||s.size<64||s.size>(team?512:66)||(process.platform!=='win32'&&(s.mode&0o077)!==0))throw Error('Invalid MCP key size or permissions (0600 on Unix).');
    const value=readFileSync(fd,'utf8');
    let token;
    if(team){
      let binding;try{binding=JSON.parse(value);}catch{throw Error('Team mode requires its own role-bound key file, not a read-only key.');}
      if(!record(binding)||binding.version!==1||binding.mode!=='team'||binding.role!==role||typeof binding.token!=='string'||!/^[a-f0-9]{64}$/.test(binding.token))throw Error('Wrong team key scope, format or role; use the original role and local team key.');
      token=binding.token;
    }else{
      if(!/^[a-f0-9]{64}(?:\r?\n)?$/.test(value))throw Error('Invalid read-only key file.');
      token=value.slice(0,64);
    }
    secret=Buffer.from(token,'ascii');
  } finally {closeSync(fd);}
  const names=team?[...readNames,...writeNames,...(baseRole(role)==='lead'?['team_enqueue']:[])]:readNames;
  const tools=names.map(name=>{
    const [description,properties,required]=operations[name];
    return {name,description,inputSchema:{type:'object',properties:{...properties,role_id:{type:'string',enum:[role]}},required:['role_id',...required],additionalProperties:false},annotations:{readOnlyHint:readNames.includes(name)}};
  });
  return {
    authorized(header){
      const match=typeof header==='string'&&/^Bearer ([a-f0-9]{64})$/i.exec(header);
      return Boolean(match)&&timingSafeEqual(secret,Buffer.from(match[1],'ascii'));
    },
    async execute(message,worker,env,store) {
      const id=message.id,params=message.params;
      const validId=typeof id==='string'||Number.isSafeInteger(id);
      if(message.jsonrpc!=='2.0'||typeof message.method!=='string')return [400,error(null,-32600,'Invalid request')];
      if(message.method==='notifications/initialized'&&id===undefined)return [202,null];
      if(!validId)return [400,error(null,-32600,'Request id required')];
      if(message.method==='initialize'){
        const v=params?.protocolVersion;
        return [200,rpc(id,{protocolVersion:versions.includes(v)?v:versions[0],capabilities:{tools:{}},serverInfo:{name:team?'DOT OS local (team)':'DOT OS local (read-only)',version:'1.0'}})];
      }
      if(message.method==='server/discover')return [200,rpc(id,{supportedVersions:versions,capabilities:{tools:{}}})];
      if(message.method==='ping')return [200,rpc(id,{})];
      if(message.method==='tools/list')return [200,rpc(id,{tools})];
      if(message.method!=='tools/call')return [200,error(id,-32601,'Unknown method')];
      if(!record(params)||!names.includes(params.name))return [200,error(id,-32602,'Tool not exposed')];
      const args=params.arguments;
      const schema=tools.find(t=>t.name===params.name).inputSchema;
      if(!record(args)||args.role_id!==role||schema.required.some(k=>!Object.hasOwn(args,k))||
         Object.entries(args).some(([k,v])=>!Object.hasOwn(schema.properties,k)||typeof v!=='string'||
          (schema.properties[k].enum&&!schema.properties[k].enum.includes(v))||
          (schema.properties[k].minLength&&!v.trim())||v.length>(schema.properties[k].maxLength??200)))
        return [200,error(id,-32602,'Invalid fields or role for this local endpoint')];
      // Forward only the validated fields to a FIXED in-process handler (never
      // a remote URL, client headers, JSON-RPC method, or arbitrary tool).
      let response;
      if(params.name==='dot_os_registry_for_role'){
        response=await worker.fetch(new Request('http://localhost/api/registry/role?role_id='+baseRole(role)),env);
      }else{
        let localEnv=env;
        if(params.name==='team_report'||params.name==='team_enqueue'){
          const parent=params.name==='team_enqueue';
          // In team mode even a lead may report only for its own active task,
          // and may enqueue only children of its own active root task.
          const sql="SELECT 1 FROM team_queue WHERE id=? AND claimant=? AND status='claimed' AND archived_at IS NULL"+(parent?' AND parent_task_id IS NULL':'');
          localEnv={...env,DB:store.guardedWrites(sql,[parent?args.parent_task_id:args.task_id,role])};
        }
        response=await worker.fetch(new Request('http://localhost/api/team/operation',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:params.name,arguments:args})}),localEnv);
      }
      if(!response.ok){
        const status=response.status;
        const msg=status===409?'Конфликт: проверьте состояние карточки, исполнителя или адресата.':status===400?'Недопустимые поля операции.':'Локальная операция не выполнена.';
        return [200,rpc(id,{isError:true,content:[{type:'text',text:msg}],structuredContent:{status}})];
      }
      const payload=await response.json(),data=params.name==='dot_os_registry_for_role'?payload:payload.result;
      return [200,rpc(id,{content:[{type:'text',text:JSON.stringify(data)}],structuredContent:{result:data}})];
    }
  };
}
