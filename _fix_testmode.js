const initSqlJs = require("sql.js");
const fs = require("fs");
const path = require("path");
const dbPath = path.join(process.env.APPDATA, "lobsterai", "lobsterai.sqlite");
console.log("DB path:", dbPath);
const buf = fs.readFileSync(dbPath);
initSqlJs().then(SQL => {
  const db = new SQL.Database(buf);

  // 1. 列出所有配置
  console.log("\n=== All kv keys ===");
  const allKeys = db.exec("SELECT key FROM kv");
  if (allKeys.length) {
    allKeys[0].values.forEach(v => console.log("  " + v[0]));
  }

  // 2. 查看 app_config
  const r = db.exec("SELECT key, value FROM kv WHERE key = 'app_config'");
  if (r.length && r[0].values.length) {
    const val = r[0].values[0][1];
    console.log("\n=== app_config ===");
    console.log(val.substring(0, 500));
  }

  // 3. 查看 auth_tokens 是否存在
  const t = db.exec("SELECT key FROM kv WHERE key = 'auth_tokens'");
  console.log("\n=== auth_tokens ===");
  console.log(t.length && t[0].values.length ? "EXISTS" : "NOT FOUND");

  // 4. 列出所有表
  const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table'");
  console.log("\n=== Tables ===");
  if (tables.length) tables[0].values.forEach(v => console.log("  " + v[0]));

  db.close();
});
