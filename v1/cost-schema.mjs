export function migrateCosts(db){
  db.exec('BEGIN IMMEDIATE');
  try{
    db.exec(`
      CREATE TABLE cost_policy(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER DEFAULT 0,
        config TEXT NOT NULL,locked TEXT,started INTEGER NOT NULL);
      INSERT INTO cost_policy(id,config,started) VALUES(1,'{}',unixepoch()*1000);
      CREATE TABLE model_prices(id INTEGER PRIMARY KEY,version INTEGER NOT NULL REFERENCES model_versions,
        ts INTEGER NOT NULL,config TEXT NOT NULL);
      CREATE INDEX price_history ON model_prices(version,id);
      CREATE TABLE api_costs(request_id TEXT PRIMARY KEY,uid INTEGER NOT NULL,rid TEXT NOT NULL,
        purpose TEXT NOT NULL,stage TEXT NOT NULL,version INTEGER NOT NULL,price INTEGER REFERENCES model_prices,
        ts INTEGER NOT NULL,closed INTEGER,images INTEGER NOT NULL,prompt INTEGER,output INTEGER,cached INTEGER,image_tokens INTEGER,
        estimate INTEGER,held INTEGER,actual INTEGER,raw_cost REAL,unit TEXT,source TEXT NOT NULL,switched INTEGER NOT NULL,
        CHECK(held>=0 AND actual>=0 AND estimate>=0));
      CREATE INDEX cost_window ON api_costs(ts);
      CREATE INDEX cost_job ON api_costs(uid,rid,purpose);
      CREATE INDEX cost_unresolved ON api_costs(source,ts);
      INSERT INTO schema_migrations VALUES(132,unixepoch()*1000);
    `);
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}
