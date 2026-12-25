const { DatabaseSync } = require('node:sqlite');
const { DB_PATH } = require('../config');

// Initialize synchronous SQLite database from Node 22+ standard library
const rawDb = new DatabaseSync(DB_PATH);

// Enable WAL mode & foreign keys
rawDb.exec('PRAGMA journal_mode = WAL;');
rawDb.exec('PRAGMA foreign_keys = ON;');

console.log('Connected to SQLite database at:', DB_PATH);

const db = {
  raw: rawDb,
  exec(sql) {
    return rawDb.exec(sql);
  },
  run(sql, params = []) {
    const sanitized = params.map(p => (p === undefined ? null : p));
    const stmt = rawDb.prepare(sql);
    const result = stmt.run(...sanitized);
    return {
      lastInsertRowid: result.lastInsertRowid,
      changes: result.changes
    };
  },
  get(sql, params = []) {
    const sanitized = params.map(p => (p === undefined ? null : p));
    const stmt = rawDb.prepare(sql);
    return stmt.get(...sanitized);
  },
  all(sql, params = []) {
    const sanitized = params.map(p => (p === undefined ? null : p));
    const stmt = rawDb.prepare(sql);
    return stmt.all(...sanitized);
  },
  transaction(callback) {
    rawDb.exec('BEGIN TRANSACTION;');
    try {
      const result = callback();
      rawDb.exec('COMMIT;');
      return result;
    } catch (err) {
      rawDb.exec('ROLLBACK;');
      throw err;
    }
  }
};

module.exports = db;
