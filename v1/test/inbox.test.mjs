import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {store} from '../store.mjs';
import {reviewInbox} from '../review-inbox.mjs';
import {selectAddress} from '../model-transport.mjs';
import {setup,makeDir,pass,base,classic,details,reply,result} from './model-fixture.mjs';

test('1.3.7 代理兼容仅对明确授权的同源 443 和纯虚拟地址生效',()=>{
  const origin='https://api.example.test',fake=['198.18.0.3','198.19.255.7'];
  assert.equal(selectAddress(fake,origin,origin),fake[0]);
  assert.equal(selectAddress(['1.1.1.1'],origin,origin),'1.1.1.1');
  assert.equal(selectAddress(['1.1.1.1'],origin,null),'1.1.1.1');
  for(const [ips,host,allowed,kind] of [
    [fake,origin,null,'proxy'],[fake,origin,'https://other.test','proxy'],
    [fake,origin+':8443',origin+':8443','proxy'],[[],origin,origin,'dns'],
    [[...fake,'1.1.1.1'],origin,origin,'address'],[['192.168.1.1'],origin,origin,'address'],
    [[...fake,'127.0.0.1'],origin,origin,'address'],[['169.254.1.1'],origin,origin,'address']
  ])assert.throws(()=>selectAddress(ips,host,allowed),{kind});
});

test('1.3.7 服务商网络开关按管理员授权保存，连接检查不发密钥或模型内容，不改模型版本',async t=>{
  const {admin,client,pid,calls}=await setup(t,()=>new Response(null,{status:401}));
  const path='providers/'+pid+'/',b={url:details.url,fakeIP:true};
  const before=(await admin('models')).models[0].version;
  const second=client();
  await second('signup',{name:'learner',password:pass});
  await second(base+path+'network',b,403);await second(base+path+'probe',b,403);
  await admin(path+'network',{...b,url:details.list},409);
  await admin(path+'network',b);
  const after=await admin('models');
  assert.equal(after.providers[0].fakeIP,true);assert.equal(after.models[0].version,before);
  assert.equal(calls.length,0);
  assert.equal((await admin(path+'probe',b)).status,401);
  assert.deepEqual(calls,[{url:details.list,key:undefined,body:undefined}]);
  assert.equal((await admin('model-usage')).recent.length,0);
  await admin('providers/'+pid,{...details,url:'https://other.test/chat',list:''},200,'PATCH');
  assert(!((await admin('models')).providers[0].fakeIP));
  await admin(path+'probe',b,409);
});

const pending={id:'18(1)',page:1,score:null,max:5,evidence:'x > 1',reason:'区间不清'};
test('1.3.7 真实报告待核、筛选、账号隔离、保存与恢复、个人导出、删除均不额外扣点或调用模型',async t=>{
  const {api,client,offer,calls}=await setup(t,()=>reply({items:[...result.items,{...pending,id:'2',score:0},pending],tips:[]}));
  const job=classic(),rid=job.rid;
  await api('mark',{...job,consent:(await offer()).consent});
  const before=(await api('me')).user.balance;
  const row=await api('review-items?q=18');
  assert.equal(row.pending,1);assert.equal(row.items[0].pos,2);assert.equal(row.items[0].label,pending.id);
  assert.equal((await api('review-items?q=模拟')).pending,1);
  assert.equal((await api('review-items?q=不存在')).pending,0);
  assert.equal((await api('me')).pending,1);
  const b={rid,pos:2,revision:0,note:'核对手稿',done:true};
  const other=client();await other('signup',{name:'student',password:pass});
  assert.equal((await other('review-items')).pending,0);
  await other('review-items',b,404);
  await api('review-items',{...b,pos:1},404);
  await api('review-items',b);await api('review-items',b,409);
  assert.equal((await api('review-items')).items.length,0);
  assert.equal((await api('review-items?done=1')).items[0].note,b.note);
  const report=await api('report?rid='+rid);
  assert.equal(report.result.items[2].score,null);assert.equal(report.review.reviewed,1);
  assert.equal((await api('v1/user/export',{password:pass})).reviews[0].note,b.note);
  await api('review-items',{...b,revision:1,done:false});
  assert.equal((await api('me')).pending,1);
  await api('delete',{rid});
  assert.equal((await api('me')).pending,0);
  assert.equal((await api('v1/user/export',{password:pass})).reviews.length,0);
  assert.equal((await api('me')).user.balance,before);assert.equal(calls.length,1);
});

test('1.3.7 旧库回填所有历史、隔离练习及技术失败、分页与重启，仅保留最新完成修订',t=>{
  const dir=makeDir(t),path=join(dir,'paper.sqlite');
  store(path,pass).close();
  const old=new DatabaseSync(path);
  old.exec('DROP TRIGGER review_insert; DROP TRIGGER review_update; DROP VIEW current_reviews; DROP TABLE review_items; DELETE FROM schema_migrations WHERE version=137');
  const add=old.prepare("INSERT INTO jobs VALUES(1,?,?,?,0,'done',?,?)");
  add.run('first','detail','旧试卷',1,JSON.stringify({items:[pending]}));
  for(let i=0;i<101;i++)add.run('demo'+i,'review','练习',i+3,JSON.stringify({items:[pending]}));
  const saved={input:{secret:'hidden'},report:{items:[pending,{...pending,id:'3',failure:'中断'}],batch:{}}};
  add.run('original','quick','模拟',2,JSON.stringify(saved));
  add.run('choice','local','选择',3,JSON.stringify({report:{items:Array.from({length:13},(_,i)=>({...pending,id:String(i)}))}}));
  old.exec("INSERT INTO batches VALUES(1,'original','original',NULL,NULL)");old.close();
  let db=store(path,pass);
  try{
    assert(readdirSync(join(dir,'backups')).some(n=>n.includes('pre137')));
    let inbox=reviewInbox(db.storage);
    const list=q=>inbox.list(1,new URLSearchParams(q));
    assert.equal(list('').pending,15);assert.equal(list('').items.length,12);assert.equal(list('page=2').items.length,3);
    assert.equal(list('rid=first').pending,1);assert(!JSON.stringify(list('rid=original')).includes('hidden'));
    const note={rid:'first',pos:0,revision:0,done:true,note:'旧版'};
    inbox.save(1,note);
    db.close();db=store(path,pass);inbox=reviewInbox(db.storage);
    assert.equal(list('done=1').items[0].note,note.note);
    db.storage.run("INSERT INTO batches VALUES(1,'new','original','original',NULL)");
    db.storage.run("INSERT INTO jobs VALUES(1,'new','quick','新版',0,'grading',99,NULL)");
    assert.equal(list('rid=original').pending,1);
    db.storage.run("UPDATE jobs SET status='done',result=? WHERE rid='new'",JSON.stringify(saved));
    assert.equal(list('rid=original').pending,0);assert.equal(list('rid=new').pending,1);
    assert.throws(()=>inbox.save(1,{...note,rid:'original'}),{status:404});
    db.remove(1,'new');assert.equal(list('rid=new').pending,0);
  }finally{db.close();}
});
