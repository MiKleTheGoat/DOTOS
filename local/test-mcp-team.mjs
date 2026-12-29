// Offline integration test: existing local build, TWO loopback-only processes,
// one temporary SQLite database and ephemeral test keys. Never uses owner data.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {once} from 'node:events';
import net from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'dotos-mcp-team-test-')),data=join(dir,'test-db');
const active=new Set(),base={...process.env,DOTOS_DATA_DIR:data};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function getPort(){const s=net.createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const port=s.address().port;await new Promise(r=>s.close(r));return port;}
function makeKey(role,mode){
 const path=join(dir,role+'-'+mode+'.key'),env={...base,DOTOS_MCP_MODE:mode,DOTOS_MCP_ROLE:role,DOTOS_MCP_TOKEN_FILE:path};
 const made=spawnSync(process.execPath,[join(root,'local/mcp-key.mjs')],{env,encoding:'utf8'});
 assert.equal(made.status,0);
 const value=readFileSync(path,'utf8').trim(),token=mode==='team'?JSON.parse(value).token:value;
 assert.equal(token.length,64);assert(!made.stdout.includes(token));assert(!made.stderr.includes(token));return {path,token,role,mode};
}
function launch(key,port,mode=key.mode,role=key.role){
 const env={...base,DOTOS_PORT:String(port),DOTOS_MCP_MODE:mode,DOTOS_MCP_ROLE:role,DOTOS_MCP_TOKEN_FILE:key.path};
 return spawn(process.execPath,[join(root,'local/server.mjs')],{cwd:dir,env,stdio:'ignore'});
}
async function start(key,mode=key.mode){
 const port=await getPort(),origin='http://127.0.0.1:'+port,proc=launch(key,port,mode);active.add(proc);
 for(let i=0;i<150;i++){
  if(proc.exitCode!==null)throw Error('Server exited during test');
  try{if((await (await fetch(origin+'/api/health')).json()).mode==='local')return {origin,proc,key};}catch{}
  await delay(30);
 }
 throw Error('No health response from temporary local server.');
}
async function stop(proc){if(proc.exitCode===null&&proc.signalCode===null){const end=once(proc,'exit');proc.kill('SIGTERM');await end;}active.delete(proc);}
async function failStartup(key,mode,role){
 const proc=launch(key,await getPort(),mode,role);active.add(proc);
 const timer=setTimeout(()=>proc.kill('SIGTERM'),3000);
 try{const [code]=await once(proc,'exit');assert.equal(code,1);}finally{clearTimeout(timer);active.delete(proc);}
}
async function raw(client,method,params={},token=client.key.token){
 const headers={'content-type':'application/json'};if(token!==null)headers.authorization='Bearer '+token;
 const r=await fetch(client.origin+'/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});return {status:r.status,rpc:await r.json()};
}
async function invoke(client,name,args){
 const {status,rpc}=await raw(client,'tools/call',{name,arguments:args});assert.equal(status,200);return rpc;
}
async function ok(c,n,a){const x=await invoke(c,n,a);assert(!x.error&&!x.result?.isError,n+' expected success');return x.result.structuredContent.result;}
async function conflict(c,n,a){const x=await invoke(c,n,a);assert.equal(x.result?.isError,true);assert.equal(x.result.structuredContent.status,409);}
async function denyTool(c,n,a){assert.equal((await invoke(c,n,a)).error?.code,-32602);}
async function ownerTask(origin,title){const r=await fetch(origin+'/api/team/enqueue',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({title})});assert.equal(r.status,200);return (await r.json()).id;}
try{
 const readKey=makeKey('reviewer','read-only'),leadKey=makeKey('lead','team'),devKey=makeKey('developer','team');
 await failStartup(readKey,'team','reviewer');await failStartup(devKey,'team','lead');await failStartup(leadKey,'read-only','lead');
 const off=await start(readKey,'off');assert.equal((await raw(off,'tools/list')).status,404);await stop(off.proc);
 const ro=await start(readKey);
 assert.deepEqual((await raw(ro,'tools/list')).rpc.result.tools.map(t=>t.name).sort(),['dot_os_registry_for_role','team_read']);
 await ok(ro,'team_read',{role_id:'reviewer'});await denyTool(ro,'team_claim',{role_id:'reviewer',task_id:'test'});await stop(ro.proc);
 const lead=await start(leadKey),dev=await start(devKey);
 assert.equal((await raw(dev,'tools/list',{},leadKey.token)).status,401);assert.equal((await raw(dev,'initialize',{},null)).status,401);
 for(const c of [lead,dev]){
  const list=(await raw(c,'tools/list')).rpc.result.tools.map(t=>t.name);
  assert.deepEqual(list.sort(),['team_read','dot_os_registry_for_role','team_claim','team_workspace_write','team_report','team_acknowledge','team_finish',...(c===lead?['team_enqueue']:[])].sort());
  await ok(c,'dot_os_registry_for_role',{role_id:c.key.role});
  await denyTool(c,'dot_os_replace_snapshot',{});await denyTool(c,'team_finish',{role_id:'dot',task_id:'none',status:'done',summary:'test'});
 }
 const rootId=await ownerTask(lead.origin,'Synthetic team parent'),other=await ownerTask(lead.origin,'Synthetic unrelated task');
 const leadChild={role_id:'lead',title:'Synthetic child',parent_task_id:rootId};
 await denyTool(lead,'team_enqueue',{role_id:'lead',title:'No top level'});await conflict(lead,'team_enqueue',leadChild);
 await ok(dev,'team_claim',{role_id:'developer',task_id:other});await conflict(lead,'team_enqueue',{...leadChild,parent_task_id:other});
 await ok(lead,'team_claim',{role_id:'lead',task_id:rootId});const {id}=await ok(lead,'team_enqueue',leadChild);
 await denyTool(dev,'team_enqueue',{role_id:'developer',title:'not offered',parent_task_id:rootId});
 const a={role_id:'developer',task_id:id};
 const parallel=await Promise.all([invoke(dev,'team_claim',a),invoke(dev,'team_claim',a)]);
 assert.equal(parallel.filter(x=>!x.result.isError).length,1);assert.equal(parallel.filter(x=>x.result.structuredContent.status===409).length,1);
 await conflict(lead,'team_report',{role_id:'lead',task_id:id,to_role:'reviewer',report:'not own'});
 await conflict(dev,'team_workspace_write',{...a,task_id:rootId,name:'test.md',content:'not own'});
 await denyTool(dev,'team_workspace_write',{role_id:'developer',name:'unbound.md',content:'not allowed'});
 await ok(dev,'team_workspace_write',{...a,name:'explicit.md',content:'Synthetic version'});
 const report=await ok(dev,'team_report',{...a,report:'Synthetic result',to_role:'lead'});
 await conflict(dev,'team_acknowledge',{role_id:'developer',report_id:report.id});
 await ok(lead,'team_acknowledge',{role_id:'lead',report_id:report.id});await conflict(lead,'team_acknowledge',{role_id:'lead',report_id:report.id});
 await conflict(lead,'team_finish',{role_id:'lead',task_id:id,status:'done',summary:'not own'});
 await ok(dev,'team_finish',{...a,status:'done',summary:'Synthetic finish'});
 await conflict(dev,'team_report',{...a,report:'task closed',to_role:'lead'});await conflict(dev,'team_finish',{...a,status:'done',summary:'already done'});
 await ok(lead,'team_finish',{role_id:'lead',task_id:rootId,status:'done',summary:'Synthetic parent finish'});await conflict(lead,'team_enqueue',leadChild);
 const detail=await (await fetch(lead.origin+'/api/team/task?id='+id)).json();
 assert.equal(detail.task.status,'done');assert(detail.reports[0].read_at);assert.equal(detail.artifacts.length,1);assert.equal(detail.events.filter(e=>e.action==='claimed').length,1);
 const member=async(body)=>fetch(lead.origin+'/api/team/roster/change',{method:'POST',headers:{origin:lead.origin,'content-type':'application/json','x-dot-owner-action':'team-roster'},body:JSON.stringify(body)});
 const added=await member({action:'add',role:'developer'});assert.equal(added.status,200);assert.equal((await added.json()).member.id,'developer-B');
 const bKey=makeKey('developer-B','team'),b=await start(bKey);const bTask=await ownerTask(lead.origin,'Synthetic indexed worker B');
 await denyTool(dev,'team_claim',{role_id:'developer-B',task_id:bTask});await denyTool(b,'team_claim',{role_id:'developer',task_id:bTask});await ok(b,'dot_os_registry_for_role',{role_id:'developer-B'});
 await ok(b,'team_claim',{role_id:'developer-B',task_id:bTask});assert.equal((await member({action:'retire',id:'developer-B'})).status,409);
 await ok(b,'team_finish',{role_id:'developer-B',task_id:bTask,status:'done',summary:'B finished'});assert.equal((await member({action:'retire',id:'developer-B'})).status,200);
 const bNew=await ownerTask(lead.origin,'Synthetic retired worker guard');await conflict(b,'team_claim',{role_id:'developer-B',task_id:bNew});
 const bDetail=await (await fetch(lead.origin+'/api/team/task?id='+bTask)).json();assert.equal(bDetail.task.claimant,'developer-B');await stop(b.proc);
 console.log('PASS distinct local keys: developer A cannot impersonate B, B inherits role registry but not A identity, retiring B blocks future claims and keeps history.');
 await stop(dev.proc);await stop(lead.proc);
 const ended=await start(leadKey,'off');assert.equal((await raw(ended,'tools/list')).status,404);assert.equal((await (await fetch(ended.origin+'/api/team/task?id='+id)).json()).task.status,'done');
 console.log('PASS local MCP: disabled, read-only and role-bound team; two loopback processes / one temporary SQLite, parent ownership, race/conflicts, scoped note/report/receipt/finish, restart and disable. No real credentials, no hosted access.');
}finally{await Promise.all([...active].map(stop));rmSync(dir,{recursive:true,force:true});}
