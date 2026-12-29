import http from 'node:http';import {readFileSync,readdirSync} from 'node:fs';import {DatabaseSync} from 'node:sqlite';import worker from '../dist/server/index.js';
const db=new DatabaseSync(':memory:');for(const name of readdirSync('drizzle').filter(n=>/^\d+_.*\.sql$/.test(n)).sort()) db.exec(readFileSync('drizzle/'+name,'utf8'));
// Keep each local D1 batch synchronous and atomic, including rows from RETURNING.
function statement(st,args=[]){
 const execute=()=>({success:true,results:st.all(...args)});
 return {bind:(...next)=>statement(st,next),first:async()=>st.get(...args)??null,
   all:async()=>execute(),run:async()=>execute(),execute};
}
const env={DB:{prepare:q=>statement(db.prepare(q)),batch:async(list)=>{
 db.exec('BEGIN');try{const results=list.map(s=>s.execute());db.exec('COMMIT');return results}
 catch(e){db.exec('ROLLBACK');throw e}
}}};
const port=process.env.PORT||3000;
http.createServer(async(req,res)=>{try{const chunks=[];for await(const c of req)chunks.push(c);const origin='http://'+req.headers.host,url=new URL(req.url,origin),body=Buffer.concat(chunks);const r=await worker.fetch(new Request(url,{method:req.method,headers:req.headers,body:body.length?body:undefined}),env);let t=Buffer.from(await r.arrayBuffer());if(r.headers.get('content-type')?.includes('text/html'))t=t.toString('utf8').replace('<body>','<body><div style="background:#5b421e;padding:5px;text-align:center;color:#fff4d0;font-size:12px">РЕЖИМ ТЕСТИРОВАНИЯ · локальная временная база</div>');res.writeHead(r.status,Object.fromEntries(r.headers));res.end(t)}catch(e){res.writeHead(500);res.end(e.message)}}).listen(port,process.env.HOST||'127.0.0.1',()=>console.log('DOT OS development preview on '+port));
