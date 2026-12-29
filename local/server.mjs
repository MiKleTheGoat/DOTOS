// Offline runtime: this process never talks to Sites, takes no cloud credentials,
// and exposes only the owner-facing routes supported by the local UI.
import http from 'node:http';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import worker from '../dist/server/index.js';
import {openStore} from './db.mjs';
import {localMcp} from './mcp.mjs';

const port = Number(process.env.DOTOS_PORT ?? 4317);
if (!Number.isInteger(port)||port<1||port>65535) throw Error('DOTOS_PORT must be in 1..65535.');
const container = process.argv.length===3 && process.argv[2]==='--docker';
if(process.argv.length!==2 && (!container||!existsSync('/.dockerenv'))) throw Error('Use node local/server.mjs on the host.');
const bind = container?'0.0.0.0':'127.0.0.1';
const allowedHosts = new Set(['127.0.0.1:'+port,'localhost:'+port]);
const directory = resolve(process.env.DOTOS_DATA_DIR || join(homedir(),'.dotos','data'));
process.umask(0o077);
const mcp=localMcp(process.env);
const store = openStore(directory,fileURLToPath(new URL('../dist/drizzle/',import.meta.url)));
const env = {DB:store.DB,DOTOS_LOCAL:true};
const pages = new Set(['/','/kanban','/kanban/','/integrations','/integrations/']);
const reads = new Set(['/api/bootstrap','/api/team','/api/team/board','/api/team/roster','/api/team/task','/api/team/workspace','/api/registry','/api/registry/role']);
const writes = new Set(['/api/save','/api/team/enqueue','/api/team/roster/change','/api/registry/save','/api/registry/assign','/api/registry/import-selection']);
const maxBody = 65536;
const protections = {
  'cache-control':'private, no-store','x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin','x-frame-options':'DENY',
  'content-security-policy':"default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
function json(res,status,data) {
  res.writeHead(status,{'content-type':'application/json; charset=utf-8',...protections});
  res.end(JSON.stringify(data));
}
const localNotice = '<div data-dotos-mode="local" role="note" style="padding:6px 12px;text-align:center;background:#263137;color:#ecfff6;font:600 13px/1.4 system-ui">ЛОКАЛЬНЫЙ РЕЖИМ · данные хранятся на этом компьютере. Облачные источники не подключены.</div>';

const server = http.createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:8192}, async(req,res)=>{
  try {
    const host=req.headers.host,origin='http://'+host;
    if(!allowedHosts.has(host)||req.headers['sec-fetch-site']==='cross-site'||
       (req.headers.origin!==undefined && req.headers.origin!==origin)) return json(res,403,{error:'Только локальный адрес и источник.'});
    if(!req.url?.startsWith('/')||req.url.startsWith('//'))return json(res,400,{error:'Недопустимый адрес.'});
    const url=new URL(req.url,origin);
    if(url.origin!==origin)return json(res,400,{error:'Недопустимый адрес.'});
    const p=url.pathname, isRead=req.method==='GET', isWrite=req.method==='POST';
    if(isRead && p==='/api/health')return json(res,200,{ok:true,mode:'local'});
    const mcpRequest=p==='/mcp' && mcp!==null;
    if(mcpRequest){
      if(!mcp.authorized(req.headers.authorization)){res.setHeader('WWW-Authenticate','Bearer realm="DOT OS local"');return json(res,401,{error:'Требуется локальный Bearer.'});}
      if(!isWrite){res.setHeader('Allow','POST');return json(res,405,{error:'Требуется POST.'});}
      if(url.search)return json(res,400,{error:'Параметры URL не поддерживаются.'});
    }
    const supportedRead=pages.has(p)||reads.has(p)||p.startsWith('/assets/');
    if(!mcpRequest&&!(isRead&&supportedRead)&&!(isWrite&&writes.has(p)))return json(res,404,{error:'Маршрут недоступен в локальном режиме.'});
    const headers={};
    let body;
    if(isWrite) {
      if(!mcpRequest&&req.headers.origin!==origin)return json(res,403,{error:'Изменения доступны только из локального приложения.'});
      if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(req.headers['content-type']||''))return json(res,415,{error:'Требуется JSON.'});
      if(p.startsWith('/api/registry/') && req.headers['x-dot-registry']!=='owner')return json(res,403,{error:'Требуется явное действие владельца реестра.'});
      if(p==='/api/team/roster/change' && req.headers['x-dot-owner-action']!=='team-roster')return json(res,403,{error:'Требуется явное действие владельца команды.'});
      if(Number(req.headers['content-length'])>maxBody)return json(res,413,{error:'Слишком большой запрос.'});
      const chunks=[];let size=0;
      for await(const chunk of req.iterator({destroyOnReturn:false})) {
        size+=chunk.length;if(size>maxBody){req.resume();return json(res,413,{error:'Слишком большой запрос.'});}
        chunks.push(chunk);
      }
      body=Buffer.concat(chunks);
      let value;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));}catch{return json(res,400,{error:'Некорректный JSON.'});}
      if(value===null||typeof value!=='object'||Array.isArray(value))return json(res,400,{error:'Требуется объект JSON.'});
      if(mcpRequest){
        const [status,result]=await mcp.execute(value,worker,env,store);
        if(result===null){res.writeHead(status,protections);res.end();return;}
        return json(res,status,result);
      }
      headers.origin=origin;headers['content-type']='application/json';
      if(p.startsWith('/api/registry/')) headers['x-dot-registry']='owner';
      if(p==='/api/team/roster/change') headers['x-dot-owner-action']='team-roster';
    }
    const response=await worker.fetch(new Request(url,{method:req.method,headers,body}),env);
    // Do not forward internal database diagnostics to browser clients.
    if(response.status>=500)return json(res,500,{error:'Не удалось выполнить локальную операцию.'});
    const type=response.headers.get('content-type')||'text/plain; charset=utf-8';
    let bytes;
    if(type.includes('text/html')){
      bytes=(await response.text()).replace(/<body\b[^>]*>/i,m=>m+localNotice);
    } else bytes=Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status,{'content-type':type,...protections});
    res.end(bytes);
  } catch { if(!res.headersSent)json(res,500,{error:'Ошибка локального сервера.'});else res.destroy(); }
});
server.on('error',e=>{console.error('DOT OS local:',e.code||'listen failed');store.close();process.exitCode=1;});
server.listen(port,bind,()=>console.log('DOT OS local • http://127.0.0.1:'+port));
let stopping=false;
function stop(){
  if(stopping)return;stopping=true;
  server.close(()=>store.close());
  setTimeout(()=>server.closeAllConnections(),3000).unref();
}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
