// Compiled UI + Worker + in-memory SQLite. Only synthetic handles and this test’s own temporary files are used.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import worker from '../dist/server/index.js';
import {createWorkerFixture,startTestPage} from './test-fixture.mjs';
const base='https://inventory-fixture.invalid';
async function api(env,path,body){
 const r=await worker.fetch(new Request(base+path,{method:body===undefined?'GET':'POST',
 headers:{Origin:base,'Content-Type':'application/json','X-Dot-Registry':'owner'},
 body:body===undefined?undefined:JSON.stringify(body)}),env);
 assert.equal(r.status,200,'fixture: '+path);return r.json();
}
const catalog=async e=>{const {server_time,...state}=await api(e,'/api/registry');return state;};
const attr=(el,k)=>typeof el?.[k]==='boolean'?el[k]:Object.hasOwn(el?.attrs??{},k);
async function until(fn,why){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setImmediate(r));}assert.fail(why);}
const boxes=ui=>ui.qa('#regInventoryPreview input[data-inv-index]');
function box(ui,name){return boxes(ui).find(n=>n.closest('label')?.textContent.includes(name))??boxes(ui).find(n=>n.parentElement?.textContent.includes(name));}
const watch=posts=>(u,opts)=>{if(opts.method==='POST'&&u.pathname==='/api/registry/import-selection')posts.push({body:JSON.parse(opts.body),owner:new Headers(opts.headers).get('X-Dot-Registry')});};
const candidate=(name,kind,source)=>({name,kind,source});
async function commit(ui,name,posts){
 const target=box(ui,name);assert(target&&!attr(target,'disabled'),'selectable: '+name);const before=posts.length;
 target.checked=true;await ui.change(target,'on');assert.equal(posts.length,before,'selection is not confirmation');
 const btn=ui.q('#regInventoryCommit');assert(btn&&!attr(btn,'disabled'));await ui.click(btn);
 await until(()=>posts.length===before+1,'selection was not POSTed');return posts.at(-1);
}
// On POSIX use the user's installed launcher and its genuine output, not a parallel serializer.
function publicExport(selected,other){
 if(process.platform==='win32')return JSON.stringify({format:'dotos-inventory-v1',generated_at:new Date().toISOString(),items:[selected,other]});
 // macOS may alias its temporary tree via /var. Use the actual directory for this fixture only.
 const home=mkdtempSync(join(realpathSync(tmpdir()),'dotos synthetic picker ')),repo=fileURLToPath(new URL('../',import.meta.url));
 const env={...process.env,HOME:home,USERPROFILE:home,APPDATA:join(home,'app-roaming'),LOCALAPPDATA:join(home,'app-local'),SHELL:'/bin/sh'};
 try{
   const marker=join(home,'.codex/plugins/cache','vendor',other.name,'1.0','.codex-plugin','plugin.json');
   mkdirSync(dirname(marker),{recursive:true});writeFileSync(marker,'');
   writeFileSync(join(home,'.claude.json'),JSON.stringify({mcpServers:{[selected.name]:{}}})); // synthetic names only
   execFileSync('sh',[join(repo,'install.sh')],{cwd:home,env,stdio:'pipe'});
   const out=join(home,'dotos-inventory-fixture.json');
   execFileSync(join(home,'.local/share/dotos/bin/dotos'),['scan','--output',out,'--mcp-configs'],{cwd:home,env,stdio:'pipe'});
   const content=readFileSync(out,'utf8'),parsed=JSON.parse(content);
   assert.deepEqual(parsed.items.sort((a,b)=>a.name.localeCompare(b.name)),[selected,other].sort((a,b)=>a.name.localeCompare(b.name)));
   return content;
 }finally{rmSync(home,{recursive:true,force:true});}
}
const dbs=[];
try{
 const f=createWorkerFixture();dbs.push(f.db);const env={...f.env,DOTOS_LOCAL:true};
 const manual=await api(env,'/api/registry/save',{name:'Fixture note',kind:'skill',url:'https://example.test/fixture',note:'Synthetic owner text'});
 await api(env,'/api/registry/assign',{id:manual.id,role_id:'reviewer',policy:'allow'});
 await api(env,'/api/save',{kind:'task',title:'Synthetic manual task',status:'planned'});
 const before=await catalog(env),records=(await api(env,'/api/bootstrap')).records;
 let fileReads=0,picks=0;const lookups=[],posts=[];
 const marker={kind:'file',name:'SKILL.md',getFile(){fileReads++;throw Error('unexpected marker contents access');}};
 const leaf=(name,exists)=>({kind:'directory',name,async getFileHandle(s,opts){assert(!opts?.create);lookups.push([name,s]);if(s==='SKILL.md'&&exists)return marker;
 const e=new Error('not present');e.name='NotFoundError';throw e;},async *values(){if(exists)yield marker;}});
 const root={kind:'directory',name:'skills',async *values(){yield leaf('fixture-blue',true);yield leaf('fixture-green',true);yield leaf('unmarked-folder',false);}};
 const ui=await startTestPage('/integrations/',env,{browserWindow:{isSecureContext:true,showDirectoryPicker:async opts=>{picks++;assert.equal(opts.mode,'read');return root;}},intercept:watch(posts)});
 assert.match(ui.q('#regLocalScan')?.textContent??'',/Просмотреть локально/i);assert.equal(picks,0);await ui.click(ui.q('#regLocalScan'));
 await until(()=>boxes(ui).length===2,'no synthetic skills preview');assert.equal(picks,1);assert.equal(fileReads,0);
 assert(lookups.some(([k,s])=>k==='fixture-blue'&&s==='SKILL.md'));assert(boxes(ui).every(x=>!attr(x,'checked')));
 assert(!ui.q('#regInventoryPreview').textContent.includes('unmarked-folder'));assert.equal(posts.length,0);assert.deepEqual(await catalog(env),before);
 const posted=await commit(ui,'fixture-green',posts);assert.equal(posted.owner,'owner');assert.deepEqual(Object.keys(posted.body).sort(),['generated_at','items']);
 assert.deepEqual(posted.body.items,[candidate('fixture-green','skill','skills_dir')]);
 await until(()=>ui.q('#registry').textContent.includes('Локальная статическая проверка'),'missing local provenance');
 const after=await catalog(env),row=after.entries.find(e=>e.name==='fixture-green');assert(row);
 assert.equal(row.discovery.source,'skills_dir');assert.equal(row.discovery.detected_at,posted.body.generated_at);assert(Number.isFinite(Date.parse(row.discovery.imported_at)));assert.deepEqual(row.observations,{});
 assert.deepEqual(new Set(Object.values(row.policy)),new Set(['unassigned']));
 assert.deepEqual(after.entries.find(e=>e.id===manual.id),before.entries.find(e=>e.id===manual.id));
 assert.equal(after.entries.length,2);assert.deepEqual((await api(env,'/api/bootstrap')).records,records);
 await ui.click(ui.q('#regLocalScan'));await until(()=>!!box(ui,'fixture-blue'),'rescan missing unselected candidate');
 const duplicate=box(ui,'fixture-green');assert(!duplicate||attr(duplicate,'disabled'));assert.equal(posts.length,1);
 const fallback=await startTestPage('/integrations',env,{intercept:watch(posts)});
 await fallback.click(fallback.q('#regLocalScan'));assert.match(fallback.q('#regInventoryStatus').textContent,/dotos scan/i);
 const cancelled=await startTestPage('/integrations',env,{browserWindow:{showDirectoryPicker:async()=>{const e=new Error();e.name='AbortError';throw e;}},intercept:watch(posts)});
 await cancelled.click(cancelled.q('#regLocalScan'));assert.match(cancelled.q('#regInventoryStatus').textContent,/отмен/i);
 assert.equal(posts.length,1);assert.deepEqual(await catalog(env),after);
 const h=createWorkerFixture();dbs.push(h.db);const host=h.env,remote=[];
 const observed=(scope,source,key,name,state)=>api(host,'/api/registry/observe',{scope,source,items:[{key,kind:'skill',name,state}]});
 await observed('dot','skill_catalog','fixture-listed','Fixture listed','listed');
 await observed('reviewer','authorized_read','fixture-checked','Fixture checked','verified');
 const old=await catalog(host),hosted=await startTestPage('/integrations/',host,{browserWindow:{showDirectoryPicker(){assert.fail('hosted opened picker');}},intercept:watch(remote)});
 assert(!hosted.q('#regLocalScan'));assert.match(hosted.q('#registry').textContent,/Подтверждено каталогом Dot/i);assert.match(hosted.q('#registry').textContent,/Проверено использованием/i);
 const file=hosted.q('#regInventoryFile');assert(file);
 const other=candidate('fixture-tools','plugin','plugin_cache'),selected=candidate('fixture-mcp','mcp','mcp_config');
 const text=publicExport(selected,other),dt=JSON.parse(text).generated_at;
 file.files=[{name:'dotos-inventory-fixture.json',size:Buffer.byteLength(text),type:'application/json',text:async()=>text}];await hosted.change(file,'');
 await until(()=>boxes(hosted).length===2,'missing selected JSON preview');assert(boxes(hosted).every(x=>!attr(x,'checked')));
 assert.equal(remote.length,0);assert.deepEqual(await catalog(host),old);
 const sent=await commit(hosted,'fixture-mcp',remote);assert.deepEqual(sent,{owner:'owner',body:{generated_at:dt,items:[selected]}});
 await until(()=>hosted.q('#registry').textContent.includes('Локальная статическая проверка'),'no selected JSON result');
 const end=await catalog(host);assert.equal(end.entries.length,old.entries.length+1);assert(!end.entries.some(e=>e.name===other.name));
 const ev=end.entries.find(e=>e.name===selected.name).discovery;assert.equal(ev.source,'mcp_config');assert.equal(ev.detected_at,new Date(dt).toISOString());
 for(const r of old.entries)assert.deepEqual(end.entries.find(e=>e.id===r.id),r);
 console.log('PASS inventory: LOCAL/hosted entries, synthetic picker handles (no file content), preview without writes, selected subset only, user CLI export on POSIX, provenance, unchanged earlier role assignments/owner records. DOM + Worker + SQLite; not a native picker.');
}finally{for(const db of dbs)db.close();}
