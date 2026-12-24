// Offline accounting primitive for a future math-only calibration runner. No network access.
import {DatabaseSync} from 'node:sqlite';
import {requireThat} from './store.mjs';
export const ceilingFen=10000;
export const stages=Object.freeze({read:1500,rubric:2500,blind:3500,recheck:1500,reserve:1000});
export function trainingBudget(path){
  const db=new DatabaseSync(path);db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS training(rid TEXT PRIMARY KEY,stage TEXT NOT NULL,held INTEGER NOT NULL CHECK(held>0),actual INTEGER CHECK(actual>=0));`);
  const used=(stage=null)=>db.prepare('SELECT COALESCE(sum(COALESCE(actual,held)),0) AS total FROM training WHERE ? IS NULL OR stage=?').get(stage,stage).total;
  const blocked=()=>!!db.prepare('SELECT 1 FROM training WHERE actual>held LIMIT 1').get();
  function tx(fn){db.exec('BEGIN IMMEDIATE');try{fn();db.exec('COMMIT');}catch(err){db.exec('ROLLBACK');throw err;}}
  return {used,blocked,close:()=>db.close(),
    reserve({subject,rid,stage,worstFen}){tx(()=>{
      requireThat(subject==='math'&&typeof rid==='string'&&rid.length>0&&typeof stage==='string'&&Object.hasOwn(stages,stage),'仅可为数学校准任务预留预算');
      requireThat(Number.isSafeInteger(worstFen)&&worstFen>0&&!blocked(),'缺少费用上界或预算锁定');
      requireThat(used()+worstFen<=ceilingFen&&used(stage)+worstFen<=stages[stage],'超出训练预算');
      db.prepare('INSERT INTO training(rid,stage,held) VALUES(?,?,?)').run(rid,stage,worstFen);
    });},
    settle(rid,actualFen){tx(()=>{
      requireThat(Number.isSafeInteger(actualFen)&&actualFen>=0,'无有效账单，请保留预占');
      requireThat(db.prepare('UPDATE training SET actual=? WHERE rid=? AND actual IS NULL').run(actualFen,rid).changes,'未预留或已结算');
    });}
  };
}
