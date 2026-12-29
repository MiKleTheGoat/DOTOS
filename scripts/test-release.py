#!/usr/bin/env python3
"""Inspect a distribution, unpack it with spaces in the path and test a real local restart."""
import argparse
from pathlib import Path, PurePosixPath
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
import posixpath
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('package_source', HERE/'package-source.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def inspect_and_extract(archive, dest):
    forbidden = {'.git','.openai','node_modules','.npmrc','.env','dist','data','team-client.py','__pycache__'}
    with ZipFile(archive) as z:
        require(z.testzip() is None, 'Archive CRC failed')
        paths = z.namelist()
        require(len(paths)==len(set(x.casefold() for x in paths)), 'Duplicate archive path')
        for info in z.infolist():
            path = PurePosixPath(info.filename)
            require(path.parts[0]=='DOTOS' and len(path.parts)>1 and not path.is_absolute() and
                    '\\' not in info.filename and ':' not in info.filename and '..' not in path.parts,
                    'Unsafe release path')
            require(not forbidden.intersection(path.parts) and not any(s.startswith('.env') for s in path.parts),
                    'Private/runtime file in ZIP')
            require(not path.name.endswith(('.db','.sqlite','.sqlite3','.db-wal','.db-shm','.blend','.zip','.gz','.log')),
                    'Unexpected binary/old package in ZIP')
            mode = info.external_attr>>16
            require(mode>>12==8, 'Archive member is not a regular file')
            name=path.relative_to('DOTOS').as_posix()
            require(mode & 0o777 == (0o755 if name in package.EXEC else 0o644),'Unexpected archive permissions')
            require(info.date_time==(1980,1,1,0,0,0),'Nondeterministic entry timestamp')
            out=dest.joinpath(*path.parts)
            data=z.read(info)
            require(not package.SENSITIVE.search(data), 'Hosted identity / credential marker in '+path.name)
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(data)
            out.chmod(mode & 0o777)
        require(z.read('DOTOS/README.md')==z.read('DOTOS/docs/PORTABLE-README.md'),'Wrong entry README')
    root=dest/'DOTOS'
    expected=package.entries(root)
    require({package.TOP+k for k in expected}==set(paths),'Not exactly the release manifest')
    for name,body in expected.items():
        if not name.endswith('.md') or name=='docs/PORTABLE-README.md': continue
        for link in re.findall(r'\[[^\]]*\]\(([^()\s]+)\)',body.decode()):
            u=urlsplit(link)
            if u.scheme or u.netloc or not u.path or u.path.startswith('/'): continue
            target=posixpath.normpath(posixpath.join(posixpath.dirname(name),u.path))
            require(target in expected,'Missing linked document: '+name+' -> '+target)
    return root


def run(cmd,cwd,env=None):
    print('+', ' '.join(map(str,cmd)), flush=True)
    subprocess.run(list(map(str,cmd)),cwd=cwd,env=env,check=True)


def json_http(url, body=None, extra_headers=None):
    data=json.dumps(body).encode() if body is not None else None
    u=urlsplit(url)
    headers={'Content-Type':'application/json','Origin':f'{u.scheme}://{u.netloc}'} if data else {}
    headers.update(extra_headers or {})
    request=urllib.request.Request(url,data=data,headers=headers)
    with NO_PROXY.open(request,timeout=2) as r:
        require(r.status==200,'Unexpected status: '+str(r.status))
        return json.load(r)


def local_smoke(root, temp):
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        port=s.getsockname()[1]
    url=f'http://127.0.0.1:{port}'; data_dir=temp/'persistent example data'
    env={k:v for k,v in os.environ.items() if not k.startswith('DOTOS_')}
    env.update(DOTOS_DATA_DIR=str(data_dir),DOTOS_PORT=str(port))
    key=data_dir/'mcp'/'read-only.key'
    for n in range(3):
        if n:
            if n==2:key=data_dir/'mcp'/'reviewer-team.json'
            env.update(DOTOS_MCP_MODE='read-only' if n==1 else 'team',DOTOS_MCP_ROLE='reviewer',DOTOS_MCP_TOKEN_FILE=str(key))
            run(['node','local/mcp-key.mjs'],root,env)
            require(key.is_file(),'External disposable MCP key was not created')
        logfile=temp/f'run{n}.txt'
        with logfile.open('w') as stdout:
            p=subprocess.Popen(['node','local/server.mjs'],cwd=root,env=env,stdout=stdout,stderr=subprocess.STDOUT)
            try:
                for _ in range(80):
                    if p.poll() is not None: raise RuntimeError('Local Node exited: '+logfile.read_text()[-600:])
                    try:
                        health=json_http(url+'/api/health')
                        break
                    except OSError: time.sleep(.1)
                else: raise RuntimeError('Local Node health timeout')
                require(health.get('mode')=='local' and health.get('ok') is True,'Not the local server')
                records=json_http(url+'/api/bootstrap')['records']
                cards=json_http(url+'/api/team/board')['cards']
                if not n:
                    require(not records and not cards,'Local distribution is not empty at first run')
                    try: json_http(url+'/mcp',{'jsonrpc':'2.0','id':1,'method':'tools/list'})
                    except urllib.error.HTTPError as e: require(e.code==404,'Unexpected default MCP status')
                    else: raise RuntimeError('MCP should be off by default')
                    item=json_http(url+'/api/save',{'kind':'task','title':'Синтетический тест перезапуска','status':'planned'})
                    entry=json_http(url+'/api/team/enqueue',{'title':'Временная проверка очереди'})
                    for route in ['/kanban', '/integrations']:
                        with NO_PROXY.open(url+route,timeout=2) as response:
                            require('text/html' in response.headers.get('Content-Type',''),'Missing HTML entry: '+route)
                    require(json_http(url+'/api/registry')['entries']==[],'Local registry did not start empty')
                    scan={'items':[{'name':'fixture-skill','kind':'skill','source':'skills_dir'}],
                          'generated_at':datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')}
                    added=json_http(url+'/api/registry/import-selection',scan,{'X-Dot-Registry':'owner'})
                    require((added.get('selected'),added.get('added'),added.get('skipped'))==(1,1,0),'Selected metadata was not saved')
                if n:
                    catalog=json_http(url+'/api/registry')['entries']
                    require(len(catalog)==1 and catalog[0]['name']=='fixture-skill' and
                            catalog[0]['discovery']['source']=='skills_dir' and catalog[0]['discovery']['detected_at']==scan['generated_at'] and
                            set(catalog[0]['policy'].values())=={'unassigned'} and not catalog[0]['observations'],
                            'Selected static metadata or unassigned roles changed across restart')
                    value=key.read_text().strip()
                    secret=value if n==1 else json.loads(value)['token']
                    auth={'Authorization':'Bearer '+secret, 'Accept':'application/json, text/event-stream', 'Origin':url}
                    def rpc(i,method,params):
                        response=json_http(url+'/mcp',{'jsonrpc':'2.0','id':i,'method':method,'params':params},auth)
                        require(response.get('id')==i and 'result' in response, 'Local MCP returned no result')
                        return response['result']
                    require(rpc(1,'initialize',{'protocolVersion':'2025-06-18','capabilities':{},'clientInfo':{'name':'release-smoke','version':'1'}}).get('capabilities') is not None,'MCP initialization failed')
                    tool_list=rpc(2,'tools/list',{})['tools']
                    if n==1:
                        require({t['name'] for t in tool_list}=={'team_read','dot_os_registry_for_role'},'Wrong local read-only tool list')
                        for i,t in enumerate(tool_list,3):
                            require(t['annotations'].get('readOnlyHint') and t['inputSchema']['properties']['role_id']['enum']==['reviewer'],'Wrong local role scope')
                            value=rpc(i,'tools/call',{'name':t['name'],'arguments':{'role_id':'reviewer'}})
                            require(isinstance(value.get('structuredContent',{}).get('result'),dict),'Missing scoped read result')
                    else:
                        names={t['name'] for t in tool_list}
                        require({'team_claim','team_workspace_write'}.issubset(names),'Missing approved team-mode operations')
                        args={'role_id':'reviewer','task_id':entry['id']}
                        claim=rpc(3,'tools/call',{'name':'team_claim','arguments':args})
                        require(claim.get('structuredContent',{}).get('result',{}).get('claimant')=='reviewer','Local task not claimed')
                        note=rpc(4,'tools/call',{'name':'team_workspace_write','arguments':{**args,'name':'smoke.md','content':'Только синтетическая запись'}})
                        require(note.get('structuredContent',{}).get('result',{}).get('role_id')=='reviewer','Missing local task note')
                        task=json_http(url+'/api/team/task?id='+entry['id'])
                        require(task['task'].get('claimant')=='reviewer' and any(a.get('name')=='smoke.md' and a.get('content')=='Только синтетическая запись' for a in task['artifacts']),'Team write absent from Kanban')
                    require(any(r['id']==item['id'] and r['title']==item['title'] for r in records), 'Manual task lost across restart')
                    require(any(r['id']==entry['id'] and r['status']=='queued' for r in cards),'Queue lost across restart')
            finally:
                if p.poll() is None:
                    p.terminate()
                    try:p.wait(timeout=8)
                    except subprocess.TimeoutExpired:p.kill();p.wait()
    print('PASS: /api/health, empty initial store, /kanban, /integrations, registry, default MCP off, opt-in scoped reads and separate role-scoped team writes visible in Kanban; manual task, queue and explicitly imported static inventory survived a real process restart.')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive',type=Path)
    parser.add_argument('--inspect-only',action='store_true')
    parser.add_argument('--node-modules',type=Path,help='Explicit offline alternative to npm ci: copy already installed locked dependencies (reported as such).')
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='dot os release ') as td:
        temp=Path(td).resolve(); root=inspect_and_extract(args.archive,temp/'unpacked source')
        # Prove an extra unlisted file (even in a normally included directory)
        # does not enter a re-packed ZIP. All local bytes here are synthetic.
        (root/'worker'/'unlisted-personal.txt').write_text('do not package')
        second=temp/'repacked.zip';package.pack(root,second)
        sha=lambda f:hashlib.sha256(Path(f).read_bytes()).hexdigest()
        require(sha(args.archive)==sha(second),'Repack changed when an unlisted file was present')
        print('PASS: exact manifest, regular portable paths, document links, inspected contents, reproducible repack, space-containing extraction.')
        if args.inspect_only:return
        if args.node_modules:
            shutil.copytree(args.node_modules.resolve(),root/'node_modules',symlinks=True)
            print('Dependency source: copied local node_modules; no registry install claim.')
        else:
            run(['npm','ci','--ignore-scripts','--no-audit','--no-fund'],root)
        run(['npm','run','build','--','--local'],root)
        run(['npm','run','validate','--','--local'],root)
        require(not (root/'dist'/'.openai').exists(),'Hosted metadata found in the local build')
        run(['npm','test'],root)
        # Run only on synthetic profiles; never inspect the current user's home.
        mock_home=temp/'isolated scan home';mock_home.mkdir()
        cli_env={**os.environ,'HOME':str(mock_home),'USERPROFILE':str(mock_home),'APPDATA':str(mock_home/'AppData'/'Roaming'),'LOCALAPPDATA':str(mock_home/'AppData'/'Local'),'PYTHONNOUSERSITE':'1'}
        run([sys.executable,'-I','-B','-S','cli/test-inventory.py'],root,cli_env)
        run(['node','scripts/test-inventory-ui.mjs'],root)
        run(['node','local/test-mcp-team.mjs'],root,{k:v for k,v in os.environ.items() if not k.startswith('DOTOS_')})
        if os.name == 'posix':
            run(['sh','cli/test-posix.sh'],root)
        local_smoke(root,temp)


if __name__=='__main__':
    main()

