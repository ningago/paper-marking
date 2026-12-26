import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {originals} from '../evaluation/originals.mjs';
import {audit,buildStudy,manifest,lockStudy} from '../evaluation/study-data.mjs';
import {plan,material,decode,pointRepeats} from '../evaluation/experiments.mjs';
import {pair,repeats,gate,reportStudy} from '../evaluation/study-report.mjs';
import {render} from '../evaluation/study-markdown.mjs';

// Synthetic test doubles for the private loader only. No real paper, key file, network or stored campaign needed.
function fixture() {
  const paper={id:'fixture',title:'测试题组',questions:[]};
  const data=[];
  for(const [kind,quota] of Object.entries({written:[5,4,5],fill:[3,2,2],single:[2,1,2],multi:[1,1,2]})) {
    for(const [i,split] of ['dev','calibration','blind'].entries()) for(let j=0;j<quota[i];j++) {
      const n=data.length+1;
      const source={n,max:5};
      const row=[split,'测试',`测试输入${n}`];
      if(kind==='written') row.push(...originals[n%10].slice(3));
      if(kind==='fill')row.push('方法',['3','6/2','-3','未填结果']);
      if(kind==='single'){source.answer='B';row.push('方法',['B','C','A','BC']);}
      if(kind==='multi'){
        Object.assign(source,{answer:'BD',multi:true,partial:i===2?null:2});row.push('方法',['DB','B','AB','A']);
      }
      data.push({paper:paper.id,n,kind,row});paper.questions.push(source);
    }
  }
  return buildStudy(data,{scope:'national-math',papers:[paper]});
}

test('1.1-C 按母题划分，锁定规则、文本、标注和证据，拒绝改写及跨组',t=>{
  const rows=fixture();
  const tmp=mkdtempSync(join(tmpdir(),'study-'));
  t.after(()=>rmSync(tmp,{recursive:true,force:true}));
  const file=join(tmp,'lock.json');
  const lock=lockStudy(rows,file,true);
  assert.deepEqual(lock.summary.counts,{dev:[15,4,3,3],calibration:[6,2,1,1],blind:[9,2,2,2]});
  assert.equal(lock.summary.observed,120);
  assert.throws(()=>lockStudy(rows,file,true),/EEXIST/);
  const blind=rows.find(s=>s.split==='blind');
  blind.unit.judgment.paths[0].marks[0].reason='更换标注';
  assert.throws(()=>lockStudy(rows,file),/冻结集/);
  blind.split='dev';assert.throws(()=>audit(rows),/跨组/);
  assert.throws(()=>audit([...fixture(),rows[0]]),/重复/);
});

test('1.1-C 模型输入隔离标准分、判定、题源和分组，重复实验复用完全相同的消息',()=>{
  const rows=fixture(),jobs=plan(rows,manifest(rows));
  const select=(arm,n=1)=>jobs.filter(j=>j.arm===arm && j.repeat===n);
  assert.equal(new Set(jobs.map(j=>j.key)).size,jobs.length);
  assert.equal(new Set(select('direct').flatMap(j=>j.ids)).size,250);
  assert.equal(new Set(select('points').flatMap(j=>j.ids)).size,120);
  for(const job of jobs) {
    assert.doesNotMatch(JSON.stringify(job.messages),/expected|judgment|firstError":"[ABC]|teacher|split|origin|rights|易错标签|模拟作答编号/);
    assert.equal(new Set(job.ids.map(id=>id.split('-')[0])).size,job.ids.length);
  }
  for(const job of select('direct',3)) {
    for(const n of [1,2]) assert.deepEqual(job.messages,select('direct',n).find(j=>j.ids[0]===job.ids[0]).messages);
  }
  const s=rows[0];
  const own={...s,methods:['同题秘密']};
  const blind={...s,split:'blind',group:'other',methods:['冻结标签']};
  const dev={...s,group:'distinct',methods:['公开方法']};
  assert.deepEqual(material(s,'hint',[own,blind,dev]).同考点方法,['公开方法']);
  assert.equal(material(s,'key',rows).细则,undefined);
  assert.deepEqual(material(s,'points',rows),material(s,'direct',rows));
});

test('1.1-C 按点响应必须独立提供合法行引用，忽略模型分数，漏题不会被参考标注填充',()=>{
  const rows=fixture();
  const job={arm:'points',ids:['Q01-1','Q01-2']};
  const response={k:1,score:0,marks:[['A','full',[1],'正确分解'],['B','full',[1],'两个实根']]};
  assert.equal(decode(job,[response],rows)['Q01-1'].score,4);
  assert.equal(decode(job,[response],rows)['Q01-2'],undefined);
  assert.deepEqual(decode(job,[response,response],rows),{});
  response.marks[0][2]=[6];assert.equal(decode(job,[response],rows)['Q01-1'].error,'INVALID');
  response.marks[0][2]=[];assert.equal(decode(job,[response],rows)['Q01-1'].error,'EVIDENCE');
  response.marks[0][1]='bad';assert.equal(decode(job,[response],rows)['Q01-1'].error,'UNKNOWN_LEVEL');
});

test('1.1-C 配对保留单侧出分、危险零分、缺失和偏差方向，失败不能算作重复一致',()=>{
  const values=[[5,3,5],[4,4,null],[1,null,1],[3,null,null],[null,0,null]];
  const rows=values.map(([score,a,b],i)=>({id:String(i),group:'g',max:5,expected:{score},a:{score:a,errors:[]},b:{score:b,errors:[]}}));
  const p=pair(rows,'a','b');
  assert.equal(p.common,1);assert.deepEqual(p.leftOnly,['1']);assert.deepEqual(p.rightOnly,['2']);assert.deepEqual(p.neither,['3']);
  assert.equal(p.leftStats.unsafe,1);assert.equal(p.leftStats.severe,1);assert.equal(p.meanErrorDelta,-0.4);
  assert.equal(p.rightStats.scored,2);assert.equal(p.rightStats.expectedScores,4);
  assert.equal(gate(p.rightStats,null,{unsafe:0}).decision,'待核');
  const t=repeats([{id:'x'},{id:'y',a:{score:null},b:{score:null},c:{score:null}}],['a','b','c']);
  assert.equal(t.consistent,1);assert.equal(t.allHeld,1);
});

test('1.1-C 重放稳定，异常不混入覆盖分母，缺模型输出与账单重复显式报错',()=>{
  const rows=fixture(),lock=manifest(rows);
  const local=reportStudy(rows,lock);
  assert.equal(local.exceptionStats.samples,4);assert.equal(local.local.all.rightStats.failures,0);
  assert.equal(local.local.bySplit.blind.all.rightStats.samples,75);
  assert.equal(local.local.byOrigin.national.rightStats.samples,150);
  assert.equal(local.offlineRepeat.consistent,10);
  assert.equal(render(local),render(reportStudy(rows,lock)));
  const run={campaign:{model:'test',basis:'未计费',limitFen:0},bills:[],records:[]};
  const replay=reportStudy(rows,lock,run);
  assert.equal(replay.model.grading.all.leftStats.missingOrInvalid,250);
  assert.equal(replay.model.grading.all.rightStats.missingOrInvalid,120);
  assert.equal(replay.model.repeat.consistent,0);
  assert.match(render(replay),/冻结集按题型/);
  const key=plan(rows,lock)[0].key;
  run.bills=[{keys:[key],fen:1,amount:0.001},{keys:[key],fen:1,amount:0.001}];
  assert.throws(()=>reportStudy(rows,lock,run),/重复/);
});

test('1.1-C 补测复用开发集的相同批次，核销和重复实验统计互相独立',()=>{
  const samples=fixture(),lock=manifest(samples),jobs=plan(samples,lock);
  const extra=pointRepeats(jobs);
  assert.equal(extra.length,4);
  for(const job of extra) {
    const original=jobs.find(j=>j.arm==='points' && j.ids[0]===job.ids[0]);
    assert.equal(job.split,'dev');assert.notEqual(job.key,original.key);
    assert.deepEqual(job.messages,original.messages);
  }
  const run={supplement:true,campaign:{model:'test',basis:'测试',limitFen:1000},
    records:extra.map(({messages,...job})=>({...job,ms:2,output:5,input:20,raw:[]})),
    bills:extra.map(j=>({keys:[j.key],amount:0.001,fen:1}))};
  const r=reportStudy(samples,lock,run);
  assert.equal(r.model.usage.charged,0.004);assert.equal(r.model.usage.ledgerFen,4);
  assert.equal(r.model.usage.byArm.repeatPoints.requests,4);
  assert.equal(r.model.pointRepeat.count,10);assert.equal(r.model.pointRepeat.consistent,0);
  assert.doesNotMatch(render(r),/undefined|NaN/);
  run.records[0].ids=['Q01-2'];assert.throws(()=>reportStudy(samples,lock,run),/样本顺序/);
});
