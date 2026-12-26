import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {validMax,validScore} from '../scoring/common.mjs';
import {requireThat as check} from '../store.mjs';

// Compare saved, paired observations only. No model, credentials or local database needed.
export function compareLibrary(samples){
  check(Array.isArray(samples)&&samples.length,'请提供同题四组对照记录');
  const ids=new Set(),groups={};
  for(const arm of ['A','B','C','D']){
    let graded=0,absolute=0,severe=0,choices=0,correct=0;
    const measures={yuan:[],tokens:[],ms:[]};
    for(const x of samples){
      if(arm==='A'){
        check(typeof x?.id==='string'&&x.id.trim()&&!ids.has(x.id)&&validMax(x.max)&&validScore(x.expected)&&x.expected<=x.max,'样本重复或人工分数无效');
        ids.add(x.id);
      }
      const row=x[arm];
      check(row&&(row.score===null||validScore(row.score)&&row.score<=x.max),'四组必须完整，未判项须明确填 null');
      if(x.choice===true)choices++;
      if(row.score!==null){
        const error=Math.abs(x.expected-row.score);
        graded++;absolute+=error;
        if(error>=0.3*x.max)severe++;
        if(x.choice===true&&error===0)correct++;
      }
      for(const [k,values] of Object.entries(measures))if(row[k]!=null){
        check(Number.isFinite(row[k])&&row[k]>=0,'无效用量或费用');
        values.push(row[k]);
      }
    }
    const count=samples.length;
    groups[arm]={count,graded,coverage:graded/count,mae:graded?absolute/graded:null,severeRate:graded?severe/graded:null,
      choiceAccuracy:choices?correct/choices:null,choices,pending:count-graded,
      ...Object.fromEntries(Object.entries(measures).map(([k,v])=>[k,{known:v.length,mean:v.length?v.reduce((n,x)=>n+x,0)/v.length:null}]))};
  }
  return groups;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(!process.argv[2])throw Error('请指定离线配对记录 JSON 文件');
  const data=JSON.parse(readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
  console.log(JSON.stringify(compareLibrary(data),null,2));
}
