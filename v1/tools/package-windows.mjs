import {buildLauncher} from '../windows/build.mjs';
import {cpSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,existsSync,renameSync,readdirSync,lstatSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url));
const info=JSON.parse(readFileSync(join(root,'package.json')));
const output=resolve(root,'../output'),temp=resolve(root,'../tmp');
const name='Zhijuan-'+info.version+'-win-x64';
if(process.platform!=='win32'||process.arch!=='x64'||process.version!=='v24.24.0')throw Error('打包请使用官方 Windows x64 Node.js 24.24.0');
const license=readFileSync(process.argv[2]||join(temp,'node-24-license.txt'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
if(hash(license)!=='0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b')throw Error('Node.js LICENSE 与发行版本不符');
mkdirSync(output,{recursive:true});mkdirSync(temp,{recursive:true});
const staging=mkdtempSync(join(temp,'portable-')),dest=join(staging,name);
mkdirSync(join(dest,'runtime'),{recursive:true});
cpSync(process.execPath,join(dest,'runtime/node.exe'));
writeFileSync(join(dest,'runtime/LICENSE.txt'),license);
const files=[
  'package.json','desktop.mjs','tools/admin.mjs',
  ...'accounts batch-input batches config cost-schema costs deploy-schema deployment knowledge layout-examples layout library-admin model-catalog model-checks model-manager model-schema model-transport model pilot pricing review review-inbox schema server store'.split(' ').map(n=>n+'.mjs'),
  ...'batch common index judge objective pipeline rubric'.split(' ').map(n=>'scoring/'+n+'.mjs'),
  ...'annotations batch evaluate experiments legacy originals problems study-data'.split(' ').map(n=>'evaluation/'+n+'.mjs'),
  'evaluation/print-1.jpg','evaluation/print-2.jpg',
  ...'index.html accounts.css accounts.js app.js batch.js costs.js deployment.css deployment.js example.js layout-view.js libraries.js manual.js models.css models.js pilot.js regions.js review-state.js review-inbox.js review.css review.js style.css'.split(' ').map(n=>'public/'+n),
  ...'LICENSE dist/katex.min.css dist/katex.min.js dist/fonts'.split(' ').map(n=>'node_modules/katex/'+n),
  ...'LICENSE build/pdf.min.mjs build/pdf.worker.min.mjs build/pdf.renderer.min.mjs cmaps standard_fonts wasm iccs'.split(' ').map(n=>'node_modules/pdfjs-dist/'+n)
];
for(const [pkg,version] of Object.entries(info.dependencies)){
  const meta=JSON.parse(readFileSync(join(root,'node_modules',pkg,'package.json')));
  if(meta.version!==version)throw Error(pkg+' 依赖版本不符，请运行 npm ci');
}
for(const file of files)cpSync(join(root,file),join(dest,'app',file),{recursive:true,filter:src=>{
  if(lstatSync(src).isSymbolicLink())throw Error('打包路径不能含软链接');
  return true;
}});
cpSync(join(root,'PORTABLE.md'),join(dest,'使用说明.txt'));
buildLauncher(dest,staging,info.version);
const paths=readdirSync(dest,{recursive:true});
if(paths.some(f=>/(^|[\\/])(\.env.*|apikey|docs|data|tmp|output|secrets|\.git)([\\/]|$)|\.sqlite|\.key$|\.pdf$|\.docx?$|\.(cmd|bat|ps1)$/i.test(f)))throw Error('安装包包含非发行数据');
const archive=join(staging,name+'.zip');
execFileSync('tar.exe',['-a','-cf',archive,'--options','zip:hdrcharset=UTF-8','-C',staging,name]);
const target=join(output,name+'.zip');
if(existsSync(target)&&!process.argv.includes('--replace'))throw Error('发行包已存在。明确使用 --replace 后可更新同名包');
renameSync(archive,target);
writeFileSync(target+'.sha256',hash(readFileSync(target))+'  '+name+'.zip\n');
console.log(target,paths.length+' entries');
