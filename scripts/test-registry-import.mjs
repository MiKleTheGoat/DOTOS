import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import {createWorkerFixture} from './test-fixture.mjs';

const {env,db}=createWorkerFixture(),base='https://owner.test',now=new Date().toISOString();
const write=async(path,value,{local=false,origin=base,owner=true}={})=>{
 const hdr={'Content-Type':'application/json'};if(origin!==null)hdr.Origin=origin;if(owner)hdr['X-Dot-Registry']='owner';
 return worker.fetch(new Request(base+path,{method:'POST',headers:hdr,body:JSON.stringify(value)}),{...env,DOTOS_LOCAL:local})
};
const batch=(items,generated_at=now)=>({items,generated_at});
const imp=(items,opts)=>write('/api/registry/import-selection',batch(items),opts);
const read=async()=>await (await worker.fetch(new Request(base+'/api/registry'),env)).json();
const a={kind:'skill',source:'skills_dir',name:'example-skill'},b={kind:'mcp',source:'mcp_config',name:'example-server'},c={kind:'plugin',source:'plugin_cache',name:'example-plugin'};
const old={kind:'skill',name:'Example-Skill',url:'https://example.test/skill',note:'Owner note'};
const saved=await (await write('/api/registry/save',old)).json();
await write('/api/registry/assign',{id:saved.id,role_id:'lead',policy:'deny'});
await write('/api/registry/observe',{scope:'dot',source:'skill_catalog',items:[{key:'test-skill',name:old.name,kind:'skill',url:old.url,state:'listed'}]},{origin:null});
const baseline=await read();
assert.equal(baseline.entries[0].discovery,null);assert.equal(baseline.entries[0].observations.dot.state,'listed');
assert.equal((await imp([b],{owner:false})).status,403);
assert.equal((await imp([b],{origin:null})).status,403);
assert.equal((await imp([b],{origin:'https://elsewhere.test'})).status,403);
assert.equal((await imp([{...b,source:'skills_dir'}])).status,400);
assert.equal((await imp([{...b,name:'a/b'}])).status,400);
assert.equal((await imp([{...b,extra:'unnecessary metadata'}])).status,400);
assert.equal((await imp([b,{...b,name:b.name.toUpperCase()}])).status,400);
assert.equal((await imp([])).status,400);
assert.equal((await read()).audit.length,baseline.audit.length,'rejected previews cannot mutate the registry');
const good=await imp([a,b,c],{local:true});assert.equal(good.status,200);assert.deepEqual(await good.json(),{selected:3,added:2,skipped:1});
const after=await read(),original=after.entries.find(x=>x.id===saved.id),mcp=after.entries.find(x=>x.name===b.name);
assert.equal(original.note,old.note);assert.equal(original.policy.lead,'deny');assert(original.observations.dot);assert.equal(original.discovery,null);
assert.equal(mcp.url,null);assert.equal(mcp.discovery.source,'mcp_config');assert.equal(mcp.discovery.detected_at,now);
assert(Object.values(mcp.policy).every(p=>p==='unassigned'));assert.deepEqual(mcp.observations,{});
assert.equal(after.audit.filter(e=>e.action==='imported_static').length,2);
assert.deepEqual(await (await imp([b])).json(),{selected:1,added:0,skipped:1},'retries do not add records');
assert.equal((await write('/api/registry/save',{id:mcp.id,kind:'mcp',name:'different',url:null,note:''})).status,409);
assert((await (await write('/api/registry/save',{id:mcp.id,kind:'mcp',name:b.name,url:'https://example.test/public-docs',note:'added by owner'})).json()).changed);
assert.equal((await read()).entries.find(x=>x.id===mcp.id).discovery.detected_at,now);
db.close();console.log('PASS: selected sanitized inventory only, atomic writes, retries, role and verification separation, previous manual policies unchanged; local/hosted owner controls.');
