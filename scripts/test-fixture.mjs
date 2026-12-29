// Test-only runtimes; both SQLite and the small DOM live in memory.
// The DOM shim is for application event/markup checks, not pixel or accessibility-engine testing.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import worker from '../dist/server/index.js';

export function createWorkerFixture({beforeMigration}={}){
const db=new DatabaseSync(':memory:');
const migrations=new URL('../dist/drizzle/',import.meta.url);
for(const name of readdirSync(migrations).filter(n=>/^\d+_.*\.sql$/.test(n)).sort()){
  beforeMigration?.(db,name);
  db.exec(readFileSync(new URL(name,migrations),'utf8'));
}
// D1.batch returns a row set per statement, even for UPDATE ... RETURNING.
// Synchronous execution inside a SQLite transaction avoids interleaving two batches
// when separate Worker requests run concurrently on this in-memory connection.
function prepare(sql, args=[]) {
  const st=db.prepare(sql);
  return {
    bind: (...values) => prepare(sql, values),
    run: async () => st.run(...args),
    first: async () => st.get(...args) ?? null,
    all: async () => ({results:st.all(...args)}),
    batchResult: () => ({success:true, results:st.all(...args)}),
  };
}
const env={DB:{prepare, batch:async statements=>{
  db.exec('BEGIN');
  try {
    const results=statements.map(s=>s.batchResult());
    db.exec('COMMIT');
    return results;
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}}};
const f=(p,method='GET',body)=>worker.fetch(new Request('https://test.invalid'+p,{method,headers:method==='POST'?{'Origin':'https://test.invalid','Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),env);
return {db,env,f};
}

export function createTestDocument(shell){
const camel=k=>k.replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
const unesc=s=>s.replace(/&(?:lt|gt|amp|quot|#39);/g,k=>({'&lt;':'<','&gt;':'>','&amp;':'&','&quot;':'"','&#39;':"'"}[k]));
class El {
  constructor(tag='root', attrs={}) {
    this.tagName=tag.toUpperCase(); this.attrs=attrs; this.children=[]; this.dataset={}; this.style={};
    for(const [k,v] of Object.entries(attrs)) if(k.startsWith('data-')) this.dataset[camel(k.slice(5))]=v;
    const cls=new Set((attrs.class||'').split(/\s+/));
    this.classList={add:k=>cls.add(k),remove:k=>cls.delete(k),contains:k=>cls.has(k)};
  }
  set innerHTML(markup){ this.raw=markup; this.children=[]; populate(this,markup); }
  get innerHTML(){return this.raw||'';}
  set textContent(s){this.children=[s];}
  get textContent(){return this.children.map(c=>typeof c==='string'?c:c.textContent).join('');}
  matches(s){
    const tag=s.match(/^[\w-]+/); if(tag&&tag[0].toUpperCase()!==this.tagName) return false;
    return [...s.matchAll(/([.#])([\w-]+)|\[([\w-]+)(?:=["']?([^\]"']+)["']?)?\]/g)].every(([,op,key,attr,val])=>{
      if(op==='#') return this.attrs.id===key;
      if(op==='.') return this.classList.contains(key);
      const real=attr.startsWith('data-')?this.dataset[camel(attr.slice(5))]:this.attrs[attr];
      return real!==undefined&&(val===undefined||val===real);
    });
  }
  *all(){ for(const c of this.children) if(typeof c!=='string'){yield c;yield* c.all();} }
  querySelectorAll(s){
    let roots=[this];
    for(const token of s.split(/\s+/)) roots=roots.flatMap(e=>[...e.all()].filter(n=>n.matches(token)));
    return roots;
  }
  querySelector(s){return this.querySelectorAll(s)[0]??null;}
  setAttribute(k,v){this.attrs[k]=String(v);}
  contains(n){return this===n||[...this.all()].includes(n);}
  addEventListener(type,listener){this.listeners??=new Map();this.listeners.set(type,[...(this.listeners.get(type)||[]),listener]);}
  getAttribute(key){return this.attrs[key]??null;}
  get open(){return Object.hasOwn(this.attrs,'open');}
  set open(value){if(value)this.attrs.open='';else delete this.attrs.open;}
  closest(s){for(let e=this;e;e=e.parentElement)if(e.matches(s))return e;return null;}
  focus(){doc.activeElement=this;}
  scrollIntoView(){doc.lastScrolled=this;}
  scrollTo(pos){this.scrollLeft=pos?.left??0;}
}
function populate(root,html){
  const stack=[root],voids=new Set(['img','input','br','hr','link','meta','source','wbr']);
  for(const [s] of html.matchAll(/<(?:[^<>"']|"[^"]*"|'[^']*')+>|[^<]+/g)){
    const parent=stack.at(-1);
    if(!s.startsWith('<')){parent.children.push(unesc(s));continue;}
    if(s.startsWith('</')){if(stack.length>1)stack.pop();continue;}
    const tag=s.match(/^<([\w-]+)/)?.[1];if(!tag)continue;
    const attrs={};
    for(const [,key,a,b,c] of s.slice(1+tag.length,-1).matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+)))?/g)) attrs[key]=unesc(a??b??c??'');
    const el=new El(tag,attrs);el.parentElement=parent;parent.children.push(el);
    if(!s.endsWith('/>')&&!voids.has(tag))stack.push(el);
  }
}
const doc=new El();
doc.innerHTML=shell;
return doc;
}

const tick=()=>new Promise(resolve=>setImmediate(resolve));
export async function startTestPage(address,siteEnv,{intercept,viewportWidth=390,browserWindow={}}={}){
  const base='https://kanban-fixture.invalid';
  const initial=new URL(address,base);
  const session=await worker.fetch(new Request(initial.origin+initial.pathname+initial.search),siteEnv);
  assert.equal(session.status,200,'page entry: '+initial.pathname);
  assert.match(session.headers.get('content-type')||'',/text\/html/);
  const page=await session.text();
  const doc=createTestDocument(page.match(/<body>([\s\S]*?)<script>/)[1]), intervals=[], requests=[];
  const location={pathname:initial.pathname,search:initial.search,hash:initial.hash,href:initial.href};
  const update=(_a,_b,url)=>{if(url){const u=new URL(url,location.href);Object.assign(location,{pathname:u.pathname,search:u.search,hash:u.hash,href:u.href});}};
  const storage={getItem(){return null;},setItem(){}};
  const frame=fn=>{fn(0);return 1;};
  const ctx={document:doc,requestAnimationFrame:frame,window:{location,innerWidth:viewportWidth,scrollTo(){},addEventListener(){},matchMedia:()=>({matches:false}),...browserWindow},location,history:{replaceState:update,pushState:update},
    localStorage:storage,sessionStorage:storage,URL,URLSearchParams,Date,Intl,performance,
    FormData:class{constructor(form){this.values=form.querySelectorAll('[name]').map(el=>[el.attrs.name,el.value??el.attrs.value??'']);} [Symbol.iterator](){return this.values[Symbol.iterator]();}},
    fetch:async(path,options={})=>{const url=new URL(path,base);assert.equal(url.origin,base);requests.push(url.pathname+url.search);
      // A browser includes the page Origin on the same-origin POST used by this form.
      const replacement=await intercept?.(url,options);if(replacement)return replacement;
      const headers=new Headers(options.headers);if(options.method==='POST')headers.set('Origin',base);
      return worker.fetch(new Request(url,{...options,headers}),siteEnv);},
    setInterval:(fn,delay)=>{intervals.push({fn,delay});return intervals.length;},setTimeout:()=>1,clearTimeout(){},
  };
  vm.createContext(ctx);const exec=js=>vm.runInContext(js,ctx);
  exec(page.match(/<script>([\s\S]*?)<\/script>/)[1]);await tick();
  const q=s=>doc.querySelector(s),qa=s=>doc.querySelectorAll(s);
  async function click(el){assert(el&&el.tagName==='BUTTON'&&!el.disabled,'expected clickable button');
    if(el.attrs.onclick){ctx.target=el;await exec('(function(){'+el.attrs.onclick+'}).call(target)');}
    else if(el.onclick)await el.onclick({target:el,currentTarget:el,preventDefault(){}});
    else {assert(el.listeners?.get('click')?.length);for(const fn of el.listeners.get('click'))await fn({target:el,currentTarget:el,preventDefault(){}});}
    await tick();
  }
  async function change(el,value){assert(el&&el.attrs.onchange);el.value=value;ctx.target=el;await exec('(function(){'+el.attrs.onchange+'}).call(target)');await tick();}
  async function poll(){const count=requests.length;for(const timer of intervals.filter(t=>t.delay===10000))await timer.fn();await tick();assert(requests.length>count,'page polled the Worker');}
  return {doc,q,qa,click,change,poll,requests,location,page};
}
