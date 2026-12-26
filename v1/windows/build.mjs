import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const src=fileURLToPath(new URL('.',import.meta.url));
// Multi-size BGRA icon: folded paper and a check on the workbench's green tile.
function icon(){
  const sizes=[16,32,48,64,128],header=Buffer.alloc(6+16*sizes.length),parts=[header];
  header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  function pixel(x,y){
    if(Math.hypot(Math.max(0,Math.abs(x-32)-18),Math.max(0,Math.abs(y-32)-18))>13)return null;
    if(x<16||x>48||y<10||y>54||x-y>26)return [96,114,5];
    if(x>=35&&y<=23)return [201,229,152];
    if((x>=21&&x<=30&&Math.abs(x-y+12)<3.2)||(x>=28&&x<=44&&Math.abs(x+y-70)<3.2))return [96,114,5];
    return [251,255,249];
  }
  for(const [i,n] of sizes.entries()){
    const bmp=Buffer.alloc(40+n*n*4+4*Math.ceil(n/32)*n);
    bmp.writeUInt32LE(40);bmp.writeUInt32LE(n,4);bmp.writeUInt32LE(2*n,8);
    bmp.writeUInt16LE(1,12);bmp.writeUInt16LE(32,14);bmp.writeUInt32LE(n*n*4,20);
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const total=[0,0,0];let count=0;
      for(let a=.125;a<1;a+=.25)for(let b=.125;b<1;b+=.25){
        const color=pixel((x+a)*64/n,(y+b)*64/n);
        if(color){count++;for(let k=0;k<3;k++)total[k]+=color[k];}
      }
      const p=40+4*((n-1-y)*n+x);
      if(count)for(let k=0;k<3;k++)bmp[p+k]=Math.round(total[k]/count);
      bmp[p+3]=Math.round(255*count/16);
    }
    const j=6+16*i;header[j]=n;header[j+1]=n;
    header.writeUInt16LE(1,j+4);header.writeUInt16LE(32,j+6);
    header.writeUInt32LE(bmp.length,j+8);header.writeUInt32LE(offset,j+12);
    offset+=bmp.length;parts.push(bmp);
  }
  return Buffer.concat(parts);
}

export function buildLauncher(dest,staging,version){
  const csc=join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  if(!existsSync(csc))throw Error('需要 Windows x64 自带的 .NET Framework 4.8 编译器');
  if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('版本格式无效');
  const files=readdirSync(dest,{recursive:true,withFileTypes:true}).filter(x=>x.isFile()).map(x=>relative(dest,join(x.parentPath,x.name)));
  const list=files.filter(f=>/^(app|runtime)[\\/]/.test(f)).sort();
  if(!list.includes('runtime\\node.exe')||!list.includes('app\\desktop.mjs'))throw Error('缺少便携运行时');
  writeFileSync(join(staging,'bundle.txt'),list.map(f=>createHash('sha256').update(readFileSync(join(dest,f))).digest('hex')+' '+f).join('\n'));
  writeFileSync(join(staging,'logo.ico'),icon());
  writeFileSync(join(staging,'Version.cs'),`using System.Reflection;
[assembly: AssemblyTitle("知卷 · 本机控制台")]
[assembly: AssemblyProduct("知卷")]
[assembly: AssemblyDescription("高中数学试卷批阅工作台")]
[assembly: AssemblyVersion("${version}.0")]
[assembly: AssemblyFileVersion("${version}.0")]`);
  execFileSync(csc,['/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+',
    '/reference:System.Drawing.dll,System.Windows.Forms.dll,System.Web.Extensions.dll',
    '/win32icon:logo.ico','/win32manifest:'+join(src,'launcher.manifest'),'/resource:bundle.txt,bundle',
    '/out:'+resolve(dest,'知卷.exe'),'Version.cs',...['Host','Dashboard','Actions'].map(n=>join(src,n+'.cs'))],
    {cwd:staging,windowsHide:true,stdio:'inherit'});
}
