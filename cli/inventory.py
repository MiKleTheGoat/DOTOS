#!/usr/bin/env python3
"""Host-only, opt-in inventory. Stdlib; no network, subprocesses or plugin imports."""
import argparse
import json
import os
import re
import stat
import sys
import unicodedata
from contextlib import contextmanager
from datetime import datetime, timezone
from itertools import zip_longest
from pathlib import Path

OUT = re.compile(r'dotos-inventory(?:-[A-Za-z0-9_-]{1,32})?\.json\Z')
BUNDLE_ROOTS = {'mcp', 'mcp-bundles', 'mcp-servers', 'claude extensions'}
LIMIT, PER_DIR, BUDGET, CONFIG_BYTES = 100, 256, 4096, 256 * 1024
REPARSE = getattr(stat, 'FILE_ATTRIBUTE_REPARSE_POINT', 1024)
class Skip(Exception):
    pass

def slug(name):
    if not isinstance(name,str) or not 1<=len(name)<=64 or len(name.encode('utf-16-le','surrogatepass'))>128 or name!=name.strip() or unicodedata.normalize('NFKC',name)!=name:
        return False
    if not name[0].isalnum() or '..' in name or not all(c.isalnum() or c in ' ._-' for c in name):
        return False
    # Conservative public labels; no credential-like slugs, long identifiers, or raw UUIDs.
    return not re.search(r'[a-f0-9]{24,}|(?:^|[ ._-])(?:sk[-_]|gh[pousr]_|github_pat_|xox[a-z]-|AKIA|ASIA|eyJ)|^\w{8}-\w{4}-\w{4}-\w{4}-\w{12}$|^(?:auth|authorization|bearer|token|secret|password|api[-_]?key)$',name,re.I)

def clean_stat(st):
    return not (stat.S_ISLNK(st.st_mode) or getattr(st, 'st_file_attributes', 0) & REPARSE)

def local_path(p):
    p=Path(p)
    if not p.is_absolute() or '..' in p.parts or (os.name=='nt' and str(p).startswith('\\\\')):
        raise Skip()
    return p

@contextmanager
def directory(p):
    """Use no-follow directory descriptors on POSIX; reject every reparse ancestor on Windows."""
    p=local_path(p)
    if os.name=='nt':
        for comp in reversed((p,*p.parents)):
            st=os.lstat(comp)
            if not clean_stat(st) or not stat.S_ISDIR(st.st_mode):raise Skip()
        yield p
    else:
        flags=os.O_DIRECTORY|os.O_RDONLY|os.O_NOFOLLOW
        fd=os.open(p.anchor,flags)
        try:
            for name in p.parts[1:]:
                child=os.open(name,flags,dir_fd=fd)
                os.close(fd);fd=child
            yield fd
        finally:os.close(fd)

def stat_at(d,name):
    if isinstance(d,int):return os.stat(name,dir_fd=d,follow_symlinks=False)
    return os.lstat(d/name)

def marker(path):
    try:
        with directory(path.parent) as d:
            st=stat_at(d,path.name)
            return clean_stat(st) and stat.S_ISREG(st.st_mode)
    except (OSError,Skip):return False

def read_config(path):
    # This is the only source-file read, reachable solely with --mcp-configs.
    # Markers are NEVER opened. No tracebacks, paths, settings or values in output.
    with directory(path.parent) as d:
        before=stat_at(d,path.name)
        if not clean_stat(before) or not stat.S_ISREG(before.st_mode) or before.st_nlink!=1 or before.st_size>CONFIG_BYTES:raise Skip()
        flags=os.O_RDONLY|getattr(os,'O_BINARY',0)|getattr(os,'O_NOFOLLOW',0)|getattr(os,'O_NONBLOCK',0)
        fd=os.open(path.name,flags,dir_fd=d) if isinstance(d,int) else os.open(path,flags)
        with os.fdopen(fd,'rb') as f:
            st=os.fstat(f.fileno())
            if not clean_stat(st) or not os.path.samestat(st,before) or st.st_size>CONFIG_BYTES or not stat.S_ISREG(st.st_mode):raise Skip()
            b=f.read(CONFIG_BYTES+1)
        if len(b)>CONFIG_BYTES:raise Skip()
        return b.decode('utf-8-sig')

def no_duplicate(pairs):
    obj={}
    for k,v in pairs:
        if k in obj:raise Skip()
        obj[k]=v
    return obj

def appdirs(home,platform):
    if platform=='darwin':base=home/'Library'/'Application Support'
    elif platform=='win32':
        base=Path(os.environ.get('APPDATA') or home/'AppData'/'Roaming')
        # No redirected network/share profiles.
        if base!=home and home not in base.parents:base=home/'AppData'/'Roaming'
    else:base=home/'.config'
    return base/'Claude',base/'Code'/'User'

def weave(*groups):
    for row in zip_longest(*groups):
        for item in row:
            if item is not None:yield item

def inventory(home,platform,mcp_dir=None,configs=False,only=None):
    home=local_path(home)
    if home==Path(home.anchor):raise Skip()
    pools={s:{} for s in ('mcp_config','mcp_bundle','plugin_cache','skills_dir')}
    stats={'visited':0,'limited':False,'config_skipped':0}
    seen={k:0 for k in ('mcp','plugin','skill')}
    max_visit=BUDGET if only else BUDGET//3
    def add(name,kind,source):
        if not slug(name):return
        key=name.lower()
        if key not in pools[source] and len(pools[source])<LIMIT:
            pools[source][key]={'name':name,'kind':kind,'source':source}
        elif len(pools[source])>=LIMIT:stats['limited']=True
    def folders(path,kind,source,versions=False):
        if only and kind!=only:return []
        if len(pools[source])>=LIMIT or seen[kind]>=max_visit:stats['limited']=True;return []
        out=[]
        try:
            with directory(path) as d,os.scandir(d) as it:
                for i,e in enumerate(it):
                    if i>=PER_DIR or seen[kind]>=max_visit:stats['limited']=True;break
                    stats['visited']+=1;seen[kind]+=1
                    if versions:
                        if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._+-]{0,95}',e.name) or '..' in e.name:continue
                    elif not slug(e.name):continue
                    try:s=stat_at(d,e.name)
                    except OSError:continue
                    if clean_stat(s) and stat.S_ISDIR(s.st_mode):out.append(path/e.name)
        except (OSError,Skip):pass
        return sorted(out,key=lambda p:p.name.lower())
    claude,vscode=appdirs(home,platform)
    if configs and only in (None,'mcp'):
        # Never inspect the current workspace, environment values, server commands or endpoints.
        for path,key,is_toml in [(claude/'claude_desktop_config.json','mcpServers',False),(home/'.claude.json','mcpServers',False),
                                 (vscode/'mcp.json','servers',False),(home/'.cursor'/'mcp.json','mcpServers',False),
                                 (home/'.gemini'/'settings.json','mcpServers',False),(home/'.codex'/'config.toml','mcp_servers',True)]:
            try:
                if is_toml:
                    try:import tomllib
                    except ImportError:stats['config_skipped']+=1;continue
                raw=read_config(path)
                doc=tomllib.loads(raw) if is_toml else json.loads(raw,object_pairs_hook=no_duplicate)
                section=doc.get(key) if isinstance(doc,dict) else None
                if isinstance(section,dict):
                    for name in section:
                        if isinstance(section[name],dict):add(name,'mcp','mcp_config')
                        if len(pools['mcp_config'])>=LIMIT:stats['limited']=True;break
                del raw,doc,section
            except FileNotFoundError:pass
            except (OSError,ValueError,RecursionError,Skip):stats['config_skipped']+=1
    skills=[folders(home/vendor/'skills','skill','skills_dir') for vendor in ('.agents','.codex','.claude')]
    for path in weave(*skills):
        if len(pools['skills_dir'])>=LIMIT:stats['limited']=True;break
        if marker(path/'SKILL.md'):add(path.name,'skill','skills_dir')
    def plugin(p):
        return any(marker(p/f/'plugin.json') for f in ('.codex-plugin','.claude-plugin'))
    for vendor in ('.codex','.claude'):
        for v in folders(home/vendor/'plugins'/'cache','plugin','plugin_cache'):
            if plugin(v):add(v.name,'plugin','plugin_cache');continue
            for p in folders(v,'plugin','plugin_cache'):
                if plugin(p):add(v.name if re.fullmatch(r'v?\d+(?:[.\-]\w+)*',p.name) else p.name,'plugin','plugin_cache');continue
                for ver in folders(p,'plugin','plugin_cache',versions=True):
                    if plugin(ver):add(p.name,'plugin','plugin_cache');break
    bundles=[claude/'Claude Extensions']
    if mcp_dir:
        p=local_path(mcp_dir)
        if p in (home,Path(p.anchor)) or p.name.lower() not in BUNDLE_ROOTS:raise Skip()
        if p not in bundles:bundles.append(p)
    for folder in bundles:
        for p in folders(folder,'mcp','mcp_bundle'):
            if marker(p/'manifest.json') or marker(p/'server.json'):add(p.name,'mcp','mcp_bundle')
    # No large skill collection can crowd out MCP or plugins. Unused slots
    # automatically go to the remaining kinds. Config evidence wins duplicates.
    cfg=pools['mcp_config'];bundles=[v for k,v in pools['mcp_bundle'].items() if k not in cfg]
    mcp=list(weave(cfg.values(),bundles))
    candidates=list(weave(mcp,pools['plugin_cache'].values(),pools['skills_dir'].values()))
    if len(candidates)>LIMIT:stats['limited']=True
    return {'format':'dotos-inventory-v1','generated_at':datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z'),
            'items':sorted(candidates[:LIMIT],key=lambda x:(x['kind'],x['name'].lower()))},stats

def write_new(path,data):
    path=local_path(path)
    if not OUT.fullmatch(path.name):raise Skip()
    # New regular file only: refuse both existing files and links, never overwrite a config.
    flags=os.O_CREAT|os.O_EXCL|os.O_WRONLY|getattr(os,'O_NOFOLLOW',0)|getattr(os,'O_BINARY',0)
    with directory(path.parent) as parent:
        fd=os.open(path.name,flags,0o600,dir_fd=parent) if isinstance(parent,int) else os.open(path,flags,0o600)
        with os.fdopen(fd,'w',encoding='utf-8',newline='\n') as out:
            json.dump(data,out,ensure_ascii=False,indent=2);out.write('\n')

class Parser(argparse.ArgumentParser):
    def error(self,_):
        self.print_usage(sys.stderr);self.exit(2,'Invalid scan arguments. No inventory written.\n')
def main():
    if sys.version_info<(3,8):print('dotos scan requires Python 3.8+.',file=sys.stderr);return 1
    p=Parser(description='Local names only. Nothing is uploaded; existing output files are never overwritten.',allow_abbrev=False)
    p.add_argument('--output',required=True,help='New dotos-inventory.json (or dotos-inventory-<label>.json).')
    p.add_argument('--kind',choices=('skill','plugin','mcp'),help='Scan only this kind (default: balanced preview).')
    p.add_argument('--mcp-dir',help='Dedicated directory named mcp, mcp-bundles, mcp-servers or Claude Extensions.')
    p.add_argument('--mcp-configs',action='store_true',help='Explicit consent to parse only known MCP config files locally for top-level server names.')
    opts=p.parse_args()
    try:
        out=Path(os.path.abspath(opts.output))
        if not OUT.fullmatch(out.name) or (opts.kind in ('skill','plugin') and (opts.mcp_dir or opts.mcp_configs)):raise Skip()
        d,s=inventory(Path.home(),sys.platform,Path(os.path.abspath(opts.mcp_dir)) if opts.mcp_dir else None,opts.mcp_configs,opts.kind)
        write_new(out,d)
    except (OSError,ValueError,Skip):
        print('Scan not completed. Check the dedicated directory, output name/permissions, and that the output file is new.',file=sys.stderr);return 1
    print('Created local inventory: %d candidate(s). No upload, installation, access assignment or execution.'%len(d['items']))
    if s['limited']:print('Bounded scan: some entries were not examined.')
    if s['config_skipped']:print('One or more config files were skipped (unsupported format, size, permissions, or unavailable TOML parser).')
    return 0
if __name__=='__main__':
    sys.exit(main())
