// Provider credentials are deliberately excluded from immutable versions and job snapshots.
export function migrateModels(db){
  db.exec('BEGIN IMMEDIATE');
  try{
    db.exec(`
      CREATE TABLE model_providers(id INTEGER PRIMARY KEY,source TEXT NOT NULL,config TEXT NOT NULL,
        enabled INTEGER NOT NULL,archived INTEGER DEFAULT 0,revision INTEGER DEFAULT 1);
      CREATE TABLE model_credentials(pid INTEGER PRIMARY KEY REFERENCES model_providers,secret TEXT NOT NULL,confirmed INTEGER NOT NULL);
      CREATE TABLE models(id INTEGER PRIMARY KEY,pid INTEGER REFERENCES model_providers,version INTEGER,enabled INTEGER,archived INTEGER DEFAULT 0);
      CREATE TABLE model_versions(id INTEGER PRIMARY KEY,mid INTEGER REFERENCES models,config TEXT NOT NULL,created INTEGER);
      CREATE TABLE model_routes(id INTEGER PRIMARY KEY CHECK(id=1),config TEXT NOT NULL);
      CREATE TABLE job_model_snapshots(uid INTEGER,rid TEXT,plan TEXT,PRIMARY KEY(uid,rid));
      CREATE TABLE model_health(version INTEGER PRIMARY KEY,failures INTEGER,blocked INTEGER,error TEXT,changed INTEGER);
      CREATE TABLE model_capabilities(version INTEGER,level TEXT,passed INTEGER,PRIMARY KEY(version,level));
      CREATE TABLE model_tests(id INTEGER PRIMARY KEY,version INTEGER,uid INTEGER,level TEXT,ts INTEGER,result TEXT);
      CREATE INDEX model_results ON model_tests(version,level,id);
      ALTER TABLE api_usage ADD COLUMN request_id TEXT;
      ALTER TABLE api_usage ADD COLUMN provider_id INTEGER;
      ALTER TABLE api_usage ADD COLUMN model_id INTEGER;
      ALTER TABLE api_usage ADD COLUMN model_version INTEGER;
      ALTER TABLE api_usage ADD COLUMN purpose TEXT DEFAULT 'grading';
      ALTER TABLE api_usage ADD COLUMN status TEXT DEFAULT 'unknown';
      ALTER TABLE api_usage ADD COLUMN error_type TEXT;
      ALTER TABLE api_usage ADD COLUMN duration_ms INTEGER;
      ALTER TABLE api_usage ADD COLUMN prompt_tokens INTEGER;
      ALTER TABLE api_usage ADD COLUMN completion_tokens INTEGER;
      ALTER TABLE api_usage ADD COLUMN returned_model TEXT;
      CREATE UNIQUE INDEX usage_request ON api_usage(request_id);
      CREATE INDEX usage_ts ON api_usage(ts);
      CREATE INDEX usage_test ON api_usage(rid,purpose);
      CREATE INDEX usage_job ON api_usage(uid,rid);
      INSERT INTO schema_migrations VALUES(131,unixepoch()*1000);
    `);
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}
