import {mkdtempSync,readFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const root=fileURLToPath(new URL('../',import.meta.url));
const {version}=JSON.parse(readFileSync(join(root,'package.json')));
const name='Zhijuan-'+version+'-win-x64';
const zip=resolve(root,'../output',name+'.zip');
const temp=mkdtempSync(resolve(root,'../tmp/控制台 测试-'));
const dir=join(temp,name);
assert.equal(createHash('sha256').update(readFileSync(zip)).digest('hex'),readFileSync(zip+'.sha256','utf8').split(' ')[0]);
execFileSync('tar.exe',['-xf',zip,'-C',temp],{windowsHide:true});
assert(existsSync(join(dir,'知卷.exe'))&&!existsSync(join(dir,'data'))&&!existsSync(join(dir,'.env')));
const csc=join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
execFileSync(csc,['/nologo','/codepage:65001','/platform:x64','/r:System.Drawing.dll,System.Windows.Forms.dll,System.Core.dll',
  '/out:smoke.exe',join(root,'windows/Smoke.cs')],{cwd:dir,stdio:'inherit',windowsHide:true});
const env={...process.env,PORT:'0',PM_OPEN:'0',PATH:process.env.SystemRoot+'\\System32'};
for(const k of ['ADMIN_PASSWORD','HOST','PUBLIC_ORIGIN','MARK_KEY','MARK_MODEL','MARK_URL','GPT_CONFIG','NODE_OPTIONS'])delete env[k];
execFileSync(join(dir,'smoke.exe'),[],{cwd:dir,env,stdio:'inherit',windowsHide:true,timeout:60000});
console.log('Windows UI screenshot:',join(dir,'home.png'));
