/* 开源集市 · 访问计数前端
 *
 * 站点级访问：首页 / 最近收录 / 涨星榜 / 更新日志 / 协议 / 免责声明 在加载时自动上报一次；
 * 项目级访问：详情页由 detail.js 在项目数据加载成功后调用 OSMVisits.track("detail", repo)，
 *             避免不存在的项目被计数。
 *
 * 上报成功后回填页面上的占位元素：
 *   #stat-views     首页 hero · 累计访问
 *   #stat-visitors  首页 hero · 今日访客
 *   #detail-views   详情页「基本信息」· 本站访问
 *
 * 本地调试可在页面加载前设置 window.OSM_VISITS_API = "http://127.0.0.1:8799"。
 */
(function () {
    "use strict";

    var API_BASE = window.OSM_VISITS_API || "https://opensource-market-visits.1107023983.workers.dev";

    function fmt(n) {
        return typeof n === "number" ? n.toLocaleString("zh-CN") : "–";
    }

    function setText(id, text) {
        var el = document.getElementById(id);
        if (el) el.textContent = text;
    }

    function apply(data) {
        if (!data || !data.ok) return;
        var site = data.site || {};
        if (typeof site.total === "number") {
            var viewsEl = document.getElementById("stat-views");
            if (viewsEl) {
                viewsEl.textContent = fmt(site.total);
                viewsEl.title = "今日访问 " + fmt(site.today || 0) + " 次 · 今日访客 " + fmt(site.today_uv || 0) + " 人";
            }
        }
        if (typeof site.today_uv === "number") setText("stat-visitors", fmt(site.today_uv));
        if (data.project && typeof data.project.views === "number") {
            setText("detail-views", fmt(data.project.views) + " 次");
        }
    }

    function track(page, repo) {
        var body = { page: page };
        if (repo) body.repo = repo;
        function fail() {
            // 计数接口不可用（例如网络访问不了 workers.dev）时，把统计项整行藏掉，避免留下「–」
            ["stat-views", "stat-visitors", "detail-views"].forEach(function (id) {
                var el = document.getElementById(id);
                if (!el) return;
                var row = el.closest ? el.closest("li, .fact") : null;
                if (row) row.hidden = true;
            });
        }
        return fetch(API_BASE + "/api/visit", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            mode: "cors",
            credentials: "omit",
            keepalive: true
        })
            .then(function (response) { return response.ok ? response.json() : null; })
            .then(function (data) {
                if (data && data.ok) apply(data);
                else fail();
                return data;
            })
            .catch(function () {
                fail();
                return null;
            });
    }

    window.OSMVisits = { track: track };

    // 详情页的站点访问随项目访问一起上报（detail.js 校验项目后再调用），这里跳过
    var file = location.pathname.split("/").pop() || "index.html";
    var page = file.replace(/\.html$/i, "") || "index";
    if (page !== "detail") track(page);
})();
