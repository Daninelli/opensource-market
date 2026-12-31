-- 开源集市 · 访问计数 schema
-- 执行： wrangler d1 execute opensource --remote --file=worker/schema.sql

CREATE TABLE IF NOT EXISTS site_daily (
  day TEXT PRIMARY KEY,               -- Asia/Shanghai 自然日 YYYY-MM-DD
  pv INTEGER NOT NULL DEFAULT 0,      -- 当日页面浏览量
  uv INTEGER NOT NULL DEFAULT 0       -- 当日独立访客（按 visitor 哈希去重）
);

CREATE TABLE IF NOT EXISTS visitors (
  day TEXT NOT NULL,
  visitor TEXT NOT NULL,              -- sha256(日期|IP|UA|salt) 前 16 位十六进制，不存原始 IP
  PRIMARY KEY (day, visitor)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS projects (
  repo TEXT PRIMARY KEY,              -- owner/repo
  views INTEGER NOT NULL DEFAULT 0,   -- 项目详情页累计访问
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
