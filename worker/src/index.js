/**
 * 开源集市 · 访问计数 Worker
 *
 * 端点
 *   POST /api/visit   { page: "index"|"detail"|"recent"|"growth"|"changes"|"licenses"|"disclaimer", repo?: "owner/repo" }
 *                     记一次访问并返回最新统计。page=detail 时同时记一次项目访问。
 *   GET  /api/stats   站点统计 + 访问最多的前 100 个项目（调试 / 后台用）
 *
 * 存储（D1 binding: DB）
 *   site_daily(day, pv, uv)   站点每日 PV / UV
 *   visitors(day, visitor)    当日访客哈希，仅用于 UV 去重，保留 31 天
 *   projects(repo, views)     每个项目详情页的累计访问
 *
 * 统计口径
 *   - PV：任意页面每加载一次 +1
 *   - UV：同一 Asia/Shanghai 自然日内，同一 (IP, UA) 只算 1 位访客（加盐哈希去重）
 *   - 明显是爬虫 / 脚本的 UA 不计数，但仍返回统计结果
 */

const ALLOWED_PAGES = new Set([
  "index",
  "detail",
  "recent",
  "growth",
  "changes",
  "licenses",
  "disclaimer",
]);

const REPO_RE = /^[A-Za-z0-9_.-]{1,50}\/[A-Za-z0-9_.-]{1,50}$/;
const BOT_RE = /bot|crawler|spider|crawl|slurp|bingpreview|facebookexternalhit|embedly|whatsapp|curl\/|wget\/|python-requests|go-http-client|node-fetch|undici|axios|headlesschrome|phantomjs|lighthouse/i;
const VISITORS_KEEP_DAYS = 31;

// 同一 isolate 内每天只清理一次旧访客哈希
let lastCleanupDay = "";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const originAllowed = !origin || isAllowedOrigin(origin);
    const cors = corsHeaders(origin && originAllowed ? origin : null);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: originAllowed ? 204 : 403, headers: cors });
    }

    try {
      if (url.pathname === "/api/visit") {
        if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, cors);
        if (!originAllowed) return json({ ok: false, error: "forbidden_origin" }, 403, cors);
        return await handleVisit(request, env, cors);
      }

      if (url.pathname === "/api/stats") {
        if (request.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405, cors);
        return await handleStats(env, cors);
      }

      if (url.pathname === "/") {
        return json({ ok: true, service: "opensource-market-visits" }, 200, cors);
      }

      return json({ ok: false, error: "not_found" }, 404, cors);
    } catch (err) {
      console.error("visit worker error:", err && err.stack ? err.stack : String(err));
      return json({ ok: false, error: "server_error" }, 500, cors);
    }
  },
};

async function handleVisit(request, env, cors) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "bad_json" }, 400, cors);
  }

  const page = body && typeof body.page === "string" ? body.page : "";
  if (!ALLOWED_PAGES.has(page)) return json({ ok: false, error: "bad_page" }, 400, cors);

  const repo = page === "detail" && body && typeof body.repo === "string" ? body.repo.trim() : "";
  if (page === "detail" && !REPO_RE.test(repo)) return json({ ok: false, error: "bad_repo" }, 400, cors);

  const ua = request.headers.get("user-agent") || "";
  const shouldCount = ua.length > 0 && !BOT_RE.test(ua);

  if (shouldCount) await recordVisit(request, env, repo, ua);

  const stats = await readStats(env, repo);
  return json({ ok: true, ...stats }, 200, cors);
}

async function recordVisit(request, env, repo, ua) {
  const day = shanghaiDay();
  const visitor = await visitorHash(request, day, ua, env.VISIT_SALT || "opensource-market-visits");

  const statements = [
    env.DB.prepare(
      "INSERT INTO site_daily (day, pv, uv) VALUES (?1, 1, 0) " +
        "ON CONFLICT(day) DO UPDATE SET pv = pv + 1"
    ).bind(day),
    env.DB.prepare("INSERT OR IGNORE INTO visitors (day, visitor) VALUES (?1, ?2)").bind(day, visitor),
  ];

  if (repo) {
    statements.push(
      env.DB.prepare(
        "INSERT INTO projects (repo, views, updated_at) VALUES (?1, 1, datetime('now')) " +
          "ON CONFLICT(repo) DO UPDATE SET views = views + 1, updated_at = datetime('now')"
      ).bind(repo)
    );
  }

  const results = await env.DB.batch(statements);
  const insertedVisitor = !!(results[1] && results[1].meta && results[1].meta.changes === 1);

  if (insertedVisitor) {
    await env.DB.prepare("UPDATE site_daily SET uv = uv + 1 WHERE day = ?1").bind(day).run();

    if (lastCleanupDay !== day) {
      lastCleanupDay = day;
      const cutoff = shanghaiDay(new Date(Date.now() - VISITORS_KEEP_DAYS * 86400000));
      await env.DB.prepare("DELETE FROM visitors WHERE day < ?1").bind(cutoff).run();
    }
  }
}

async function readStats(env, repo) {
  const day = shanghaiDay();
  const row = await env.DB.prepare(
    "SELECT " +
      "(SELECT COALESCE(SUM(pv), 0) FROM site_daily) AS total, " +
      "(SELECT COALESCE(pv, 0) FROM site_daily WHERE day = ?1) AS today, " +
      "(SELECT COALESCE(uv, 0) FROM site_daily WHERE day = ?1) AS today_uv, " +
      "(SELECT COALESCE(views, 0) FROM projects WHERE repo = ?2) AS project_views"
  )
    .bind(day, repo || "")
    .first();

  return {
    site: {
      total: Number(row && row.total) || 0,
      today: Number(row && row.today) || 0,
      today_uv: Number(row && row.today_uv) || 0,
    },
    project: repo ? { repo, views: Number(row && row.project_views) || 0 } : null,
  };
}

async function handleStats(env, cors) {
  const stats = await readStats(env, "");
  const top = await env.DB.prepare(
    "SELECT repo, views FROM projects ORDER BY views DESC, repo ASC LIMIT 100"
  ).all();

  return json({ ok: true, site: stats.site, projects: top.results || [] }, 200, cors);
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

function corsHeaders(origin) {
  const headers = {
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

/** 只允许线上站点与本地开发来源跨域调用 */
function isAllowedOrigin(origin) {
  if (origin === "https://daninelli.github.io") return true;
  try {
    const u = new URL(origin);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

/** Asia/Shanghai 自然日，YYYY-MM-DD */
function shanghaiDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(date);
}

/** 访客标识：sha256(day|ip|ua|salt) 前 16 位十六进制，不落原始 IP */
async function visitorHash(request, day, ua, salt) {
  const ip = request.headers.get("cf-connecting-ip") || "";
  const data = new TextEncoder().encode(day + "|" + ip + "|" + ua + "|" + salt);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest).slice(0, 8);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}
