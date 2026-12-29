#!/usr/bin/env python3
"""Synthetic-only test, no host discovery, permissions changes or network requests."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest.mock import patch
from types import SimpleNamespace
import stat

repo=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('fixture_inventory', repo/'cli/inventory.py')
scan=importlib.util.module_from_spec(spec);spec.loader.exec_module(scan)
def file(path,data='not a manifest value — should never be read'):
    path.parent.mkdir(parents=True,exist_ok=True);path.write_text(data,encoding='utf-8');return path
def rows(obj):
    assert set(obj)=={'format','generated_at','items'} and obj['format']=='dotos-inventory-v1'
    assert all(set(x)=={'name','kind','source'} for x in obj['items'])
    return {(x['name'],x['kind'],x['source']) for x in obj['items']}
def run():
    assert not scan.clean_stat(SimpleNamespace(st_mode=stat.S_IFDIR,st_file_attributes=scan.REPARSE))
    assert not scan.slug('plugin-'+'e'*24) and not scan.slug('mock.ghp_SYNTHETIC')
    assert not scan.slug('00000000-0000-0000-0000-000000000000') and not scan.slug('𐐀'*33)
    with tempfile.TemporaryDirectory(prefix='dotos-inventory-fixture-') as td:
        base=Path(td).resolve();home=base/'synthetic home';other=base/'other';other.mkdir();home.mkdir()
        # Includes ordinary markers with invalid bodies: recognition needs only their type/name.
        f=file(home/'.agents/skills/layout/SKILL.md');file(home/'.codex/skills/layout/SKILL.md')
        file(home/'.claude/skills/Рабочая карта/SKILL.md');file(home/'unrelated/a/SKILL.md')
        file(home/'.codex/plugins/cache/vendor/sketch'/('f'*40)/'.codex-plugin/plugin.json')
        file(home/'.claude/plugins/cache/vendor/listen/v1.3/.claude-plugin/plugin.json')
        file(home/'Library/Application Support/Claude/Claude Extensions/local.bridge/manifest.json')
        file(home/'AppData/Roaming/Claude/Claude Extensions/local.bridge/manifest.json')
        folder=base/'mcp-bundles';file(folder/'alpha'/'server.json')
        file(home/'.agents/skills/sk-should-not-leak/SKILL.md')
        file(other/'outsider'/'SKILL.md')
        if os.name!='nt':
            (home/'.agents/skills/link').symlink_to(other/'outsider',target_is_directory=True)
            (home/'.codex/skills/linkedmarker').mkdir()
            (home/'.codex/skills/linkedmarker/SKILL.md').symlink_to(f)
        file(home/'.claude.json',json.dumps({'mcpServers':{'real-service':{'command':'PRIVATE_FIXTURE_HIDDEN','env':{'DUMMY':'PRIVATE_ENV_FIXTURE'}},'nested.malformed':7,'token':{}},'projects':{'mcpServers':{'wrong-nested':{}}}}))
        file(home/'.gemini/settings.json',json.dumps({'mcpServers':{'gemini-only':{'type':'fixture'}}}))
        file(home/'.cursor/mcp.json','{"mcpServers":{"duplicate":{},"duplicate":{}}}')
        file(home/'Library/Application Support/Code/User/mcp.json',json.dumps({'servers':{'vscode-only':{}},'mcpServers':{'wrong-vscode-key':{}}}))
        file(home/'AppData/Roaming/Code/User/mcp.json',json.dumps({'servers':{'vscode-only':{}}}))
        file(home/'.codex/config.toml',"""comment = \"\"\"text
[mcp_servers.fake-in-string]
\"\"\"
# [mcp_servers.fake-comment]
[mcp_servers.\"toml-only\"]
command = \"PRIVATE_CONFIG_FIXTURE\"
""")
        file(home/'Library/Application Support/Claude/claude_desktop_config.json','{'+' '*(scan.CONFIG_BYTES+1))
        if os.name!='nt':
            (home/'.config/Code/User').mkdir(parents=True)
            (home/'.config/Code/User/mcp.json').symlink_to(home/'.claude.json')
        for platform in ('darwin','win32'):
            with patch.dict(os.environ,{'APPDATA':str(home/'AppData/Roaming')}):
                with patch.object(scan,'read_config',side_effect=AssertionError('default scan attempted config read')):
                    base_items=rows(scan.inventory(home,platform,folder,False)[0])
                expected={('layout','skill','skills_dir'),('Рабочая карта','skill','skills_dir'),('sketch','plugin','plugin_cache'),('listen','plugin','plugin_cache'),('local.bridge','mcp','mcp_bundle'),('alpha','mcp','mcp_bundle')}
                assert base_items==expected, 'unexpected marker names'
                inv,_=scan.inventory(home,platform,folder,True);configured=rows(inv)
                expected|={('real-service','mcp','mcp_config'),('gemini-only','mcp','mcp_config'),('vscode-only','mcp','mcp_config')}
                if sys.version_info>=(3,11):expected.add(('toml-only','mcp','mcp_config'))
                assert configured==expected,'unexpected direct config key'
                exported=json.dumps(inv,ensure_ascii=False)
                assert 'PRIVATE' not in exported and str(home) not in exported and 'command' not in exported
        if os.name!='nt':
            home_cli=dict(os.environ,HOME=str(home),SHELL='/bin/sh',APPDATA=str(home/'AppData/Roaming'),PYTHONDONTWRITEBYTECODE='1')
            subprocess.run(['sh',str(repo/'install.sh')],cwd=other,env=home_cli,check=True,stdout=subprocess.DEVNULL)
            exe=home/'.local/share/dotos/bin/dotos'
            def cli(*args):return subprocess.run([str(exe),'scan',*args],cwd=other,env=home_cli,capture_output=True,text=True)
            r=cli('--output','dotos-inventory.json','--mcp-dir',str(folder));assert r.returncode==0,r.stderr
            obj=json.loads((other/'dotos-inventory.json').read_text());assert ('alpha','mcp','mcp_bundle') in rows(obj)
            assert not any(x['source']=='mcp_config' for x in obj['items'])
            assert cli('--output','dotos-inventory.json','--mcp-configs').returncode!=0
            assert cli('--output','dotos-inventory-consent.json','--mcp-configs').returncode==0
            assert ('real-service','mcp','mcp_config') in rows(json.loads((other/'dotos-inventory-consent.json').read_text()))
            assert cli('--output','settings.json').returncode!=0
            assert cli('--output','dotos-inventory-x.json','--mcp-dir',str(home)).returncode!=0
        for i in range(120):file(home/'.agents/skills'/('item-%03d'%i)/'SKILL.md')
        big,stats=scan.inventory(home,'darwin',folder,False);assert len(big['items'])==100 and stats['limited']
        assert ('sketch','plugin','plugin_cache') in rows(big) and ('alpha','mcp','mcp_bundle') in rows(big)
        limited,_=scan.inventory(home,'darwin',folder,True,'mcp');assert all(v['kind']=='mcp' for v in limited['items'])
        if os.name!='nt':
            assert cli('--kind','plugin','--output','dotos-inventory-plugins.json').returncode==0
            assert rows(json.loads((other/'dotos-inventory-plugins.json').read_text()))=={('listen','plugin','plugin_cache'),('sketch','plugin','plugin_cache')}

    print('PASS: synthetic marker/config trees; direct names only, opt-in and limits, links/reparse policy, new public JSON only. POSIX entry point tested when supported; no real home or network.')
if __name__=='__main__':run()
