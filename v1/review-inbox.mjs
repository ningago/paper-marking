import {requireThat as check} from './store.mjs';

// Keep only the position and review metadata. Read excerpts from the immutable
// report when a page is requested, never from the original model input.
export function migrateInbox(db){
  const index=where=>`INSERT OR IGNORE INTO review_items(uid,rid,pos,label)
    SELECT j.uid,j.rid,x.key,CAST(x.value->>'id' AS TEXT)
    FROM jobs j,json_each(CASE WHEN json_valid(j.result)
      THEN coalesce(j.result->'$.report.items',j.result->'$.items') END) x
    WHERE ${where} AND j.status='done' AND j.mode IN ('quick','detail','local')
      AND json_type(x.value,'$.score')='null' AND NOT coalesce(length(x.value->>'failure'),0)`;
  db.exec('BEGIN IMMEDIATE');
  try{
    db.exec(`CREATE TABLE IF NOT EXISTS review_items(
      uid INTEGER,rid TEXT,pos INTEGER,label TEXT,checked INTEGER,note TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(uid,rid,pos),
      FOREIGN KEY(uid,rid) REFERENCES jobs(uid,rid) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS review_status ON review_items(uid,checked);
      CREATE TRIGGER IF NOT EXISTS review_insert AFTER INSERT ON jobs WHEN NEW.status='done' BEGIN
        ${index('j.uid=NEW.uid AND j.rid=NEW.rid')};
      END;
      CREATE TRIGGER IF NOT EXISTS review_update AFTER UPDATE OF result,status ON jobs BEGIN
        DELETE FROM review_items WHERE uid=NEW.uid AND rid=NEW.rid AND (NEW.status!='done' OR NEW.result IS NULL);
        ${index("NEW.status='done' AND j.uid=NEW.uid AND j.rid=NEW.rid")};
      END;
      ${index('1')};
      CREATE VIEW IF NOT EXISTS current_reviews AS
        SELECT r.*,j.ts,j.title,j.mode FROM review_items r JOIN jobs j USING(uid,rid)
        WHERE j.status='done' AND NOT EXISTS(
          SELECT 1 FROM batches b JOIN jobs next USING(uid,rid)
          WHERE b.uid=r.uid AND b.previous=r.rid AND next.status='done');
    `);
    db.prepare('INSERT INTO schema_migrations VALUES(137,?)').run(Date.now());
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}

export function reviewInbox({get,all,run,atomic}){
  const count=(uid,rid=null)=>get(`SELECT count(*) total,count(checked) reviewed,count(*)-count(checked) pending
    FROM current_reviews WHERE uid=? AND (? IS NULL OR rid=?)`,uid,rid,rid);
  function list(uid,params){
    const rid=params.get('rid'),q=(params.get('q')||'').trim(),done=params.get('done')==='1';
    const requested=Number(params.get('page')||1),size=12;
    check(Number.isSafeInteger(requested)&&requested>0&&q.length<=100,'请检查页码或关键词');
    const where=`uid=? AND (? IS NULL OR rid=?) AND (instr(lower(title),lower(?)) OR instr(lower(label),lower(?)))`;
    const args=[uid,rid,rid,q,q];
    const {total,reviewed}=get('SELECT count(*) total,count(checked) reviewed FROM current_reviews WHERE '+where,...args);
    const pages=Math.max(1,Math.ceil((done?reviewed:total-reviewed)/size)),page=Math.min(requested,pages);
    const rows=all(`SELECT * FROM current_reviews WHERE ${where} AND (checked IS NOT NULL)=?
      ORDER BY ts DESC,rid,pos LIMIT ? OFFSET ?`,...args,+done,size,(page-1)*size);
    const reports=new Map();
    const items=rows.map(({uid,...r})=>{
      if(!reports.has(r.rid)){
        const record=JSON.parse(get('SELECT result FROM jobs WHERE uid=? AND rid=?',uid,r.rid).result);
        reports.set(r.rid,record.report??record);
      }
      const report=reports.get(r.rid),x=report.items[r.pos];
      const pages=[...new Set([x.page,...(x.refs||[]).map(ref=>ref.page)].filter(Number.isInteger))];
      return {...r,pages,batch:!!report.batch,points:!!report.pipeline,
        evidence:x.evidence||'',reason:x.reason||'',check:x.check||''};
    });
    return {items,page,pages,pending:total-reviewed,reviewed};
  }
  function save(uid,{rid,pos,revision,note,done}){
    check(typeof rid==='string'&&Number.isSafeInteger(pos)&&Number.isSafeInteger(revision)&&
      typeof done==='boolean'&&typeof note==='string'&&note.length<=1000,'请检查核对状态，备注最多 1000 字');
    return atomic(()=>{
      const row=get('SELECT revision FROM current_reviews WHERE uid=? AND rid=? AND pos=?',uid,rid,pos);
      check(row,'题目不存在或已有更新的报告，请刷新',404);
      check(row.revision===revision,'核对记录已更新，请刷新后再试',409);
      run('UPDATE review_items SET checked=?,note=?,revision=revision+1 WHERE uid=? AND rid=? AND pos=?',
        done?Date.now():null,note.trim(),uid,rid,pos);
      return {ok:true};
    });
  }
  return {list,save,count};
}
