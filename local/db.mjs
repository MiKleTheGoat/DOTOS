// Local D1-compatible subset. Each synchronous batch and each migration set is atomic.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdirSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

function migrate(db, directory) {
  const names = readdirSync(directory).filter(n => /^\d+_[\w-]+\.sql$/.test(n)).sort();
  if (!names.length) throw Error('No bundled schema migrations. Rebuild with npm run build -- --local.');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS local_schema_migrations (name TEXT PRIMARY KEY NOT NULL, digest TEXT NOT NULL, applied_at TEXT NOT NULL)');
    const history = db.prepare('SELECT name,digest FROM local_schema_migrations ORDER BY name').all();
    if (history.some((h,i) => h.name !== names[i])) throw Error('Local database has a different migration history. Stop, keep the volume and use its matching release.');
    const record = db.prepare('INSERT INTO local_schema_migrations (name,digest,applied_at) VALUES (?,?,?)');
    for (const [i,name] of names.entries()) {
      const sql = readFileSync(join(directory,name),'utf8');
      // A ZIP extraction may use CRLF; that alone must not invalidate its schema history.
      const digest = createHash('sha256').update(sql.replace(/\r\n/g,'\n')).digest('hex');
      if (i < history.length) {
        if (history[i].digest !== digest) throw Error('Schema file changed after application: '+name);
      } else {
        db.exec(sql);
        record.run(name,digest,new Date().toISOString());
      }
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function openStore(directory, schema) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  const db = new DatabaseSync(join(directory,'dotos.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY;');
    migrate(db,schema);
  } catch (error) { db.close(); throw error; }
  function statement(st, args=[]) {
    const execute = () => ({success:true,results:st.all(...args)});
    return {bind:(...a)=>statement(st,a), first:()=>st.get(...args)??null, all:execute, run:execute, execute};
  }
  const prepare=sql=>statement(db.prepare(sql));
  function batch(statements, guard) {
    db.exec('BEGIN IMMEDIATE');
    try {
      // The eligibility guard and the existing protocol transaction share ONE
      // SQLite write lock. A false guard looks just like zero matching rows to
      // the protocol (a domain conflict); no statement, event or note is saved.
      const eligible=!guard||db.prepare(guard.sql).get(...guard.args)!==undefined;
      const results=statements.map(s=>eligible?s.execute():{success:true,results:[]});
      db.exec('COMMIT');return results;
    } catch(error) { db.exec('ROLLBACK');throw error; }
  }
  return {
    DB:{prepare,batch:list=>batch(list)},
    guardedWrites:(sql,args)=>({prepare,batch:list=>batch(list,{sql,args})}),
    close:()=>db.close()
  };
}
