import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {buildStudy,lockStudy} from '../evaluation/study-data.mjs';
import {plan} from '../evaluation/experiments.mjs';
import {reportStudy,loadRun} from '../evaluation/study-report.mjs';
import {saveReport} from '../evaluation/study-markdown.mjs';

try {
  const {values}=parseArgs({options:{freeze:{type:'boolean'},replay:{type:'boolean'}}});
  const root=fileURLToPath(new URL('../../output/study-C/',import.meta.url));
  const samples=buildStudy();
  const lock=lockStudy(samples,new URL('../data/study-C.lock.json',import.meta.url),values.freeze);
  const run=values.replay?loadRun(join(root,'live'),lock,plan(samples,lock)):undefined;
  const report=reportStudy(samples,lock,run);
  console.log(saveReport(root,report));
  const {local,model,exceptionStats}=report;
  console.log('固定判定',local.all.rightStats,'异常差异',exceptionStats.failures);
  if(model)console.log('冻结集按点',model.grading.bySplit.blind.all.rightStats,'模型实扣（元）',model.usage.charged);
  if(local.all.rightStats.failures||exceptionStats.failures||model && (model.usage.pending||model.requests.length!==model.planned))process.exitCode=1;
} catch(error) {
  console.error(error.message); process.exitCode=2;
}
