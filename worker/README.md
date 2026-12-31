# 访问计数 Worker

`opensource-market-visits` —— 开源集市的访问计数后端，跑在 Cloudflare Workers 上，数据存 D1 库 `opensource`。

## 计数口径

| 计数 | 含义 | 存储 |
| --- | --- | --- |
| 全站累计访问 | 任意页面加载一次 +1（PV） | `site_daily.pv` 按日累加，`SUM(pv)` 即总量 |
| 今日访问 | 当天（Asia/Shanghai 自然日）PV | `site_daily.pv` |
| 今日访客 | 当天按访客去重（UV）：同一 `(IP, UA)` 一天只算 1 位 | `visitors(day, visitor)` + `site_daily.uv` |
| 项目访问 | 项目详情页加载一次 +1 | `projects.views` |

- 访客标识 = `sha256(day|ip|ua|salt)` 前 16 位，不存原始 IP；`visitors` 只保留 31 天
- 常见爬虫 / 脚本 UA 不计数（仍返回统计结果）
- 只允许 `https://daninelli.github.io` 与 `localhost / 127.0.0.1` 跨域调用

## 端点

### POST /api/visit

```json
{ "page": "index" }
{ "page": "detail", "repo": "owner/repo" }
```

`page` 可选值：`index` `detail` `recent` `growth` `changes` `licenses` `disclaimer`。
返回：

```json
{
  "ok": true,
  "site": { "total": 123, "today": 12, "today_uv": 8 },
  "project": { "repo": "owner/repo", "views": 5 }
}
```

（非 detail 页 `project` 为 `null`）

### GET /api/stats

站点统计 + 访问最多的前 100 个项目（调试 / 后台用）。

## 文件

- `src/index.js` —— Worker 代码
- `schema.sql` —— D1 表结构
- `wrangler.toml` —— 部署配置（Worker 名、D1 绑定、账号）
- `wrangler.dev.toml` —— 本地调试配置（远程 D1 绑定）

## 部署 / 调试

```powershell
# 建表（一次）
wrangler d1 execute opensource --remote --file=schema.sql

# 设置访客哈希盐（一次）
wrangler secret put VISIT_SALT

# 部署
wrangler deploy

# 本地调试：本地 D1
wrangler d1 execute opensource --local --file=schema.sql
wrangler dev --port 8799
```

前端脚本在 `../assets/visits.js`，接口地址常量 `API_BASE` 指向 Worker 的 `workers.dev` 地址。
本地调试时可在页面加载前设置 `window.OSM_VISITS_API = "http://127.0.0.1:8799"` 指向本地 dev。

## 注意

- 计数接口使用自定义域名 `https://visits.daninel.xyz`（`daninel.xyz` 托管在同一 Cloudflare 账号，路由见 `wrangler.toml`）。`workers.dev` 域名在部分网络（如中国大陆直连）无法访问，仅作备用；前端在接口不可用时会自动隐藏统计项。
- 计数为公开端点，没有防刷（只做了 UA 过滤、跨域白名单）。如被刷可在 Cloudflare 控制台加 Rate Limiting 规则。
- 免费套餐：D1 每天 500 万行读 / 10 万行写，账号存储 5 GB；每次访问约 1~3 行写入。
