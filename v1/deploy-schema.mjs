export function migrateDeployment(db){
  db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS deployment(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,config TEXT NOT NULL,
      active_library INTEGER NOT NULL,library_revision INTEGER NOT NULL);
    INSERT OR IGNORE INTO deployment VALUES(1,0,'{}',0,0);
    CREATE TABLE IF NOT EXISTS setting_revisions(id INTEGER PRIMARY KEY,ts INTEGER NOT NULL,actor INTEGER,kind TEXT NOT NULL,config TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS knowledge_versions(id INTEGER PRIMARY KEY,ts INTEGER NOT NULL,actor INTEGER NOT NULL,
      name TEXT NOT NULL,checksum TEXT UNIQUE NOT NULL,summary TEXT NOT NULL,content TEXT NOT NULL);
    INSERT INTO schema_migrations VALUES(136,unixepoch()*1000);
    COMMIT;`);
}
