// User-invoked key creation only. No network, key output, replacement or reset.
import {mkdirSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {externalKeyPath,roles} from './mcp.mjs';
if(process.argv.length!==2)throw Error('This command takes no arguments; never put a key on the command line.');
const directory=resolve(process.env.DOTOS_DATA_DIR||join(homedir(),'.dotos','data'));
const team=process.env.DOTOS_MCP_MODE==='team',role=process.env.DOTOS_MCP_ROLE;
if(team&&!roles.has(role))throw Error('Choose exactly one valid role for the team key.');
const filename=externalKeyPath(process.env.DOTOS_MCP_TOKEN_FILE??join(directory,'mcp',team?'team-'+role+'.json':'read-only.key'));
process.umask(0o077);
mkdirSync(dirname(filename),{recursive:true,mode:0o700});
try {
  const token=randomBytes(32).toString('hex');
  const contents=team?JSON.stringify({version:1,mode:'team',role,token}):token;
  writeFileSync(filename,contents+'\n',{mode:0o600,flag:'wx'});
  console.log('Created a private local MCP key file (no value shown): '+filename);
} catch(e) {
  if(e.code!=='EEXIST')throw e;
  console.error('Key already exists; it was not overwritten.');process.exitCode=1;
}
