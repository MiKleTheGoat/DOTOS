import { build } from 'esbuild';
import { readFile, writeFile, readdir, copyFile, mkdir, rm } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const at=(...args)=>resolve(root,...args);
const local=process.argv.slice(2).includes('--local');
if(process.argv.slice(2).some(a=>a!=='--local'))throw Error('Use build or build --local.');
// Only a fixed, project-owned output directory is cleaned, never storage or source.
await rm(at('dist'),{recursive:true,force:true});
await mkdir(at('dist/server'),{recursive:true});await mkdir(at('dist/drizzle'),{recursive:true});
const template=await readFile(at('worker/ui.html'),'utf8');
const parts=[...template.matchAll(/<!--\s*include:\s*(ui\/(?:styles|fragments)\/[a-zA-Z0-9._/-]+\.(?:css|js))\s*-->/g)];
let html=template;
for(const [,file] of parts){
  if(file.split('/').includes('..'))throw Error('Invalid template include');
  const content=await readFile(at('worker',file),'utf8');
  if(/<\/(?:script|style)>/i.test(content))throw Error('Unsafe template delimiter: '+file);
  html=html.replaceAll(parts.find(m=>m[1]===file)[0],()=>content);
}
if(html.includes('<!-- include:'))throw Error('Unresolved template include');
const [world,worker]=await Promise.all([
  build({entryPoints:[at('art/world.js')],bundle:true,minify:true,write:false,format:'iife',globalName:'DotWorld',legalComments:'inline'}),
  build({entryPoints:[at('worker/backend.js')],bundle:true,write:false,format:'esm',platform:'neutral',target:'es2022',legalComments:'inline'})
]);
const assets={'world.js':{mime:'application/javascript; charset=utf-8',b64:Buffer.from(world.outputFiles[0].contents).toString('base64')}};
for(const base of ['mac','cloud'])for(const [ext,mime] of [['webp','image/webp'],['glb','model/gltf-binary']]){
 const name=base+'.'+ext;assets[name]={mime,b64:(await readFile(at('art',name))).toString('base64')};
}
await writeFile(at('dist/server/index.js'),'const HTML='+JSON.stringify(html)+';\nconst ASSETS='+JSON.stringify(assets)+';\n'+worker.outputFiles[0].text);
for(const name of (await readdir(at('drizzle'))).filter(n=>/^\d+_[\w-]+\.sql$/.test(n)).sort())await copyFile(at('drizzle',name),at('dist/drizzle',name));
if(!local){await mkdir(at('dist/.openai'),{recursive:true});await copyFile(at('.openai/hosting.json'),at('dist/.openai/hosting.json'));}
console.log('Built DOT OS ('+(local?'local, no hosting identity':'hosted')+')');
