// Admin-Dashboard für „Wort des Tages“ und „Zitat des Tages“.
// Anmeldung direkt bei den beiden Supabase-Projekten; was erlaubt ist, prüft allein die Datenbank (is_admin).
(() => {
  "use strict";

  const CFG = window.WDT_CONFIG;
  const PROJECTS = {
    zitat: { ...CFG.zitat, name: "Zitat des Tages", get color() { return cssVar("--zitat"); } },
    wort: { ...CFG.wort, name: "Wort des Tages", get color() { return cssVar("--wort"); } },
  };

  const MONTHS = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];
  const MONTHS_LONG = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const WD_LONG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const LEVELS = { wortneuling: "Wortneuling", wortsucher: "Wortsucher", wortkenner: "Wortkenner", wortmeister: "Wortmeister", wortlegende: "Wortlegende" };

  // ---------------------------------------------------------------- Hilfen

  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => (n === null || n === undefined ? "–" : Number(n).toLocaleString("de-DE"));
  const pct = (n) => (n === null || n === undefined ? "–" : `${fmt(n)} %`);
  const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  const parse = (iso) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const shiftIso = (iso, days) => { const t = parse(iso); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10); };
  const shortDay = (iso) => { const t = parse(iso); return `${t.getUTCDate()}. ${MONTHS[t.getUTCMonth()]}`; };
  const wdDay = (iso) => { const t = parse(iso); return `${WD[t.getUTCDay()]} ${t.getUTCDate()}.${t.getUTCMonth() + 1}.`; };
  const longDay = (iso) => { const t = parse(iso); return `${WD_LONG[t.getUTCDay()]}, ${t.getUTCDate()}. ${MONTHS_LONG[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
  const dateTime = (ts) => ts ? new Date(ts).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }) : "–";
  const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);

  function toast(msg, isError = false) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.toggle("err", isError);
    el.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("show"), isError ? 5000 : 2600);
  }

  // ---------------------------------------------------------------- Anmeldung & Datenzugriff

  const storeKey = (p) => `wdt-admin-${p}`;
  const sessions = {};
  for (const p of Object.keys(PROJECTS)) {
    try { sessions[p] = JSON.parse(sessionStorage.getItem(storeKey(p))) || null; } catch { sessions[p] = null; }
  }
  function saveSession(p, s) {
    sessions[p] = s;
    try { s ? sessionStorage.setItem(storeKey(p), JSON.stringify(s)) : sessionStorage.removeItem(storeKey(p)); } catch { /* ohne Speicher nur für diese Seite angemeldet */ }
  }
  const loggedIn = (p) => !!sessions[p];

  async function authCall(p, grant, body) {
    const res = await fetch(`${PROJECTS[p].url}/auth/v1/token?grant_type=${grant}`, {
      method: "POST",
      headers: { apikey: PROJECTS[p].key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = j.error_description || j.msg || j.message || `Fehler ${res.status}`;
      throw new Error(/invalid login/i.test(msg) ? "E-Mail oder Passwort falsch" : msg);
    }
    saveSession(p, {
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600),
      email: j.user?.email,
    });
  }

  async function accessToken(p) {
    const s = sessions[p];
    if (!s) throw new Error("Nicht angemeldet");
    if (s.expires_at * 1000 - Date.now() < 60_000) {
      try {
        await authCall(p, "refresh_token", { refresh_token: s.refresh_token });
      } catch {
        saveSession(p, null);
        throw new Error("Sitzung abgelaufen – bitte neu anmelden");
      }
    }
    return sessions[p].access_token;
  }

  async function api(p, path, { method = "GET", body, prefer } = {}) {
    const headers = { apikey: PROJECTS[p].key, Authorization: `Bearer ${await accessToken(p)}`, "Content-Type": "application/json" };
    if (prefer) headers.Prefer = prefer;
    const res = await fetch(`${PROJECTS[p].url}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = text; } }
    if (!res.ok) throw new Error((data && (data.message || data.hint)) || `Fehler ${res.status}`);
    return data;
  }
  const rpc = (p, fn, args = {}) => api(p, `rpc/${fn}`, { method: "POST", body: args });

  // ---------------------------------------------------------------- Statistiken (zwischengespeichert)

  const stats = { zitat: null, wort: null };
  const statsError = { zitat: null, wort: null };

  async function loadStats(p, force = false) {
    if (!loggedIn(p)) return null;
    if (stats[p] && !force) return stats[p];
    try {
      stats[p] = await rpc(p, "admin_stats");
      statsError[p] = null;
    } catch (e) {
      statsError[p] = /admin_stats/.test(e.message) && /find|exist/i.test(e.message)
        ? "Die Statistik-Funktion fehlt noch – bitte das SQL in Supabase ausführen."
        : e.message;
      stats[p] = null;
    }
    updateBadges();
    return stats[p];
  }

  function updateBadges() {
    const set = (key, n) => document.querySelectorAll(`[data-badge="${key}"]`).forEach((el) => { el.textContent = n ? String(n) : ""; });
    set("zitat-suggestions", stats.zitat?.open?.suggestions);
    set("zitat-reports", stats.zitat?.open?.reports);
    set("zitat-ideas", stats.zitat?.open?.ideas);
    set("wort-suggestions", stats.wort?.open?.suggestions);
    set("wort-ideas", stats.wort?.open?.ideas);
  }

  // ---------------------------------------------------------------- Diagramme
  // Einzelne Ausreißer würden die Achse so strecken, dass alle anderen Tage nur noch ein Strich sind.
  // Deshalb endet die Achse knapp über den normalen Werten; gekappte Tage tragen ihren echten Wert
  // als Beschriftung und lassen sich mit „Ganz zeigen“ in voller Höhe ansehen.

  let charts = [];     // lebende Chart.js-Objekte
  let trends = [];     // Verlaufs-Diagramme der aktuellen Seite
  function destroyCharts() {
    charts.forEach((c) => c.destroy());
    charts = [];
    trends = [];
  }

  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const alpha = (hex, a) => `${hex}${Math.round(a * 255).toString(16).padStart(2, "0")}`;
  function chartTheme() {
    if (!window.Chart) return;
    const d = Chart.defaults;
    d.color = cssVar("--soft");
    d.borderColor = cssVar("--line");
    d.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    d.font.size = 12;
    Object.assign(d.plugins.tooltip, {
      backgroundColor: cssVar("--surface-2"), borderColor: cssVar("--line-strong"), borderWidth: 1, padding: 10, boxPadding: 4,
      titleColor: cssVar("--text"), bodyColor: cssVar("--text"), footerColor: cssVar("--soft"), footerFont: { weight: "normal" },
    });
  }

  // Obergrenze der normalen Werte, oder null, wenn nichts heraussticht
  function outlierCap(values) {
    const v = values.filter((x) => x > 0).sort((a, b) => a - b);
    if (v.length < 6) return null;
    const q = (p) => { const i = (v.length - 1) * p, lo = Math.floor(i); return v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (i - lo); };
    const fence = q(0.75) + 2.5 * Math.max(q(0.75) - q(0.25), q(0.5) * 0.4);
    const normal = v.filter((x) => x <= fence);
    const cap = normal[normal.length - 1];
    return v[v.length - 1] >= 2.2 * cap ? cap : null;
  }

  // Runde Achse mit ganzen Zahlen
  function niceAxis(max) {
    const raw = Math.max(max, 1) / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw && (s >= 10 || Number.isInteger(s) || s < 1)) || 10 * mag);
    return { step, max: Math.ceil(Math.max(max, 1) / step) * step };
  }
  const compact = (n) => (n >= 10000 ? `${(n / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} Tsd.` : fmt(n));

  // Zeichnet an gekappten Werten eine Bruchstelle und den echten Wert
  const cutPlugin = {
    id: "cut",
    afterDatasetsDraw(chart, _args, opts) {
      if (!opts.cap) return;
      const { ctx, chartArea: a } = chart;
      const cuts = [];
      chart.data.datasets.forEach((ds, k) => {
        if (ds.isAverage) return;
        ds.data.forEach((v, i) => { if (v > opts.cap) cuts.push({ v, x: chart.getDatasetMeta(k).data[i].x, w: chart.getDatasetMeta(k).data[i].width || 0 }); });
      });
      ctx.save();
      ctx.font = `600 11px ${Chart.defaults.font.family}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      const placed = [];
      cuts.sort((x, y) => y.v - x.v).forEach((c) => {
        if (c.w) {
          ctx.strokeStyle = cssVar("--surface");
          ctx.lineWidth = 2;
          const r = c.w / 2 + 2;
          [8, 13].forEach((dy) => { ctx.beginPath(); ctx.moveTo(c.x - r, a.top + dy + 3); ctx.lineTo(c.x + r, a.top + dy - 3); ctx.stroke(); });
        }
        const text = compact(c.v), half = ctx.measureText(text).width / 2;
        const x = Math.min(Math.max(c.x, a.left + half), chart.width - half - 1);
        if (placed.some((p) => Math.abs(p.x - x) < p.half + half + 6)) return;
        placed.push({ x, half });
        ctx.fillStyle = cssVar("--text");
        ctx.fillText(text, x, a.top - 6);
      });
      ctx.restore();
    },
  };

  const scales = (el, axis) => ({
    x: { grid: { display: false }, ticks: { maxTicksLimit: Math.max(3, Math.floor(el.parentElement.clientWidth / 85)), maxRotation: 0 }, border: { color: cssVar("--line-strong") } },
    y: { min: 0, max: axis.max, grid: { color: cssVar("--line") }, ticks: { stepSize: axis.step, callback: (v) => compact(v) }, border: { display: false } },
  });

  // ---------- Verlauf über Tage oder Wochen
  // spec: id, title, desc, days (ISO), unit, series [{ key, label, color, data }], agg "sum" | "avg", week,
  //       pick (Karten zum Umschalten statt vieler Linien), compare (Vergleich mit dem Zeitraum davor)
  const RANGES = { day: [[14, "14 Tage"], [30, "30 Tage"], [60, "60 Tage"]], long: [[30, "30 Tage"], [90, "90 Tage"], [0, "Alles"]] };
  const rangeState = { day: 30, long: 30 };
  try { Object.assign(rangeState, JSON.parse(localStorage.getItem("wdt-admin-range")) || {}); } catch { /* Standard */ }
  for (const k of Object.keys(RANGES)) if (!RANGES[k].some(([n]) => n === rangeState[k])) rangeState[k] = 30;

  const rangeHead = (title, kind = "day") => `<div class="range-head"><h2 class="section-title">${esc(title)}</h2>
    <div class="seg" role="group" aria-label="Zeitraum">${RANGES[kind].map(([n, l]) => `<button type="button" data-range="${kind}:${n}" aria-pressed="${rangeState[kind] === n}">${l}</button>`).join("")}</div></div>`;

  function trendPanel(spec) {
    trends.push({ agg: "sum", unit: "Anzahl", range: "day", compare: true, ...spec, picked: "all", full: false });
    return `<section class="panel${spec.wide ? " wide" : ""}" id="${spec.id}" data-trend>
      <h3>${esc(spec.title)}</h3>${spec.desc ? `<p class="desc">${spec.desc}</p>` : ""}
      <div data-part="figures" class="figures"></div>
      <div data-part="picks"></div>
      <div data-part="legend"></div>
      <div class="chart-box"><canvas role="img" aria-label="${esc(spec.title)}"></canvas></div>
      <div data-part="note" class="cut-note"></div>
      <details class="as-table"><summary>Zahlen als Tabelle</summary><div data-part="table"></div></details>
    </section>`;
  }

  const total = (list) => list.reduce((a, b) => a + (Number(b) || 0), 0);
  const oneDigit = (n) => n > 0 && n < 0.05 ? "unter 0,1" : n.toLocaleString("de-DE", { maximumFractionDigits: n < 10 ? 1 : 0 });

  // Mini-Verlauf für die Umschalt-Karten (eigene Skala je Karte)
  function spark(data) {
    const cap = outlierCap(data) || Math.max(...data, 1);
    const w = 100 / data.length;
    return `<svg class="spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">${data.map((v, i) => {
      const h = v ? Math.max(1.5, Math.min(1, v / cap) * 24) : 0;
      return h ? `<rect x="${(i * w).toFixed(2)}" y="${(24 - h).toFixed(1)}" width="${(w * 0.72).toFixed(2)}" height="${h.toFixed(1)}"/>` : "";
    }).join("")}</svg>`;
  }

  function drawTrend(t) {
    if (t.draw) { t.draw(); return; }
    const root = document.getElementById(t.id);
    if (!root) return;
    const part = (n) => root.querySelector(`[data-part="${n}"]`);
    const el = root.querySelector("canvas");
    const today = todayIso();
    const n = t.week || !rangeState[t.range] ? t.days.length : Math.min(rangeState[t.range], t.days.length);
    const from = t.days.length - n;
    const days = t.days.slice(from);
    const last = days[days.length - 1];
    const running = t.week ? shiftIso(last, 6) >= today : last === today; // letzter Tag / letzte Woche läuft noch
    const cut = (d) => d.slice(from).map((v) => Number(v) || 0);
    const allDays = t.days.map((_, i) => total(t.series.map((s) => s.data[i])));

    let shown = t.series;
    if (t.pick) {
      const s = t.series.find((x) => x.key === t.picked);
      shown = [s ? { ...s, color: t.color } : { label: t.unit, color: t.color, data: allDays }];
      part("picks").innerHTML = `<div class="picks">${[{ key: "all", label: "Alle", data: allDays }, ...t.series].map((x) =>
        `<button type="button" class="pick" data-pick="${esc(x.key)}" aria-pressed="${x.key === (s ? s.key : "all")}">
          <span class="pick-label">${x.dot ? `<i class="dot" style="background:${x.dot}"></i>` : ""}${esc(x.label)}</span><b>${fmt(Math.round(total(cut(x.data))))}</b>${spark(cut(x.data))}</button>`).join("")}</div>`;
      part("picks").querySelectorAll("[data-pick]").forEach((b) => {
        b.onclick = () => {
          const x = part("picks").firstElementChild.scrollLeft;
          t.picked = b.dataset.pick;
          t.full = false;
          drawTrend(t);
          part("picks").firstElementChild.scrollLeft = x;
          part("picks").querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        };
      });
    }
    const single = shown.length === 1;
    const visible = shown.map((s) => ({ ...s, values: cut(s.data) }));
    const step = t.week ? "Woche" : "Tag";
    const name = (d) => (t.week ? `Woche ab ${shortDay(d)}` : wdDay(d));

    // Kennzahlen zum gewählten Zeitraum
    if (single) {
      const { data, values } = visible[0];
      const best = values.indexOf(Math.max(...values));
      const done = running ? values.slice(0, -1) : values; // Durchschnitt ohne den laufenden Tag
      const avg = done.length ? total(done) / done.length : 0;
      const figs = [];
      if (t.agg === "sum") figs.push(["Summe", fmt(Math.round(total(values))), ""]);
      const before = data.slice(Math.max(0, from - done.length), from);
      let hint = "";
      if (t.compare && done.length && before.length === done.length) {
        const b = total(before) / before.length;
        hint = `${avg > b ? "▲" : avg < b ? "▼" : "="} ${done.length} Tage davor: ${oneDigit(b)}`;
      }
      figs.push([`Ø pro ${step}`, oneDigit(avg), hint]);
      if (values[best] > 0) figs.push([t.week ? "Beste Woche" : "Bester Tag", fmt(Math.round(values[best])), t.week ? `ab ${shortDay(days[best])}` : wdDay(days[best])]);
      part("figures").innerHTML = figs.map(([l, v, h]) => `<div><span>${esc(l)}</span><b>${v}</b>${h ? `<small>${esc(h)}</small>` : ""}</div>`).join("");
    } else {
      part("figures").innerHTML = "";
      part("legend").innerHTML = `<div class="legend">${visible.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)} <b>${t.agg === "avg" ? `Ø ${oneDigit(total(s.values) / s.values.length)}` : fmt(Math.round(total(s.values)))}</b></span>`).join("")}</div>`;
    }

    // Ausreißer
    const caps = visible.map((s) => outlierCap(s.values));
    const height = Math.max(...visible.map((s, i) => caps[i] || Math.max(...s.values)));
    const peak = Math.max(...visible.flatMap((s) => s.values));
    const hasCut = peak >= 2 * height;
    const axis = niceAxis(hasCut && !t.full ? height * 1.05 : peak);
    const cap = hasCut && !t.full ? axis.max : null;
    const cuts = cap ? visible.flatMap((s) => s.values.map((v, i) => ({ v, i, s })).filter((x) => x.v > cap)).sort((a, b) => b.v - a.v) : [];
    part("note").innerHTML = !hasCut ? "" : `<span>${t.full
      ? "Volle Höhe – normale Tage wirken dadurch sehr klein."
      : `Gekappt: ${cuts.slice(0, 3).map((x) => `${shortDay(days[x.i])} <b>${fmt(Math.round(x.v))}</b>`).join(" · ")}${cuts.length > 3 ? ` und ${cuts.length - 3} weitere` : ""}`}</span>
      <button type="button" class="linkish" data-full>${t.full ? "Ausreißer kappen" : "Ganz zeigen"}</button>`;
    const toggle = part("note").querySelector("[data-full]");
    if (toggle) toggle.onclick = () => { t.full = !t.full; drawTrend(t); part("note").querySelector("[data-full]")?.focus({ preventScroll: true }); };

    // Tabelle erst beim Aufklappen füllen
    const box = root.querySelector("details");
    const fill = () => {
      part("table").innerHTML = table([
        { label: t.week ? "Woche ab" : "Tag", get: (i) => (t.week ? shortDay(days[i]) : wdDay(days[i])) },
        ...visible.map((s) => ({ label: single && !t.pick ? t.unit : s.label, get: (i) => fmt(Math.round(s.values[i])), num: true })),
      ], days.map((_, i) => i).reverse());
    };
    box.ontoggle = () => { if (box.open) fill(); };
    if (box.open) fill();

    if (!window.Chart) { part("note").innerHTML = "Das Diagramm konnte nicht geladen werden – die Zahlen stehen in der Tabelle."; return; }
    if (t.chart) { t.chart.destroy(); charts = charts.filter((c) => c !== t.chart); }

    let datasets;
    if (single) {
      const { color, data, values, label } = visible[0];
      datasets = [{
        type: "bar", label, data: values, order: 2, maxBarThickness: 30, categoryPercentage: 0.9, barPercentage: 0.85,
        backgroundColor: values.map((_, i) => alpha(color, running && i === values.length - 1 ? 0.35 : t.week ? 1 : 0.6)),
        borderRadius: { topLeft: 3, topRight: 3 }, borderSkipped: "bottom",
      }];
      if (!t.week && total(values)) {
        // Gekappte Tage zählen nicht mit, sonst zieht ein einzelner Ausreißer die Linie eine Woche lang hoch
        const mean = (w) => { const v = cap ? w.filter((x) => x <= cap) : w; return v.length ? total(v) / v.length : null; };
        const avg = data.map((_, i) => (i < 6 || (running && i === data.length - 1) ? null : mean(data.slice(i - 6, i + 1)))).slice(from);
        datasets.push({ type: "line", label: cap ? "Ø 7 Tage ohne Ausreißer" : "Ø 7 Tage", isAverage: true, data: avg, order: 1, borderColor: cssVar("--text"), backgroundColor: cssVar("--text"), borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, cubicInterpolationMode: "monotone" });
        part("legend").innerHTML = `<div class="legend"><span><i class="bar" style="background:${alpha(color, 0.6)}"></i>${esc(t.pick && t.picked !== "all" ? label : t.unit)}</span><span><i style="background:var(--text)"></i>Ø 7 Tage${cap ? " ohne Ausreißer" : ""}</span></div>`;
      } else part("legend").innerHTML = "";
    } else {
      datasets = visible.map((s) => ({
        type: "line", label: s.label, data: s.values, borderColor: s.color, backgroundColor: s.color, borderWidth: 2,
        pointRadius: days.length <= 20 ? 3 : 0, pointHoverRadius: 5, cubicInterpolationMode: "monotone",
        segment: { borderDash: (c) => (running && c.p1DataIndex === days.length - 1 ? [4, 4] : undefined) },
      }));
    }
    t.chart = new Chart(el, {
      data: { labels: days.map(shortDay), datasets },
      plugins: [cutPlugin],
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        layout: { padding: { top: cap ? 20 : 4 } },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false }, cut: { cap },
          tooltip: { callbacks: {
            title: (items) => name(days[items[0].dataIndex]),
            label: (c) => ` ${c.dataset.label}: ${c.dataset.isAverage ? oneDigit(c.raw) : fmt(Math.round(c.raw))}`,
            footer: (items) => (running && items[0].dataIndex === days.length - 1 ? `läuft noch, ${step} ist nicht vollständig` : ""),
          } },
        },
        scales: scales(el, axis),
      },
    });
    charts.push(t.chart);
  }

  function drawTrends() {
    chartTheme();
    trends.forEach(drawTrend);
    trends.filter((t) => t.draw).forEach((t) => {
      document.getElementById(t.id)?.querySelectorAll("[data-metric]").forEach((b) => { b.onclick = () => t.pick(b.dataset.metric); });
    });
    view().querySelectorAll("[data-range]").forEach((b) => {
      b.onclick = () => {
        const [kind, n] = b.dataset.range.split(":");
        rangeState[kind] = Number(n);
        try { localStorage.setItem("wdt-admin-range", JSON.stringify(rangeState)); } catch { /* nur für diesen Besuch */ }
        view().querySelectorAll(`[data-range^="${kind}:"]`).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        trends.filter((t) => t.range === kind).forEach((t) => { t.full = false; drawTrend(t); });
      };
    });
  }
  matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (trends.length) route(); });

  // ---------- Verteilung als beschriftete Balken: jeder Wert steht daneben, auch neben einem Ausreißer
  function barsPanel(title, desc, rows, app) {
    const sum = total(rows.map((r) => r.n)), max = Math.max(...rows.map((r) => r.n), 1);
    return `<section class="panel"><h3>${esc(title)}</h3>${desc ? `<p class="desc">${desc}</p>` : ""}
      ${sum ? `<div class="bars ${app}">${rows.map((r) => `<span class="b-label">${esc(r.label)}</span><span class="b-track"><i style="width:${((100 * r.n) / max).toFixed(1)}%"></i></span><b>${fmt(r.n)}</b><small>${Math.round((100 * r.n) / sum)} %</small>`).join("")}</div>` : `<p class="empty">Noch keine Daten.</p>`}
    </section>`;
  }

  const tile = (label, value, hint = "", cls = "") =>
    `<div class="tile ${cls}"><div class="label">${esc(label)}</div><div class="value">${value}</div>${hint ? `<div class="hint">${hint}</div>` : ""}</div>`;

  function table(cols, rows, empty = "Noch keine Daten.") {
    if (!rows || !rows.length) return `<p class="empty">${empty}</p>`;
    return `<div class="table-wrap"><table class="${cols.length > 3 ? "cards" : ""}"><thead><tr>${cols.map((c) => `<th class="${c.num ? "num" : ""}">${esc(c.label)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td class="${c.num ? "num" : ""}${c.clip ? " clip" : ""}" data-label="${esc(c.label)}">${c.html ? c.html(r) : esc(c.get(r))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  // ---------------------------------------------------------------- Dialog mit Formular

  function formDialog({ title, intro = "", fields, submit = "Speichern", danger, onSubmit, onDanger, onOpen }) {
    const dlg = $("#dialog");
    const field = (f) => {
      const common = `name="${f.name}" ${f.required ? "required" : ""} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ""}`;
      const input = f.type === "textarea"
        ? `<textarea ${common}>${esc(f.value)}</textarea>`
        : f.type === "select"
          ? `<select ${common}>${f.options.map((o) => `<option value="${esc(o.value)}"${o.value === f.value ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select>`
          : `<input type="${f.type || "text"}" ${common} value="${esc(f.value)}" ${f.min !== undefined ? `min="${f.min}"` : ""}>`;
      return `<label>${esc(f.label)}${input}${f.help ? `<span class="small muted" data-help="${f.name}">${f.help}</span>` : ""}</label>`;
    };
    const rows = fields.map((f) => Array.isArray(f) ? `<div class="row">${f.map(field).join("")}</div>` : field(f)).join("");
    dlg.innerHTML = `<form novalidate>
      <h2>${esc(title)}</h2>${intro}
      ${rows}
      <p class="error" data-err></p>
      <div class="buttons">
        ${danger ? `<button type="button" class="btn danger left" data-act="danger">${esc(danger)}</button>` : ""}
        <button type="button" class="btn ghost" data-act="cancel">Abbrechen</button>
        <button type="submit" class="btn primary">${esc(submit)}</button>
      </div></form>`;
    const form = dlg.querySelector("form");
    const err = form.querySelector("[data-err]");
    const busy = (b) => form.querySelectorAll("button").forEach((x) => { x.disabled = b; });
    const run = async (fn) => {
      busy(true);
      err.textContent = "";
      try { await fn(); dlg.close(); } catch (e) { err.textContent = e.message; } finally { busy(false); }
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const data = Object.fromEntries(new FormData(form));
      for (const k of Object.keys(data)) data[k] = data[k].trim();
      run(() => onSubmit(data));
    });
    form.querySelector("[data-act=cancel]").onclick = () => dlg.close();
    const d = form.querySelector("[data-act=danger]");
    if (d) d.onclick = () => run(onDanger);
    dlg.showModal();
    form.querySelector("input, textarea")?.focus();
    onOpen?.(form);
  }

  const nullIfEmpty = (s) => (s ? s : null);

  // ---------------------------------------------------------------- Seiten

  const view = () => $("#view");
  const head = (title, sub = "", extra = "") =>
    `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ""}</div>${extra}</div>`;
  const notLoggedIn = (p) => `${head(PROJECTS[p].name)}<div class="note-box">Für „${esc(PROJECTS[p].name)}“ bist du nicht angemeldet oder hast dort keine Admin-Rechte. <a href="#" data-relogin>Neu anmelden</a></div>`;
  const loading = () => `<p class="loading">Wird geladen …</p>`;

  function planUntil(s) {
    if (!s?.planning) return { text: "–", warn: false };
    const gap = s.planning.first_gap;
    if (!gap) return { text: "über 2 Jahre", warn: false };
    const last = shiftIso(gap, -1);
    const daysLeft = daysBetween(s.today, last);
    return { text: daysLeft <= 0 ? "nichts geplant" : shortDay(last), hint: daysLeft > 0 ? `${daysLeft} Tage im Voraus` : "Lücke ab morgen", warn: daysLeft < 14 };
  }

  // ---------- Übersicht
  async function renderOverview() {
    view().innerHTML = head("Übersicht", longDay(todayIso())) + loading();
    const [z, w] = await Promise.all([loadStats("zitat"), loadStats("wort")]);
    let html = head("Übersicht", longDay(todayIso()));

    for (const [p, s] of [["wort", w], ["zitat", z]]) {
      html += `<h2 class="section-title"><span class="dot ${p}"></span>${esc(PROJECTS[p].name)}</h2>`;
      if (!loggedIn(p)) { html += `<div class="note-box">Nicht angemeldet.</div>`; continue; }
      if (!s) { html += `<div class="note-box">${esc(statsError[p] || "Keine Daten")}</div>`; continue; }
      const open = Object.values(s.open || {}).reduce((a, b) => a + (b || 0), 0);
      const plan = planUntil(s);
      html += `<div class="tiles">
        ${tile("Nutzer gesamt", fmt(s.users_total), `+${fmt(s.new_7)} in 7 Tagen`, `accent-${p}`)}
        ${tile("Aktiv heute", fmt(s.active_today), "mit Konto", `accent-${p}`)}
        ${tile("Aktiv (7 Tage)", fmt(s.active_7), "", `accent-${p}`)}
        ${tile("Aktiv (30 Tage)", fmt(s.active_30), s.active_30 ? `${Math.round((100 * s.active_today) / s.active_30)} % davon heute` : "", `accent-${p}`)}
        ${tile("Offene Aufgaben", fmt(open), "Vorschläge, Meldungen, Ideen", `accent-${p}${open ? " warn" : ""}`)}
        ${tile("Geplant bis", plan.text, plan.hint || "", `accent-${p}${plan.warn ? " warn" : ""}`)}
        <a class="tile accent-${p}" href="#${p}-social" style="text-decoration:none"><div class="label">Social Media heute</div><div class="value" id="soc-${p}">…</div><div class="hint" id="soc-${p}-hint"></div></a>
      </div>`;
    }

    const both = [["wort", w], ["zitat", z]].filter(([, s]) => s && s.daily);
    if (both.length) {
      const days = both[0][1].daily.map((d) => d.day);
      const series = (key) => both.map(([p, s]) => ({ key: p, label: PROJECTS[p].name, color: PROJECTS[p].color, data: s.daily.map((d) => d[key]) }));
      html += `${rangeHead("Verlauf")}<div class="charts">
        ${trendPanel({ id: "ov-active", title: "Aktive Nutzer pro Tag", desc: "Nutzer mit Konto, die die App an dem Tag geöffnet haben", wide: true, days, unit: "Aktive Nutzer", agg: "avg", series: series("active") })}
        ${trendPanel({ id: "ov-signups", title: "Neue Registrierungen pro Tag", wide: true, days, unit: "Neue Nutzer", series: series("signups") })}
      </div>`;
      view().innerHTML = html + extrasHtml();
      drawTrends();
    } else {
      view().innerHTML = html + extrasHtml();
    }
    loadVideoStatus();
  }

  function extrasHtml() {
    return `<p class="muted small" style="margin-top:10px">Nutzerzahlen zählen Konten; Gäste ohne Konto werden nicht erfasst.</p>`;
  }

  async function loadVideoStatus() {
    for (const p of ["wort", "zitat"]) {
      const el = $(`#soc-${p}`);
      if (!el) continue;
      if (!loggedIn(p)) { el.textContent = "–"; continue; }
      const s = await socialToday(p);
      el.textContent = s.text;
      el.parentElement.classList.toggle("warn", s.warn);
      $(`#soc-${p}-hint`).textContent = s.hint;
    }
  }

  // ---------- Statistik: Zitat
  async function renderZitatStats() {
    const p = "zitat";
    view().innerHTML = head("Zitat des Tages · Statistik") + loading();
    const s = await loadStats(p);
    if (!s) { view().innerHTML = head("Zitat des Tages · Statistik") + `<div class="note-box">${esc(statsError[p])}</div>`; return; }
    const t = s.totals, r = s.retention;
    const days = s.daily.map((d) => d.day), c = PROJECTS[p].color;
    const daily = (key) => [{ key, label: key === "active" ? "Aktive Nutzer" : "Neue Nutzer", color: c, data: s.daily.map((d) => d[key]) }];
    const inter = [
      { label: "Favoriten", key: "favorites" }, { label: "Angewendet", key: "applied" }, { label: "Quiz", key: "quiz" },
      { label: "Beiträge", key: "posts" }, { label: "Geteilt", key: "shares" },
    ].map((x) => ({ ...x, data: s.daily.map((d) => d[x.key]) }));
    const reactions = Object.entries(s.reactions || {});

    view().innerHTML = head("Zitat des Tages · Statistik", `Stand ${longDay(s.today)} · ${fmt(s.bots)} Bots herausgerechnet`) + `
      <div class="tiles">
        ${tile("Nutzer gesamt", fmt(s.users_total), `+${fmt(s.new_today)} heute`, "accent-zitat")}
        ${tile("Neu (7 / 30 Tage)", `${fmt(s.new_7)} / ${fmt(s.new_30)}`, "", "accent-zitat")}
        ${tile("Aktiv heute", fmt(s.active_today), "", "accent-zitat")}
        ${tile("Aktiv (7 / 30 Tage)", `${fmt(s.active_7)} / ${fmt(s.active_30)}`, "", "accent-zitat")}
        ${tile("Bindung (aktiv heute / 30 Tage)", s.active_30 ? pct(Math.round((100 * s.active_today) / s.active_30)) : "–", "Anteil der Monatsnutzer, die heute da waren", "accent-zitat")}
      </div>
      <h2 class="section-title">Wiederkehr nach der Registrierung</h2>
      <div class="tiles">
        ${tile("Am nächsten Tag", pct(r.d1), `von ${fmt(r.d1_n)} Neuen (letzte 90 Tage)`)}
        ${tile("In Woche 2", pct(r.d7), `von ${fmt(r.d7_n)} Neuen`)}
        ${tile("Nach 30 Tagen", pct(r.d30), `von ${fmt(r.d30_n)} Neuen`)}
      </div>
      ${rangeHead("Verlauf")}
      <div class="charts">
        ${trendPanel({ id: "z-active", title: "Aktive Nutzer pro Tag", wide: true, days, unit: "Aktive Nutzer", agg: "avg", series: daily("active") })}
        ${trendPanel({ id: "z-signups", title: "Neue Registrierungen pro Tag", wide: true, days, unit: "Neue Nutzer", series: daily("signups") })}
        ${trendPanel({ id: "z-inter", title: "Aktionen pro Tag", desc: "Karte antippen, um nur diese Aktion zu sehen", wide: true, days, unit: "Aktionen", pick: true, color: c, series: inter })}
      </div>
      <h2 class="section-title">Verteilung</h2>
      <div class="charts">
        ${barsPanel("Aktivität nach Wochentag", "App-Öffnungen der letzten 90 Tage", s.weekday.map((d, i) => ({ label: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"][i], n: d.n })), p)}
        ${barsPanel("Wie oft kommen Nutzer?", "Aktive Tage pro Nutzer in den letzten 30 Tagen", s.active_days_30.map((d) => ({ label: d.bucket, n: d.n })), p)}
        ${barsPanel("Quiz-Ergebnisse", "Richtige Antworten pro Runde", s.quiz_scores.map((d) => ({ label: `${d.score}/5`, n: d.n })), p)}
        ${reactions.length ? barsPanel("Reaktionen im Feed", "", reactions.map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n), p) : ""}
      </div>
      <h2 class="section-title">Gesamt</h2>
      <div class="tiles">
        ${tile("Zitate in der Datenbank", fmt(t.quotes), `${fmt(s.planning.unused_quotes)} noch nie gezeigt/geplant`)}
        ${tile("Favoriten", fmt(t.favorites))}
        ${tile("Im Alltag angewendet", fmt(t.applied))}
        ${tile("Quiz-Runden", fmt(t.quiz))}
        ${tile("Beiträge im Feed", fmt(t.posts))}
        ${tile("Upvotes / Downvotes", `${fmt(t.votes_up)} / ${fmt(t.votes_down)}`)}
        ${tile("Reaktionen", fmt(t.reactions))}
        ${tile("Geteilt", fmt(t.shares))}
        ${tile("Duelle", fmt(t.duels), `${fmt(t.duels_done)} beendet`)}
        ${tile("Einladungen", fmt(t.invites))}
        ${tile("Freundschaften", fmt(t.friendships))}
        ${tile("Zitat-Vorschläge", fmt(t.suggestions), `${fmt(t.suggestions_accepted)} angenommen`)}
      </div>
      <div class="charts" style="margin-top:14px">
        <section class="panel wide"><h3>Beliebteste Zitate</h3><p class="desc">Nach Favoriten</p>
          ${table([{ label: "Zitat", get: (x) => x.text, clip: true }, { label: "Autor", get: (x) => x.author }, { label: "Favoriten", get: (x) => fmt(x.favs), num: true }], s.top_quotes)}</section>
        <section class="panel"><h3>Beliebteste Autoren</h3><p class="desc">Nach Favoriten</p>
          ${table([{ label: "Autor", get: (x) => x.author }, { label: "Favoriten", get: (x) => fmt(x.favs), num: true }], s.top_authors)}</section>
        <section class="panel"><h3>Top-Nutzer</h3><p class="desc">Nach Punkten</p>
          ${table([{ label: "Nutzer", get: (x) => x.username }, { label: "Punkte", get: (x) => fmt(x.points), num: true }, { label: "Aktive Tage", get: (x) => fmt(x.days), num: true }], s.top_users)}</section>
      </div>`;

    drawTrends();
  }

  // ---------- Statistik: Wort
  async function renderWortStats() {
    const p = "wort";
    view().innerHTML = head("Wort des Tages · Statistik") + loading();
    const s = await loadStats(p);
    if (!s) { view().innerHTML = head("Wort des Tages · Statistik") + `<div class="note-box">${esc(statsError[p])}</div>`; return; }
    const t = s.totals, r = s.retention, n = s.notifications;
    const days = s.daily.map((d) => d.day), c = PROJECTS[p].color;
    const daily = (key) => [{ key, label: key === "active" ? "Aktive Nutzer" : "Neue Nutzer", color: c, data: s.daily.map((d) => d[key]) }];
    const inter = [
      { label: "Wort verwendet", key: "used" }, { label: "Favoriten", key: "favorites" }, { label: "Eigene Wörter", key: "personal" },
      { label: "Bewertungen", key: "votes" }, { label: "Erinnerung geöffnet", key: "notif_clicks" },
    ].map((x) => ({ ...x, data: s.daily.map((d) => d[x.key]) }));
    const notifTotal = (n.enabled || 0) + (n.disabled || 0);

    view().innerHTML = head("Wort des Tages · Statistik", `Stand ${longDay(s.today)}`) + `
      <div class="tiles">
        ${tile("Nutzer gesamt", fmt(s.users_total), `+${fmt(s.new_today)} heute`, "accent-wort")}
        ${tile("Neu (7 / 30 Tage)", `${fmt(s.new_7)} / ${fmt(s.new_30)}`, "", "accent-wort")}
        ${tile("Aktiv heute", fmt(s.active_today), "", "accent-wort")}
        ${tile("Aktiv (7 / 30 Tage)", `${fmt(s.active_7)} / ${fmt(s.active_30)}`, "", "accent-wort")}
        ${tile("Bindung (aktiv heute / 30 Tage)", s.active_30 ? pct(Math.round((100 * s.active_today) / s.active_30)) : "–", "Anteil der Monatsnutzer, die heute da waren", "accent-wort")}
        ${tile("Erinnerung aktiv", notifTotal ? pct(Math.round((100 * n.enabled) / notifTotal)) : "–", `${fmt(n.enabled)} von ${fmt(notifTotal)} Nutzern`, "accent-wort")}
      </div>
      <h2 class="section-title">Wiederkehr nach der Registrierung</h2>
      <div class="tiles">
        ${tile("Am nächsten Tag", pct(r.d1), `von ${fmt(r.d1_n)} Neuen (letzte 90 Tage)`)}
        ${tile("In Woche 2", pct(r.d7), `von ${fmt(r.d7_n)} Neuen`)}
        ${tile("Nach 30 Tagen", pct(r.d30), `von ${fmt(r.d30_n)} Neuen`)}
      </div>
      <p class="muted small" style="margin-top:8px">Der genaue Verlauf der App-Starts wird erst seit Einrichtung des Dashboards gespeichert; ältere Tage sind aus der Nutzung rekonstruiert und eher zu niedrig.</p>
      ${rangeHead("Verlauf")}
      <div class="charts">
        ${trendPanel({ id: "w-active", title: "Aktive Nutzer pro Tag", wide: true, days, unit: "Aktive Nutzer", agg: "avg", series: daily("active") })}
        ${trendPanel({ id: "w-signups", title: "Neue Registrierungen pro Tag", wide: true, days, unit: "Neue Nutzer", series: daily("signups") })}
        ${trendPanel({ id: "w-inter", title: "Aktionen pro Tag", desc: "Karte antippen, um nur diese Aktion zu sehen", wide: true, days, unit: "Aktionen", pick: true, color: c, series: inter })}
      </div>
      <h2 class="section-title">Verteilung</h2>
      <div class="charts">
        ${barsPanel("Aktivität nach Wochentag", "App-Öffnungen der letzten 90 Tage", s.weekday.map((d, i) => ({ label: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"][i], n: d.n })), p)}
        ${barsPanel("Wie oft kommen Nutzer?", "Aktive Tage pro Nutzer in den letzten 30 Tagen", s.active_days_30.map((d) => ({ label: d.bucket, n: d.n })), p)}
        ${barsPanel("Level der Nutzer", "", s.levels.map((d) => ({ label: LEVELS[d.level] || d.level, n: d.n })), p)}
        ${barsPanel("Aktuelle Serien", "Tage in Folge geöffnet", s.streaks.map((d) => ({ label: d.bucket, n: d.n })), p)}
        ${barsPanel("Uhrzeit der Erinnerung", "Nutzer mit aktiver Erinnerung", (n.by_hour || []).map((d) => ({ label: `${d.hour} Uhr`, n: d.n })), p)}
      </div>
      <h2 class="section-title">Gesamt</h2>
      <div class="tiles">
        ${tile("Erschienene Wörter", fmt(t.words), `${fmt(t.community_words)} aus der Community`)}
        ${tile("Wort verwendet", fmt(t.used))}
        ${tile("Favoriten", fmt(t.favorites))}
        ${tile("Eigene Wörter", fmt(t.personal))}
        ${tile("Bewertungen", fmt(t.votes))}
        ${tile("Erinnerung geöffnet", fmt(t.notif_clicks))}
        ${tile("Freundschaften", fmt(t.friendships))}
        ${tile("Wort-Vorschläge", fmt(t.suggestions), `${fmt(t.suggestions_accepted)} angenommen`)}
        ${tile("App-Ideen", fmt(t.ideas))}
      </div>
      <div class="charts" style="margin-top:14px">
        <section class="panel"><h3>Am häufigsten verwendet</h3>
          ${table([{ label: "Wort", get: (x) => x.wort }, { label: "Datum", get: (x) => shortDay(x.datum) }, { label: "Verwendet", get: (x) => fmt(x.n), num: true }], s.top_used)}</section>
        <section class="panel"><h3>Am häufigsten favorisiert</h3>
          ${table([{ label: "Wort", get: (x) => x.wort }, { label: "Datum", get: (x) => shortDay(x.datum) }, { label: "Favoriten", get: (x) => fmt(x.n), num: true }], s.top_favorites)}</section>
        <section class="panel wide"><h3>Top-Nutzer</h3><p class="desc">Nach Erfahrungspunkten</p>
          ${table([{ label: "Nutzer", get: (x) => x.name }, { label: "Level", get: (x) => LEVELS[x.level_key] || x.level_key }, { label: "XP", get: (x) => fmt(x.xp), num: true }, { label: "Beste Serie", get: (x) => fmt(x.best_streak), num: true }], s.top_users)}</section>
      </div>`;

    drawTrends();
  }

  // ---------- Planung: Zitat
  const zitatPlanState = { from: null };
  async function renderZitatPlan() {
    const p = "zitat";
    const today = todayIso();
    if (!zitatPlanState.from) zitatPlanState.from = today;
    const from = zitatPlanState.from, to = shiftIso(from, 59);
    const toolbar = `<div class="toolbar">
      <button class="btn small" data-shift="-60">← 60 Tage</button>
      <button class="btn small" data-shift="0">Heute</button>
      <button class="btn small" data-shift="60">60 Tage →</button>
      ${jumpControls(from)}
      <button class="btn small primary" data-add>+ Zitat ohne Datum</button></div>`;
    view().innerHTML = head("Zitat des Tages · Planung", `${shortDay(from)} – ${shortDay(to)}`, toolbar) + loading();
    let rows;
    try { rows = await rpc(p, "admin_plan", { from_day: from, to_day: to }); }
    catch (e) { view().innerHTML = head("Zitat des Tages · Planung", "", toolbar) + `<div class="note-box">${esc(e.message)}</div>`; bindPlanToolbar(); return; }
    const byDay = Object.fromEntries((rows || []).map((r) => [r.day, r]));
    const list = [];
    for (let d = from; d <= to; d = shiftIso(d, 1)) list.push(byDay[d] || { day: d });
    const gaps = list.filter((r) => !r.text && r.day > today).length;

    view().innerHTML = head("Zitat des Tages · Planung", `${shortDay(from)} – ${shortDay(to)} · ${gaps ? `${gaps} offene Tage` : "alle Tage geplant"}`, toolbar) +
      `<div class="plan">${list.map((r) => `
        <div class="plan-row${r.text ? "" : " gap"}${r.day === today ? " today" : ""}" data-day="${r.day}" tabindex="0">
          <div class="date"><b>${wdDay(r.day)}</b>${r.day === today ? "heute" : ""}</div>
          <div class="content">${r.kracher ? `<div class="kracher${r.text && !r.funny ? " bad-text" : ""}">☺ Freitags-Kracher${r.text && !r.funny ? " – aber kein lustiges Zitat" : ""}</div>` : ""}<div class="main">${r.text ? esc(r.text) : (r.day < today ? "Zufälliges Zitat (beim Abruf vergeben)" : "Noch nicht geplant – wird sonst automatisch gewählt")}</div>
            ${r.text ? `<div class="by">— ${esc(r.author)}${r.source ? ` · ${esc(r.source)}` : ""}${r.year ? ` · ${esc(r.year)}` : ""}</div>` : ""}
            ${r.meme ? `<div class="by meme">Meme: ${esc(r.meme)}</div>` : ""}</div>
          <span class="muted small">${r.text ? "Bearbeiten" : "Planen"}</span>
        </div>`).join("")}</div>`;
    bindPlanToolbar();
    view().querySelectorAll(".plan-row").forEach((el) => {
      const open = () => editZitatDay(byDay[el.dataset.day] || { day: el.dataset.day });
      el.addEventListener("click", open);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    });

    function bindPlanToolbar() {
      view().querySelectorAll("[data-shift]").forEach((b) => b.addEventListener("click", () => {
        const n = Number(b.dataset.shift);
        zitatPlanState.from = n === 0 ? todayIso() : shiftIso(zitatPlanState.from, n);
        renderZitatPlan();
      }));
      bindJump("zitat", zitatPlanState, renderZitatPlan);
      view().querySelector("[data-add]")?.addEventListener("click", addZitatWithoutDay);
    }
  }

  // Datum anspringen und zur nächsten freien Stelle springen (für beide Planungen)
  const jumpControls = (from) => `
    <input type="date" data-jump value="${from}" aria-label="Zu Datum springen" style="width:auto;padding:6px 10px">
    <button class="btn small" data-gap>Nächste Lücke</button>`;

  function bindJump(p, state, render) {
    view().querySelector("[data-jump]")?.addEventListener("change", (e) => {
      if (!e.target.value) return;
      state.from = e.target.value;
      render();
    });
    view().querySelector("[data-gap]")?.addEventListener("click", async () => {
      const s = await loadStats(p, true);
      const gap = s?.planning?.first_gap;
      if (!gap) return toast("Keine Lücke in den nächsten 2 Jahren");
      state.from = shiftIso(gap, -3) < todayIso() ? todayIso() : shiftIso(gap, -3);
      render();
    });
  }

  const quoteFields = (q = {}) => [
    { name: "text", label: "Zitat", type: "textarea", value: q.text, required: true },
    [{ name: "author", label: "Autor", value: q.author, required: true }, { name: "year", label: "Jahr", value: q.year, placeholder: "z. B. 1903" }],
    { name: "source", label: "Quelle", value: q.source, placeholder: "Werk, Rede, Brief …" },
    { name: "explanation", label: "Zum Zitat (Erklärung)", type: "textarea", value: q.explanation },
    { name: "meme", label: "Meme des Tages (Jugendsprache)", type: "textarea", value: q.meme, placeholder: "Dasselbe Zitat in Jugendsprache – erscheint, wenn man in der App auf „Zitat des Tages“ tippt" },
    { name: "funny", label: "Art", type: "select", value: (q.funny ?? q.kracher) ? "1" : "0",
      options: [{ value: "0", label: "Normales Zitat" }, { value: "1", label: "Lustig – Freitags-Kracher" }],
      help: "Freitage (außer Feiertage) bekommen automatisch lustige Zitate, alle anderen Tage normale." },
  ];
  const quoteExtras = (d) => ({ p_meme: nullIfEmpty(d.meme), p_funny: d.funny === "1" });

  function editZitatDay(r) {
    formDialog({
      title: `Zitat für ${longDay(r.day)}`,
      fields: quoteFields(r),
      danger: r.text ? "Tag leeren" : null,
      onSubmit: async (d) => {
        await rpc("zitat", "admin_set_day", { p_day: r.day, p_text: d.text, p_author: d.author, p_source: nullIfEmpty(d.source), p_year: nullIfEmpty(d.year), p_explanation: nullIfEmpty(d.explanation), ...quoteExtras(d) });
        toast("Gespeichert");
        stats.zitat = null;
        renderZitatPlan();
      },
      onDanger: async () => {
        if (!confirm("Diesen Tag wirklich leeren? Das Zitat bleibt in der Datenbank.")) throw new Error("Abgebrochen");
        await rpc("zitat", "admin_clear_day", { p_day: r.day });
        toast("Tag geleert");
        renderZitatPlan();
      },
    });
  }

  function addZitatWithoutDay() {
    formDialog({
      title: "Neues Zitat",
      intro: `<p class="muted small">Ohne Datum kommt es in den Pool und wird an einem freien Tag automatisch gezeigt.</p>`,
      fields: quoteFields(),
      submit: "Hinzufügen",
      onSubmit: async (d) => {
        await rpc("zitat", "admin_add_quote", { p_text: d.text, p_author: d.author, p_source: nullIfEmpty(d.source), p_day: null, p_year: nullIfEmpty(d.year), p_explanation: nullIfEmpty(d.explanation), ...quoteExtras(d) });
        toast("Zitat hinzugefügt");
        stats.zitat = null;
      },
    });
  }

  // ---------- Vorschläge: Zitat
  async function renderZitatSuggestions() {
    const p = "zitat";
    view().innerHTML = head("Zitat des Tages · Vorschläge") + loading();
    let rows;
    try { rows = await api(p, "suggestions?select=id,text,author,source,created_at,profiles(username)&status=eq.pending&order=created_at.asc"); }
    catch (e) { view().innerHTML = head("Zitat des Tages · Vorschläge") + `<div class="note-box">${esc(e.message)}</div>`; return; }
    view().innerHTML = head("Zitat des Tages · Vorschläge", `${rows.length} offen`) + (rows.length ? `<div class="list">${rows.map((r) => `
      <article class="item" data-id="${r.id}">
        <div class="meta">von ${esc(r.profiles?.username || "?")} · ${dateTime(r.created_at)}</div>
        <div class="body">„${esc(r.text)}“<br><span class="muted">— ${esc(r.author)}${r.source ? ` · ${esc(r.source)}` : ""}</span></div>
        <div class="actions"><button class="btn small good" data-accept>Annehmen</button><button class="btn small" data-edit>Bearbeiten</button><button class="btn small danger" data-reject>Ablehnen</button></div>
      </article>`).join("")}</div>` : `<p class="empty">Keine offenen Vorschläge.</p>`);
    view().querySelectorAll(".item").forEach((el) => {
      const id = Number(el.dataset.id);
      const r = rows.find((x) => x.id === id);
      el.querySelector("[data-edit]").onclick = () => formDialog({
        title: "Vorschlag bearbeiten",
        intro: `<p class="muted small">Zum Beispiel Rechtschreibung korrigieren – danach annehmen.</p>`,
        fields: [
          { name: "text", label: "Zitat", type: "textarea", value: r.text, required: true },
          [{ name: "author", label: "Autor", value: r.author, required: true }, { name: "source", label: "Quelle", value: r.source }],
        ],
        onSubmit: async (d) => {
          await api(p, `suggestions?id=eq.${id}`, { method: "PATCH", body: { text: d.text, author: d.author, source: nullIfEmpty(d.source) }, prefer: "return=minimal" });
          toast("Vorschlag geändert");
          renderZitatSuggestions();
        },
      });
      const act = async (accept) => {
        el.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        try {
          await rpc(p, "review_suggestion", { p_id: id, p_accept: accept });
          toast(accept ? "Angenommen – das Zitat ist jetzt im Pool" : "Abgelehnt");
          el.remove();
          stats.zitat = null; loadStats("zitat");
        } catch (e) { toast(e.message, true); el.querySelectorAll("button").forEach((b) => { b.disabled = false; }); }
      };
      el.querySelector("[data-accept]").onclick = () => act(true);
      el.querySelector("[data-reject]").onclick = () => act(false);
    });
  }

  // ---------- Meldungen: Zitat (Beitrag, Profil, Kommentar) – annehmen/ablehnen mit Nachrichten, Historie je Person
  const REPORT_KINDS = { post: "Beitragsmeldung", profile: "Profilmeldung", comment_post: "Kommentarmeldung · Beitrag", comment_video: "Kommentarmeldung · Video", comment_author: "Kommentarmeldung · Autor" };
  const reportThing = (k) => k === "post" ? "Beitrag" : k === "profile" ? "Profil" : "Kommentar";
  const reportOutcome = (r) => r.decision === "accepted"
    ? "Angenommen · " + ([{ deleted: "Inhalt entfernt", warned: "verwarnt", deleted_warned: "Inhalt entfernt und verwarnt" }[r.measure], r.ban].filter(Boolean).join(" · ") || "ohne Maßnahme")
    : r.decision === "rejected" ? "Abgelehnt" : "Erledigt";
  // Videos haben eine eigene Seite; alles andere gibt es nur in der App
  const reportLink = (r) => {
    if (!r.target_exists || !String(r.link || "").startsWith("video:")) return "";
    const file = r.link.slice(6), t = file.replace(/^videos\/(animation\/)?/, "").replace(/\.[^.]+$/, "");
    const slug = file.startsWith("videos/animation/") ? "animation-" + videoSlug(t.replace(/ – /g, " ")) : videoSlug(t);
    return `<a class="btn small ghost" href="https://wortdestages.eu/video/?${slug}" target="_blank" rel="noopener">Video ansehen ↗</a>`;
  };
  const reportName = (id, name) => id ? `<button class="linkish" type="button" data-user="${esc(id)}" title="Meldungen und Sperren">${esc(name || "?")}</button>` : esc(name || "?");

  const reportCard = (r, i) => `
    <article class="item report" data-i="${i}">
      <div class="meta"><b class="r-kind">${esc(REPORT_KINDS[r.kind] || "Meldung")}</b> · zuletzt ${dateTime(r.last_at)}${r.context ? ` · ${esc(r.context)}` : ""}</div>
      <div>${reportName(r.user_id, r.username)} <span class="muted small">insgesamt ${fmt(r.user_reports)}× gemeldet, ${fmt(r.user_accepted)}× angenommen</span>${r.user_banned ? ` <b class="r-kind">derzeit gesperrt</b>` : ""}</div>
      ${r.snapshot ? `<div class="body">„${esc(r.snapshot)}“</div>` : ""}
      ${!r.target_exists && r.kind !== "profile" ? `<div class="meta">Der Inhalt ist inzwischen gelöscht.</div>` : ""}
      <div class="r-reasons">${r.reports.map((m) => `<div>${reportName(m.user_id, m.username)}: ${esc(m.reason)} <span class="muted small">${dateTime(m.created_at)}</span></div>`).join("")}</div>
      ${r.status === "done" ? `<div class="meta"><b>${esc(reportOutcome(r))}</b>${r.decided_at ? ` · ${dateTime(r.decided_at)}` : ""}${r.decided_by ? ` · ${esc(r.decided_by)}` : ""}</div>
        ${r.reporter_note ? `<div class="meta">An Meldende: ${esc(r.reporter_note)}</div>` : ""}${r.user_note ? `<div class="meta">An ${esc(r.username || "?")}: ${esc(r.user_note)}</div>` : ""}` : ""}
      <div class="actions">${reportLink(r)}${r.status === "open" ? `<button class="btn small danger" data-accept>Annehmen</button><button class="btn small" data-reject>Ablehnen</button>` : ""}</div>
      <form class="reply" hidden></form>
    </article>`;

  // Sperren: feste Dauern in Tagen, eigene Anzahl oder unbegrenzt
  const BAN_DAYS = [["1", "1 Tag"], ["3", "3 Tage"], ["7", "7 Tage"], ["30", "30 Tage"], ["90", "90 Tage"], ["365", "1 Jahr"], ["own", "Eigene Anzahl an Tagen"], ["", "Unbegrenzt"]];
  const banHours = (days, own) => {
    if (days === "") return null;
    const n = Number(days === "own" ? own : days);
    if (!Number.isInteger(n) || n < 1 || n > 3650) throw new Error("Bitte eine Anzahl an Tagen zwischen 1 und 3650 eingeben.");
    return n * 24;
  };
  const banDialog = (id, name, done) => formDialog({
    title: `${name} sperren`, submit: "Sperren",
    intro: `<p class="muted small">Lesen und Kartei spielen geht weiter, schreiben, bewerten und verschicken nicht. Die Dauer steht automatisch in der Mitteilung.</p>`,
    fields: [
      { name: "days", label: "Dauer", type: "select", value: "7", options: BAN_DAYS.map(([value, label]) => ({ value, label })) },
      { name: "own", label: "Anzahl an Tagen", type: "number", min: 1, value: "" },
      { name: "note", label: `Nachricht an ${name}`, type: "textarea", value: "Du hast gegen unsere Regeln verstoßen." },
    ],
    onOpen: (form) => {
      const own = form.elements.own.closest("label"), show = () => { own.hidden = form.elements.days.value !== "own"; };
      form.elements.days.onchange = show; show();
    },
    onSubmit: async (d) => {
      await rpc("zitat", "admin_ban_user", { p_user: id, p_hours: banHours(d.days, d.own), p_note: d.note });
      toast(`${name} ist gesperrt`);
      await done();
    },
  });

  function bindReports(root, rows, reload) {
    root.querySelectorAll("[data-user]").forEach((b) => { b.onclick = () => renderUserReports(b.dataset.user, reload); });
    root.querySelectorAll(".item.report").forEach((el) => {
      const r = rows[Number(el.dataset.i)], form = el.querySelector("form.reply");
      const open = (accept) => {
        const what = reportThing(r.kind), canDelete = r.kind !== "profile" && r.target_exists;
        const quoted = r.snapshot && r.kind !== "profile" ? ` („${r.snapshot.slice(0, 80)}${r.snapshot.length > 80 ? "…" : ""}“)` : "";
        form.innerHTML = `
          ${accept ? `<div class="r-measures">${canDelete ? `<label><input type="checkbox" name="del" checked> ${what} entfernen</label>` : ""}
            <label><input type="checkbox" name="warn"${canDelete ? "" : " checked"}> ${esc(r.username || "Person")} verwarnen</label>
            <label><input type="checkbox" name="ban"> ${esc(r.username || "Person")} sperren</label></div>
            <div class="row" data-banbox><label>Dauer<select name="days">${BAN_DAYS.map(([v, l]) => `<option value="${v}"${v === "7" ? " selected" : ""}>${l}</option>`).join("")}</select></label><label data-ownbox>Anzahl an Tagen<input type="number" name="own" min="1" max="3650"></label></div>
            <label data-userbox>Nachricht an ${esc(r.username || "die gemeldete Person")}<textarea name="user" maxlength="600"></textarea></label>` : ""}
          <label>Nachricht an ${r.reports.length === 1 ? esc(r.reports[0].username || "die meldende Person") + " (hat gemeldet)" : `die ${r.reports.length} Meldenden`}<textarea name="reporter" maxlength="600"></textarea></label>
          <p class="muted small">Leere Felder werden nicht verschickt. Wer gemeldet hat, erfährt die gemeldete Person nicht.</p>
          <div class="actions"><button class="btn small ${accept ? "danger" : "primary"}" type="submit">${accept ? "Annehmen" : "Ablehnen"}</button><button class="btn small ghost" type="button" data-cancel>Abbrechen</button></div>`;
        form.hidden = false;
        const f = form.elements, touched = {};
        // Vorschlagstexte folgen der Maßnahme, bis man selbst etwas schreibt
        const suggest = () => {
          const del = !!f.del?.checked, warn = !!f.warn?.checked, ban = !!f.ban?.checked;
          if (!touched.reporter) f.reporter.value = !accept ? "Danke für deine Meldung. Wir haben sie geprüft und keinen Verstoß gegen unsere Regeln gefunden."
            : del ? `Danke für deine Meldung. Wir haben sie geprüft und den ${what} entfernt.`
            : ban ? "Danke für deine Meldung. Wir haben sie geprüft und die Person gesperrt."
            : warn ? "Danke für deine Meldung. Wir haben sie geprüft und die Person verwarnt."
            : "Danke für deine Meldung. Wir haben sie geprüft und angenommen.";
          if (!accept) return;
          form.querySelector("[data-userbox]").hidden = !del && !warn && !ban;
          form.querySelector("[data-banbox]").hidden = !ban;
          form.querySelector("[data-ownbox]").hidden = f.days.value !== "own";
          if (!touched.user) f.user.value = del && warn ? `Dein ${what}${quoted} hat gegen unsere Regeln verstoßen. Wir haben ihn entfernt und verwarnen dich hiermit.`
            : del ? `Dein ${what}${quoted} hat gegen unsere Regeln verstoßen. Deshalb haben wir ihn entfernt.`
            : `Dein ${what}${quoted} verstößt gegen unsere Regeln. Bitte achte künftig darauf, respektvoll zu bleiben.`;
        };
        suggest();
        f.reporter.oninput = () => { touched.reporter = true; };
        if (f.user) f.user.oninput = () => { touched.user = true; };
        [f.del, f.warn, f.ban, f.days].forEach((c) => { if (c) c.onchange = suggest; });
        form.querySelector("[data-cancel]").onclick = () => { form.hidden = true; };
        form.onsubmit = async (ev) => {
          ev.preventDefault();
          const del = !!f.del?.checked, warn = !!f.warn?.checked, ban = !!f.ban?.checked;
          form.querySelectorAll("button").forEach((b) => { b.disabled = true; });
          try {
            await rpc("zitat", "admin_decide_report", { p_target: r.target, p_accept: accept, p_delete: del, p_warn: warn,
              p_reporter_note: f.reporter.value, p_user_note: accept && (del || warn || ban) ? f.user.value : "",
              p_ban: ban, p_ban_hours: ban ? banHours(f.days.value, f.own.value) : null });
            toast(accept ? "Meldung angenommen" : "Meldung abgelehnt");
            stats.zitat = null; loadStats("zitat");
            await reload();
          } catch (e) { toast(e.message, true); form.querySelectorAll("button").forEach((b) => { b.disabled = false; }); }
        };
      };
      const yes = el.querySelector("[data-accept]"), no = el.querySelector("[data-reject]");
      if (yes) yes.onclick = () => open(true);
      if (no) no.onclick = () => open(false);
    });
  }

  let reportTab = "open";
  async function renderZitatReports() {
    const title = "Zitat des Tages · Meldungen";
    view().innerHTML = head(title) + loading();
    let rows;
    try { rows = await rpc("zitat", "admin_report_cases", { p_status: reportTab }); }
    catch (e) { view().innerHTML = head(title) + `<div class="note-box">${esc(e.message)}</div>`; return; }
    view().innerHTML = head(title, `${rows.length} ${reportTab === "open" ? "offen" : "erledigt"} · Klick auf einen Namen zeigt die Historie`)
      + `<div class="actions r-tabs"><button class="btn small${reportTab === "open" ? " primary" : ""}" data-tab="open">Offen</button><button class="btn small${reportTab === "done" ? " primary" : ""}" data-tab="done">Erledigt</button></div>`
      + (rows.length ? `<div class="list">${rows.map(reportCard).join("")}</div>` : `<p class="empty">${reportTab === "open" ? "Keine offenen Meldungen." : "Noch keine erledigten Meldungen."}</p>`);
    view().querySelectorAll("[data-tab]").forEach((b) => { b.onclick = () => { reportTab = b.dataset.tab; renderZitatReports(); }; });
    bindReports(view(), rows, renderZitatReports);
  }

  // Historie einer Person: gegen sie und von ihr
  async function renderUserReports(id, back = renderZitatReports) {
    view().innerHTML = head("Historie der Meldungen") + loading();
    let h;
    try { h = await rpc("zitat", "admin_user_reports", { p_user: id }); }
    catch (e) { view().innerHTML = head("Historie der Meldungen") + `<div class="note-box">${esc(e.message)}</div>`; return; }
    const ok = h.against.filter((r) => r.decision === "accepted"), live = h.bans.find((b) => b.active), again = () => renderUserReports(id, back);
    view().innerHTML = head(`Meldungen · ${h.username}`, `${fmt(h.against.reduce((a, r) => a + r.reports.length, 0))}× gemeldet · ${ok.length} angenommen · ${ok.filter((r) => /warned/.test(r.measure || "")).length} Verwarnungen · ${h.made.length} selbst abgegeben`)
      + `<div class="actions r-tabs"><button class="btn small" data-back>‹ Zurück</button></div>
      ${h.can_ban ? `<section class="panel r-ban"><b>${!live ? "Nicht gesperrt" : live.until ? `Gesperrt bis ${dateTime(live.until)}` : "Unbegrenzt gesperrt"}</b>
        ${h.bans.map((b) => `<div class="meta">${dateTime(b.created_at)}: ${b.until ? `bis ${dateTime(b.until)}` : "unbegrenzt"}${b.lifted_at ? `, beendet ${dateTime(b.lifted_at)}` : ""}${b.by ? ` · ${esc(b.by)}` : ""}${b.reason ? `<br>${esc(b.reason)}` : ""}</div>`).join("")}
        <div class="actions"><button class="btn small danger" data-ban>${live ? "Dauer ändern" : "Sperren"}</button>${live ? `<button class="btn small" data-unban>Sperre aufheben</button>` : ""}</div></section>` : ""}
      <h2 class="sec-title">Gemeldet worden</h2>` + (h.against.length ? `<div class="list">${h.against.map(reportCard).join("")}</div>` : `<p class="empty">Noch nie gemeldet.</p>`)
      + `<h2 class="sec-title">Selbst gemeldet</h2>` + (h.made.length ? `<div class="list">${h.made.map((m) => `
        <article class="item"><div class="meta"><b class="r-kind">${esc(REPORT_KINDS[m.kind] || "Meldung")}</b> · ${dateTime(m.created_at)} · ${m.status === "open" ? "offen" : m.decision === "accepted" ? "angenommen" : m.decision === "rejected" ? "abgelehnt" : "erledigt"}</div>
        <div>${reportThing(m.kind)} von ${reportName(m.user_id, m.username)}</div>${m.snapshot ? `<div class="body">„${esc(m.snapshot)}“</div>` : ""}<div class="meta">Grund: ${esc(m.reason)}</div></article>`).join("")}</div>` : `<p class="empty">Hat noch nichts gemeldet.</p>`);
    view().querySelector("[data-back]").onclick = () => back();
    if (h.can_ban) view().querySelector("[data-ban]").onclick = () => banDialog(id, h.username, again);
    if (h.can_ban && live) view().querySelector("[data-unban]").onclick = async () => {
      try { await rpc("zitat", "admin_unban_user", { p_user: id }); toast("Sperre aufgehoben"); await again(); } catch (e) { toast(e.message, true); }
    };
    bindReports(view(), h.against, () => renderUserReports(id, back));
  }

  // ---------- App-Ideen: Zitat
  async function renderZitatIdeas() {
    const p = "zitat";
    view().innerHTML = head("Zitat des Tages · App-Ideen") + loading();
    let rows;
    try { rows = await api(p, "ideas?select=id,text,created_at,profiles(username)&order=created_at.desc"); }
    catch (e) { view().innerHTML = head("Zitat des Tages · App-Ideen") + `<div class="note-box">${esc(e.message)}</div>`; return; }
    view().innerHTML = head("Zitat des Tages · App-Ideen", `${rows.length} Ideen`) + (rows.length ? `<div class="list">${rows.map((r) => `
      <article class="item" data-id="${r.id}">
        <div class="meta">von ${esc(r.profiles?.username || "?")} · ${dateTime(r.created_at)}</div>
        <div class="body">${esc(r.text)}</div>
        <div class="actions"><button class="btn small" data-done>Erledigt – entfernen</button></div>
      </article>`).join("")}</div>` : `<p class="empty">Keine App-Ideen.</p>`);
    view().querySelectorAll(".item").forEach((el) => {
      el.querySelector("[data-done]").onclick = async () => {
        try {
          await api(p, `ideas?id=eq.${Number(el.dataset.id)}`, { method: "DELETE" });
          el.remove(); toast("Entfernt");
          stats.zitat = null; loadStats("zitat");
        } catch (e) { toast(e.message, true); }
      };
    });
  }

  // ---------- Neue Nutzer: Zitat
  async function renderZitatUsers() {
    const p = "zitat";
    view().innerHTML = head("Zitat des Tages · Neue Nutzer") + loading();
    let rows;
    try { rows = await rpc(p, "admin_new_users", { p_days: 30 }); }
    catch (e) { view().innerHTML = head("Zitat des Tages · Neue Nutzer") + `<div class="note-box">${esc(e.message)}</div>`; return; }
    view().innerHTML = head("Zitat des Tages · Neue Nutzer", `${rows.length} in den letzten 30 Tagen`) + `<section class="panel">${table([
      { label: "Nutzer", html: (x) => `${esc(x.avatar && !/^(ADMIN|B_)/.test(x.avatar) ? x.avatar : "")} ${esc(x.username)}` },
      { label: "E-Mail", get: (x) => x.email },
      { label: "Registriert", get: (x) => dateTime(x.created_at) },
      { label: "Zuletzt aktiv", get: (x) => (x.last_seen ? shortDay(x.last_seen) : "–") },
      { label: "Punkte", get: (x) => fmt(x.points), num: true },
      { label: "Bestätigt", get: (x) => (x.confirmed ? "✓" : "–") },
    ], rows, "Keine neuen Nutzer.")}</section>`;
  }

  // ---------- Planung: Wort
  const wortPlanState = { from: null };
  async function renderWortPlan() {
    const p = "wort";
    const today = todayIso();
    if (!wortPlanState.from) wortPlanState.from = today;
    const from = wortPlanState.from, to = shiftIso(from, 59);
    const toolbar = `<div class="toolbar">
      <button class="btn small" data-shift="-60">← 60 Tage</button>
      <button class="btn small" data-shift="0">Heute</button>
      <button class="btn small" data-shift="60">60 Tage →</button>
      ${jumpControls(from)}</div>`;
    view().innerHTML = head("Wort des Tages · Planung", `${shortDay(from)} – ${shortDay(to)}`, toolbar) + loading();
    let rows;
    try {
      rows = await api(p, `words?select=id,wort,lautschrift,wortart,definition,beispielsatz,synonyme,datum,is_community&and=(datum.gte.${from},datum.lte.${to})&order=datum.asc`);
    } catch (e) { view().innerHTML = head("Wort des Tages · Planung", "", toolbar) + `<div class="note-box">${esc(e.message)}</div>`; bindToolbar(); return; }
    const byDay = Object.fromEntries(rows.map((r) => [r.datum, r]));
    const list = [];
    for (let d = from; d <= to; d = shiftIso(d, 1)) list.push(byDay[d] || { datum: d });
    const gaps = list.filter((r) => !r.wort && r.datum >= today).length;

    view().innerHTML = head("Wort des Tages · Planung", `${shortDay(from)} – ${shortDay(to)} · ${gaps ? `${gaps} offene Tage` : "alle Tage geplant"}`, toolbar) +
      `<div class="plan">${list.map((r) => `
        <div class="plan-row${r.wort ? "" : " gap"}${r.datum === today ? " today" : ""}" data-day="${r.datum}" tabindex="0">
          <div class="date"><b>${wdDay(r.datum)}</b>${r.datum === today ? "heute" : ""}</div>
          <div class="content"><div class="main">${r.wort ? `<strong>${esc(r.wort)}</strong> <span class="muted">${esc(r.wortart || "")}${r.is_community ? " · Community-Vorschlag" : ""}</span>` : "Noch kein Wort geplant"}</div>
            ${r.wort ? `<div class="by">${esc(r.definition)}</div>` : ""}</div>
          <span class="muted small">${r.wort ? "Bearbeiten" : "Planen"}</span>
        </div>`).join("")}</div>`;
    bindToolbar();
    view().querySelectorAll(".plan-row").forEach((el) => {
      const open = () => editWord(byDay[el.dataset.day] || { datum: el.dataset.day });
      el.addEventListener("click", open);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    });

    function bindToolbar() {
      view().querySelectorAll("[data-shift]").forEach((b) => b.addEventListener("click", () => {
        const n = Number(b.dataset.shift);
        wortPlanState.from = n === 0 ? todayIso() : shiftIso(wortPlanState.from, n);
        renderWortPlan();
      }));
      bindJump("wort", wortPlanState, renderWortPlan);
    }
  }

  const wordFields = (w = {}, withDate = true) => [
    [{ name: "wort", label: "Wort", value: w.wort, required: true }, { name: "wortart", label: "Wortart", value: w.wortart, placeholder: "Substantiv, Verb …" }],
    { name: "lautschrift", label: "Lautschrift", value: w.lautschrift, placeholder: "[…]" },
    { name: "definition", label: "Bedeutung", type: "textarea", value: w.definition, required: true },
    { name: "beispielsatz", label: "Beispielsatz", type: "textarea", value: w.beispielsatz },
    withDate
      ? [{ name: "synonyme", label: "Synonyme (mit Komma getrennt)", value: (w.synonyme || []).join(", ") }, { name: "datum", label: "Datum", type: "date", value: w.datum, required: true }]
      : { name: "synonyme", label: "Synonyme (mit Komma getrennt)", value: (w.synonyme || []).join(", ") },
  ];
  const synList = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);

  function editWord(w) {
    const exists = !!w.id;
    formDialog({
      title: exists ? `„${w.wort}“ bearbeiten` : `Wort für ${longDay(w.datum)}`,
      fields: wordFields(w),
      danger: exists ? "Löschen" : null,
      submit: exists ? "Speichern" : "Planen",
      onSubmit: async (d) => {
        const body = { wort: d.wort, wortart: nullIfEmpty(d.wortart), lautschrift: nullIfEmpty(d.lautschrift), definition: d.definition, beispielsatz: nullIfEmpty(d.beispielsatz), synonyme: synList(d.synonyme), datum: d.datum };
        if (exists) await api("wort", `words?id=eq.${encodeURIComponent(w.id)}`, { method: "PATCH", body, prefer: "return=minimal" });
        else await api("wort", "words", { method: "POST", body, prefer: "return=minimal" });
        toast(exists ? "Gespeichert" : "Wort geplant");
        stats.wort = null;
        renderWortPlan();
      },
      onDanger: async () => {
        if (!confirm(`„${w.wort}“ wirklich löschen?`)) throw new Error("Abgebrochen");
        await api("wort", `words?id=eq.${encodeURIComponent(w.id)}`, { method: "DELETE" });
        toast("Gelöscht");
        renderWortPlan();
      },
    });
  }

  async function firstFreeWordDay() {
    const s = await loadStats("wort");
    return s?.planning?.first_gap || shiftIso(todayIso(), 1);
  }

  // Erster Tag ab `from` ohne geplantes Wort
  async function nextFreeWordDay(from) {
    const taken = new Set((await api("wort", `words?select=datum&and=(datum.gte.${from},datum.lte.${shiftIso(from, 730)})`)).map((w) => w.datum));
    let d = from;
    while (taken.has(d)) d = shiftIso(d, 1);
    return d;
  }

  // ---------- Vorschläge: Wort
  async function renderWortSuggestions() {
    const p = "wort";
    view().innerHTML = head("Wort des Tages · Vorschläge") + loading();
    let rows;
    try { rows = await api(p, "word_suggestions?select=id,wort,begruendung,created_at,profiles(name)&status=eq.offen&order=created_at.asc"); }
    catch (e) { view().innerHTML = head("Wort des Tages · Vorschläge") + `<div class="note-box">${esc(e.message)}</div>`; return; }
    view().innerHTML = head("Wort des Tages · Vorschläge", `${rows.length} offen`) + (rows.length ? `<div class="list">${rows.map((r) => `
      <article class="item" data-id="${esc(r.id)}">
        <div class="meta">von ${esc(r.profiles?.name || "?")} · ${dateTime(r.created_at)} <span data-dupe></span></div>
        <div class="body"><strong>${esc(r.wort)}</strong><br><span class="muted">${esc(r.begruendung)}</span></div>
        <div class="actions"><button class="btn small good" data-accept>Annehmen …</button><button class="btn small" data-edit>Bearbeiten</button><button class="btn small danger" data-reject>Ablehnen …</button></div>
      </article>`).join("")}</div>` : `<p class="empty">Keine offenen Vorschläge.</p>`);

    view().querySelectorAll(".item").forEach((el) => {
      const r = rows.find((x) => String(x.id) === el.dataset.id);

      el.querySelector("[data-edit]").onclick = () => formDialog({
        title: "Vorschlag bearbeiten",
        intro: `<p class="muted small">Zum Beispiel Rechtschreibung korrigieren – danach annehmen.</p>`,
        fields: [
          { name: "wort", label: "Wort", value: r.wort, required: true },
          { name: "begruendung", label: "Begründung", type: "textarea", value: r.begruendung, required: true },
        ],
        onSubmit: async (d) => {
          await api(p, `word_suggestions?id=eq.${encodeURIComponent(r.id)}`, { method: "PATCH", body: { wort: d.wort, begruendung: d.begruendung }, prefer: "return=minimal" });
          toast("Vorschlag geändert");
          renderWortSuggestions();
        },
      });
      // Gab es das Wort schon?
      api(p, `words?select=datum&wort=ilike.${encodeURIComponent(r.wort)}`).then((hits) => {
        if (hits.length) el.querySelector("[data-dupe]").innerHTML = ` · <span style="color:var(--warn)">schon am ${hits.map((h) => shortDay(h.datum)).join(", ")} verwendet</span>`;
      }).catch(() => {});

      el.querySelector("[data-reject]").onclick = () => formDialog({
        title: `„${r.wort}“ ablehnen`,
        fields: [{ name: "note", label: "Begründung für den Nutzer (optional)", type: "textarea" }],
        submit: "Ablehnen",
        onSubmit: async (d) => {
          await rpc(p, "reject_suggestion", { p_suggestion_id: r.id, p_review_note: nullIfEmpty(d.note) });
          toast("Abgelehnt"); el.remove(); stats.wort = null; loadStats("wort");
        },
      });

      el.querySelector("[data-accept]").onclick = async () => {
        const datum = await firstFreeWordDay();
        const occupant = async (day) => (await api(p, `words?select=id,wort&datum=eq.${day}`))[0] || null;
        formDialog({
          title: `„${r.wort}“ annehmen`,
          intro: `<p class="muted small">Das Wort wird als Community-Wort eingeplant und der Nutzer bekommt Punkte. Du kannst jeden Tag wählen – auch einen, an dem schon ein Wort geplant ist.</p>`,
          fields: [
            [{ name: "wort", label: "Wort (Schreibweise prüfen)", value: r.wort, required: true }, { name: "wortart", label: "Wortart", placeholder: "Substantiv, Verb …" }],
            { name: "lautschrift", label: "Lautschrift" },
            { name: "definition", label: "Bedeutung", type: "textarea", required: true },
            { name: "beispielsatz", label: "Beispielsatz", type: "textarea" },
            [{ name: "synonyme", label: "Synonyme (mit Komma getrennt)" }, { name: "datum", label: "Datum", type: "date", value: datum, required: true, help: "Freier Tag" }],
            { name: "replace", label: "Wenn an diesem Tag schon ein Wort geplant ist", type: "select", value: "move", options: [
              { value: "move", label: "Bisheriges Wort auf den nächsten freien Tag verschieben" },
              { value: "delete", label: "Bisheriges Wort löschen und ersetzen" },
            ] },
            [{ name: "points", label: "Punkte für den Nutzer", type: "number", value: "20", min: 0 }, { name: "note", label: "Notiz an den Nutzer" }],
          ],
          submit: "Annehmen & planen",
          onOpen: (form) => {
            const input = form.querySelector('[name="datum"]');
            const help = form.querySelector('[data-help="datum"]');
            const check = async () => {
              if (!input.value) return;
              const o = await occupant(input.value).catch(() => null);
              help.innerHTML = o ? `<span style="color:var(--warn)">Belegt mit „${esc(o.wort)}“ – wird ersetzt (siehe unten)</span>` : "Freier Tag";
            };
            input.addEventListener("change", check);
            check();
          },
          onSubmit: async (d) => {
            // Schreibweise korrigiert? Dann zuerst den Vorschlag anpassen – die Datenbank übernimmt das Wort von dort.
            if (d.wort !== r.wort) {
              await api(p, `word_suggestions?id=eq.${encodeURIComponent(r.id)}`, { method: "PATCH", body: { wort: d.wort }, prefer: "return=minimal" });
            }
            // Tag belegt? Bisheriges Wort verschieben oder löschen.
            const o = await occupant(d.datum);
            let moved = "";
            if (o) {
              if (d.replace === "delete") {
                await api(p, `words?id=eq.${encodeURIComponent(o.id)}`, { method: "DELETE" });
              } else {
                const free = await nextFreeWordDay(shiftIso(d.datum, 1));
                await api(p, `words?id=eq.${encodeURIComponent(o.id)}`, { method: "PATCH", body: { datum: free }, prefer: "return=minimal" });
                moved = ` – „${o.wort}“ ist jetzt am ${shortDay(free)}`;
              }
            }
            await rpc(p, "accept_suggestion", {
              p_suggestion_id: r.id, p_lautschrift: nullIfEmpty(d.lautschrift), p_wortart: nullIfEmpty(d.wortart),
              p_definition: d.definition, p_beispielsatz: nullIfEmpty(d.beispielsatz), p_synonyme: synList(d.synonyme),
              p_datum: d.datum, p_points: Number(d.points) || 0, p_review_note: nullIfEmpty(d.note),
            });
            toast(`„${d.wort}“ für ${shortDay(d.datum)} geplant${moved}`);
            stats.wort = null;
            // Direkt zur Planung an diesem Tag springen
            wortPlanState.from = shiftIso(d.datum, -3) < todayIso() ? todayIso() : shiftIso(d.datum, -3);
            location.hash = "#wort-plan";
          },
        });
      };
    });
  }

  // ---------- App-Ideen: Wort
  async function renderWortIdeas() {
    const p = "wort";
    view().innerHTML = head("Wort des Tages · App-Ideen") + loading();
    let rows;
    try { rows = await api(p, "app_ideas?select=id,title,body,created_at,profiles(name)&status=eq.offen&order=created_at.asc"); }
    catch (e) { view().innerHTML = head("Wort des Tages · App-Ideen") + `<div class="note-box">${esc(e.message)}</div>`; return; }
    view().innerHTML = head("Wort des Tages · App-Ideen", `${rows.length} offen`) + (rows.length ? `<div class="list">${rows.map((r) => `
      <article class="item" data-id="${esc(r.id)}">
        <div class="meta">von ${esc(r.profiles?.name || "?")} · ${dateTime(r.created_at)}</div>
        <div class="body"><strong>${esc(r.title)}</strong><br>${esc(r.body)}</div>
        <div class="actions"><button class="btn small" data-done>Antworten & abschließen …</button></div>
      </article>`).join("")}</div>` : `<p class="empty">Keine offenen App-Ideen.</p>`);
    view().querySelectorAll(".item").forEach((el) => {
      const r = rows.find((x) => String(x.id) === el.dataset.id);
      el.querySelector("[data-done]").onclick = () => formDialog({
        title: `„${r.title}“ abschließen`,
        fields: [{ name: "response", label: "Antwort an den Nutzer", type: "textarea", required: true }],
        submit: "Abschließen",
        onSubmit: async (d) => {
          await rpc(p, "complete_app_idea", { p_idea_id: r.id, p_admin_response: d.response });
          toast("Abgeschlossen"); el.remove(); stats.wort = null; loadStats("wort");
        },
      });
    });
  }

  // ---------- Neue Nutzer: Wort
  async function renderWortUsers() {
    const p = "wort";
    view().innerHTML = head("Wort des Tages · Neue Nutzer") + loading();
    const s = await loadStats(p);
    if (!s) { view().innerHTML = head("Wort des Tages · Neue Nutzer") + `<div class="note-box">${esc(statsError[p])}</div>`; return; }
    const rows = s.recent_users || [];
    view().innerHTML = head("Wort des Tages · Neue Nutzer", `${rows.length} in den letzten 30 Tagen`) + `<section class="panel">${table([
      { label: "Nutzer", get: (x) => x.name || "–" },
      { label: "E-Mail", get: (x) => x.email },
      { label: "Registriert", get: (x) => dateTime(x.created_at) },
      { label: "Zuletzt aktiv", get: (x) => (x.last_seen ? shortDay(x.last_seen) : "–") },
      { label: "XP", get: (x) => fmt(x.xp), num: true },
      { label: "Serie", get: (x) => fmt(x.streak_count), num: true },
    ], rows, "Keine neuen Nutzer.")}</section>`;
  }

  // ---------- Social Media: Historie beider Apps
  const PLATFORMS = {
    zitat: ["instagram", "facebook", "tiktok", "youtube", "threads", "x"],
    wort: ["youtube", "tiktok", "instagram", "facebook", "pinterest", "threads", "x"],
  };
  const PLATFORM_NAMES = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", threads: "Threads", x: "X", pinterest: "Pinterest", "tiktok-videos": "TikTok-Videos", "tiktok-animation": "TikTok-Animationen", "youtube-videos": "YouTube-Videos" };
  // Plattformen ohne tägliches Zitat (App-Videos auf @zdt.social und @zitatdestages-app, Animationen auf @zitatdestages.animation) – nicht in der Tages-Historie
  const NOT_DAILY = new Set(["tiktok-videos", "tiktok-animation", "youtube-videos"]);
  const SOCIAL_STATE = {
    sent: { icon: "✓", label: "Veröffentlicht", cls: "ok" },
    scheduled: { icon: "✓", label: "Veröffentlicht", cls: "ok" }, // ältere Einträge der Zitat-Pipeline
    failed: { icon: "✗", label: "Fehlgeschlagen", cls: "bad" },
    skipped: { icon: "✗", label: "Nicht ausgeführt", cls: "bad" },
  };

  // Historie aus den Pipeline-Einträgen, ergänzt um die tatsächlich gefundenen Beiträge (mit Link zum Beitrag)
  function socialGrid(p, rows, posts) {
    const by = {}, found = {}, count = {};
    rows.forEach((r) => { by[`${r.day}|${r.platform}`] = r; });
    posts.forEach((r) => {
      const k = `${r.day}|${r.platform}`;
      count[k] = (count[k] || 0) + 1;
      if (!found[k] || (!found[k].link && r.link)) found[k] = r;
    });
    const platforms = [...new Set([...PLATFORMS[p], ...rows.map((r) => r.platform), ...posts.map((r) => r.platform)])].filter((pl) => !NOT_DAILY.has(pl));
    const today = todayIso();
    const first = [...rows, ...posts].reduce((a, r) => (r.day < a ? r.day : a), today);
    const dayList = [];
    for (let d = today; d >= first; d = shiftIso(d, -1)) dayList.push(d);
    let ok = 0, bad = 0, missingDays = 0;
    const body = dayList.map((d) => {
      const cells = platforms.map((pl) => {
        const r = by[`${d}|${pl}`], f = found[`${d}|${pl}`];
        if (!r && !f) return `<td class="soc none" title="Kein Eintrag – nicht gepostet oder Lauf nicht gestartet">–</td>`;
        const n = count[`${d}|${pl}`] || 0;
        let st = f ? SOCIAL_STATE.sent : SOCIAL_STATE[r.status] || { icon: "?", label: r.status, cls: "wait" };
        if (n > 1) st = { icon: `${n}×`, label: `${n}× gepostet – mehrfach`, cls: "dup" };
        if (st.cls === "ok" || st.cls === "dup") ok++; else if (st.cls === "bad") bad++;
        const title = `${PLATFORM_NAMES[pl] || pl}: ${st.label}${!f && r.message ? ` – ${r.message}` : ""}${f?.link ? " – Klick öffnet den Beitrag" : ""}`;
        const inner = f?.link ? `<a href="${esc(f.link)}" target="_blank" rel="noopener">${st.icon}</a>` : st.icon;
        return `<td class="soc ${st.cls}" title="${esc(title)}">${inner}</td>`;
      }).join("");
      const any = platforms.some((pl) => by[`${d}|${pl}`] || found[`${d}|${pl}`]);
      if (!any && d !== today) missingDays++;
      return `<tr${any ? "" : ' class="soc-missing"'}><td>${wdDay(d)}${d === today ? " <span class=\"muted small\">heute</span>" : ""}</td>${cells}</tr>`;
    }).join("");
    const dups = Object.entries(count).filter(([, n]) => n > 1).map(([k, n]) => { const [day, pl] = k.split("|"); return { day, pl, n }; })
      .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
    const summary = `${fmt(ok)} veröffentlicht · ${fmt(bad)} fehlgeschlagen · ${fmt(missingDays)} Tage ganz ohne Eintrag${dups.length ? ` · <b class="bad-text">${fmt(dups.length)}× mehrfach gepostet</b>` : ""} · seit ${shortDay(first)}`;
    return { summary, dups, html: `<div class="table-wrap"><table class="soc-table"><thead><tr><th>Tag</th>${platforms.map((pl) => `<th class="soc">${esc(PLATFORM_NAMES[pl] || pl)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>` };
  }

  // Farbe folgt der Plattform, nie dem Rang (Referenzpalette, dunkle Stufen)
  const PLATFORM_COLOR = { instagram: "#d55181", facebook: "#3987e5", tiktok: "#199e70", youtube: "#e66767", threads: "#9085e9", x: "#c98500", pinterest: "#d95926", "tiktok-videos": "#4fc9a4", "tiktok-animation": "#a8d672", "youtube-videos": "#f2a3a3" };

  // Beiträge einer App. @zdt.social (Zitat) hängt am Buffer-Konto von Wort des Tages und steht deshalb in dessen Datenbank.
  // Buffer legt neue Beiträge mit lauter Nullen an und misst erst später nach. Liegt die letzte Messung vor dem
  // Veröffentlichen, gibt es noch keine Zahlen – dann „–“ zeigen und den Beitrag aus Durchschnitten heraushalten.
  function markPending(r) {
    r.pending = !!(r.metrics_updated_at && r.sent_at && r.metrics_updated_at < r.sent_at && !Number(r.views));
    if (r.pending) ["views", "reach", "likes", "comments", "shares", "saves", "avg_watch_sec", "watch_time_min"].forEach((k) => { if (k in r) r[k] = null; });
  }
  const measured = (list) => list.filter((r) => r.views !== null && r.views !== undefined);
  const pendingHint = (list) => { const n = list.filter((r) => r.pending).length; return n ? `${fmt(n)} noch ohne Zahlen` : ""; };
  // Ø Wiedergabe, nach Aufrufen gewichtet: Ein Beitrag mit 2 Aufrufen zählt nicht so viel wie einer mit 2.000
  const avgWatch = (list) => {
    const l = list.filter((r) => Number(r.avg_watch_sec) > 0 && Number(r.views) > 0), v = l.reduce((a, r) => a + Number(r.views), 0);
    return v ? l.reduce((a, r) => a + Number(r.avg_watch_sec) * Number(r.views), 0) / v : null;
  };
  const seconds = (n) => (n === null ? "–" : `${n.toLocaleString("de-DE", { maximumFractionDigits: 1 })} s`);

  async function socialPosts(p, query) {
    const load = (from) => api(from, `social_metrics?${query}&app=eq.${p}`);
    const other = p === "zitat" && loggedIn("wort") ? load("wort").catch(() => []) : [];
    const [own, extra] = await Promise.all([load(p), other]);
    const ids = new Set(own.map((r) => r.post_id));
    const all = [...own, ...extra.filter((r) => !ids.has(r.post_id))];
    all.forEach(markPending);
    return [...own, ...extra.filter((r) => !ids.has(r.post_id))].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  }

  // ---------- Plattform-Vergleich: eine Kennzahl, alle Plattformen als sortierte Balken
  // rows: Beiträge mit app; apps: eine App oder beide (dann ist der Balken nach App geteilt)
  const RATE_MIN_VIEWS = 100; // darunter sagt eine Interaktionsrate nichts aus
  const viewsOf = (list) => total(list.map((r) => r.views));
  const median = (list) => { const v = [...list].sort((a, b) => a - b), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const COMPARE = {
    views: { label: "Aufrufe", desc: "Alle Aufrufe im Zeitraum", split: true, of: viewsOf },
    avg: { label: "Ø je Beitrag", desc: "Aufrufe geteilt durch Beiträge – einzelne Ausreißer ziehen den Wert hoch", of: (l) => (measured(l).length ? viewsOf(l) / measured(l).length : null) },
    median: { label: "Typischer Beitrag", desc: "Median: Die Hälfte der Beiträge hat mehr Aufrufe, die Hälfte weniger – Ausreißer verfälschen ihn nicht", of: (l) => (measured(l).length ? median(measured(l).map((r) => Number(r.views))) : null) },
    likes: { label: "Likes", desc: "Alle Likes im Zeitraum", split: true, of: (l) => total(l.map((r) => r.likes)) },
    rate: {
      label: "Interaktionsrate", desc: `Likes, Kommentare, Geteilt und Gespeichert je 100 Aufrufe – erst ab ${RATE_MIN_VIEWS} Aufrufen`, percent: true,
      of: (l) => (viewsOf(l) < RATE_MIN_VIEWS ? null : (100 * total(l.flatMap((r) => [r.likes, r.comments, r.shares, r.saves]))) / viewsOf(l)),
    },
    comments: { label: "Kommentare", desc: "Alle Kommentare im Zeitraum", split: true, of: (l) => total(l.map((r) => r.comments)) },
    shares: { label: "Geteilt", desc: "Wie oft die Beiträge geteilt wurden", split: true, of: (l) => total(l.map((r) => r.shares)) },
    watch: { label: "Ø Wiedergabe", desc: "So lange schauen Zuschauer im Schnitt – Buffer liefert das nur für TikTok und Instagram", seconds: true, skipEmpty: true, of: avgWatch },
    posts: { label: "Beiträge", desc: "Anzahl der Beiträge im Zeitraum", split: true, of: (l) => l.length },
  };

  function comparePanel(id, rows, apps) {
    let metric = "views";
    const draw = () => {
      const root = document.getElementById(id);
      if (!root) return;
      const m = COMPARE[metric], n = rangeState.long;
      const list = n ? rows.filter((r) => r.day > shiftIso(todayIso(), -n)) : rows;
      const data = [...new Set(list.map((r) => r.platform))].map((pl) => {
        const own = list.filter((r) => r.platform === pl);
        return { pl, value: m.of(own), parts: m.split ? apps.map((a) => ({ a, v: m.of(own.filter((r) => r.app === a)) })).filter((x) => x.v > 0) : [] };
      }).filter((d) => !m.skipEmpty || d.value !== null).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
      const max = Math.max(...data.map((d) => d.value || 0)) || 1, sum = total(data.map((d) => d.value));
      const show = (v) => (v === null ? "–" : m.seconds ? seconds(v) : m.percent ? `${v.toLocaleString("de-DE", { maximumFractionDigits: 1 })} %` : metric === "avg" || metric === "median" ? oneDigit(v) : fmt(Math.round(v)));
      const two = apps.length > 1;
      root.querySelectorAll("[data-metric]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.metric === metric)));
      root.querySelector("[data-part=desc]").textContent = m.desc;
      root.querySelector("[data-part=body]").innerHTML = !data.length ? `<p class="empty">Keine Zahlen in diesem Zeitraum.</p>` : `
        ${two && m.split ? `<div class="legend">${apps.map((a) => `<span><i class="bar" style="background:var(--${a})"></i>${esc(PROJECTS[a].name)}</span>`).join("")}</div>` : ""}
        <div class="bars compare">${data.map((d) => {
          const width = (v) => `${((100 * v) / max).toFixed(2)}%`;
          const segs = m.split ? d.parts.map((x) => `<i style="width:${width(x.v)};background:var(--${x.a})" title="${esc(PROJECTS[x.a].name)}: ${show(x.v)}"></i>`).join("")
            : d.value ? `<i style="width:${width(d.value)}${two ? "" : `;background:var(--${apps[0]})`}"></i>` : "";
          return `<span class="b-label">${esc(PLATFORM_NAMES[d.pl] || d.pl)}</span><span class="b-track">${segs}</span><b>${show(d.value)}</b><small>${m.split && sum ? `${Math.round((100 * d.value) / sum)} %` : ""}</small>`;
        }).join("")}</div>`;
    };
    trends.push({ id, range: "long", draw, pick: (k) => { metric = k; draw(); } });
    return `<section class="panel wide" id="${id}">
      <h3>Plattformen im Vergleich</h3>
      <div class="chips" role="group" aria-label="Kennzahl">${Object.entries(COMPARE).map(([k, m]) => `<button type="button" data-metric="${k}" aria-pressed="false">${m.label}</button>`).join("")}</div>
      <p class="desc" data-part="desc"></p><div data-part="body"></div></section>`;
  }

  // ---------- TikTok im Detail: jedes Konto einzeln
  const TIKTOK_INFO = {
    "zdt.social.daily": "Zitat des Tages, täglich", "zitatdestages.animation": "Animationen", "zdt.social": "App-Videos", "wdt.social": "Wort des Tages, täglich",
    zitatdestagesde: "altes Konto, bis 18. Dez. 2026", wortdestagesde: "heißt heute @zitatdestages.animation",
  };
  function tiktokSection(id, posts, color) {
    const rows = posts.filter((r) => r.platform.startsWith("tiktok"));
    if (!rows.length) return "";
    const acc = (r) => (r.channel_name || "unbekannt").toLowerCase().replace(/^@/, "");
    const names = [...new Set(rows.map(acc))].map((a) => ({ a, list: rows.filter((r) => acc(r) === a) }))
      .sort((x, y) => viewsOf(y.list) - viewsOf(x.list));
    const today = todayIso(), first = rows.reduce((a, r) => (r.day < a ? r.day : a), today), days = [];
    for (let d = first; d <= today; d = shiftIso(d, 1)) days.push(d);
    const sum = (k, l = rows) => total(l.map((r) => r[k]));
    const newest = [...rows].sort((a, b) => (a.sent_at < b.sent_at ? 1 : -1)).slice(0, 15);
    const num = (v) => (v === null || v === undefined ? "–" : fmt(Math.round(Number(v))));
    const hours = sum("watch_time_min") / 60;
    return `${rangeHead("TikTok im Detail", "long")}
      <div class="tiles">
        ${tile("Aufrufe", fmt(sum("views")), [`${fmt(rows.length)} Beiträge`, pendingHint(rows)].filter(Boolean).join(", "))}
        ${tile("Likes", fmt(sum("likes")), `${fmt(sum("comments"))} Kommentare, ${fmt(sum("shares"))}× geteilt`)}
        ${tile("Ø Wiedergabe", seconds(avgWatch(rows)), "nach Aufrufen gewichtet")}
        ${tile("Angesehen insgesamt", `${hours.toLocaleString("de-DE", { maximumFractionDigits: 1 })} Std.`, "gesamter Zeitraum")}
      </div>
      <div class="charts" style="margin-top:14px">
        ${trendPanel({ id, title: "TikTok-Aufrufe pro Tag", desc: "Nach Tag der Veröffentlichung · Konto antippen, um nur dieses zu sehen", wide: true, days, range: "long", unit: "Aufrufe", pick: true, compare: false, color,
          series: names.map(({ a, list }) => ({ key: a, label: `@${a}`, data: days.map((d) => viewsOf(list.filter((r) => r.day === d))) })) })}
        <section class="panel wide"><h3>Konten im Vergleich</h3><p class="desc">Gesamter Zeitraum</p>
          ${table([
            { label: "Konto", html: (x) => `${x.a === "wortdestagesde" ? "@wortdestagesde" : `<a href="https://www.tiktok.com/@${encodeURIComponent(x.a)}" target="_blank" rel="noopener">@${esc(x.a)}</a>`}${TIKTOK_INFO[x.a] ? `<div class="muted small">${TIKTOK_INFO[x.a]}</div>` : ""}` },
            { label: "Beiträge", html: (x) => `${fmt(x.list.length)}${pendingHint(x.list) ? `<div class="muted small">${pendingHint(x.list)}</div>` : ""}`, num: true },
            { label: "Aufrufe", get: (x) => fmt(viewsOf(x.list)), num: true },
            { label: "Typischer Beitrag", get: (x) => (measured(x.list).length ? oneDigit(median(measured(x.list).map((r) => Number(r.views)))) : "–"), num: true },
            { label: "Bester Beitrag", get: (x) => num(Math.max(...x.list.map((r) => Number(r.views) || 0))), num: true },
            { label: "Likes", get: (x) => fmt(sum("likes", x.list)), num: true },
            { label: "Kommentare", get: (x) => fmt(sum("comments", x.list)), num: true },
            { label: "Geteilt", get: (x) => fmt(sum("shares", x.list)), num: true },
            { label: "Ø Wiedergabe", get: (x) => seconds(avgWatch(x.list)), num: true },
          ], names)}</section>
        <section class="panel wide"><h3>Neueste TikTok-Beiträge</h3><p class="desc">„–“ heißt: Buffer hat den Beitrag noch nicht gemessen. Das dauert meist bis zum nächsten Tag.</p>
          ${table([
            { label: "Gepostet", get: (x) => dateTime(x.sent_at) },
            { label: "Beitrag", html: (x) => (x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${esc((x.text_snippet || "ansehen").slice(0, 90))}</a>` : esc(x.text_snippet)), clip: true },
            { label: "Konto", get: (x) => `@${acc(x)}` },
            { label: "Aufrufe", get: (x) => num(x.views), num: true },
            { label: "Likes", get: (x) => num(x.likes), num: true },
            { label: "Komm.", get: (x) => num(x.comments), num: true },
            { label: "Geteilt", get: (x) => num(x.shares), num: true },
            { label: "Ø Wiedergabe", get: (x) => (x.pending ? "–" : seconds(Number(x.avg_watch_sec) || 0)), num: true },
          ], newest)}</section>
      </div>
      <p class="muted small" style="margin-top:8px">Videos, die direkt in der TikTok-App hochgeladen wurden, und Follower-Zahlen liefert Buffer nicht.</p>`;
  }

  // Kennzahlen aus Buffer (Tabelle social_metrics)
  function metricsSection(p, rows) {
    const id = (s) => `sm-${p}-${s}`;
    if (!rows.length) {
      return { html: `<div class="note-box">Noch keine Kennzahlen – sie kommen täglich aus Buffer, sobald der Ablauf „Social-Media-Statistiken“ gelaufen ist.</div>`, draw: () => {} };
    }
    const sum = (k, list = rows) => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const platforms = [...new Set(rows.map((r) => r.platform))].sort((a, b) => sum("views", rows.filter((r) => r.platform === b)) - sum("views", rows.filter((r) => r.platform === a)));
    const today = todayIso();
    const first = rows.reduce((a, r) => (r.day < a ? r.day : a), today);
    const dayList = [];
    for (let d = first; d <= today; d = shiftIso(d, 1)) dayList.push(d);
    const since = `seit ${shortDay(first)}`;
    const series = platforms.map((pl) => ({
      key: pl, label: PLATFORM_NAMES[pl] || pl, dot: PLATFORM_COLOR[pl] || "#a1a1aa",
      data: dayList.map((d) => sum("views", rows.filter((r) => r.platform === pl && r.day === d))),
    }));
    const per = platforms.map((pl) => {
      const list = rows.filter((r) => r.platform === pl);
      return {
        pl, posts: list.length, views: sum("views", list), likes: sum("likes", list), comments: sum("comments", list),
        shares: sum("shares", list), saves: sum("saves", list),
        avgWatch: avgWatch(list), measured: measured(list).length,
      };
    });
    const top = [...rows].sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0)).slice(0, 10);
    const html = `
      <div class="tiles">
        ${tile("Aufrufe", fmt(Math.round(sum("views"))), `${fmt(rows.length)} Beiträge ${since}${pendingHint(rows) ? `, ${pendingHint(rows)}` : ""}`, `accent-${p}`)}
        ${tile("Reichweite", fmt(Math.round(sum("reach"))), "Erreichte Personen", `accent-${p}`)}
        ${tile("Likes", fmt(Math.round(sum("likes"))), "", `accent-${p}`)}
        ${tile("Kommentare", fmt(Math.round(sum("comments"))), "", `accent-${p}`)}
        ${tile("Geteilt", fmt(Math.round(sum("shares"))), "", `accent-${p}`)}
        ${tile("Gespeichert", fmt(Math.round(sum("saves"))), "", `accent-${p}`)}
      </div>
      ${rangeHead("Verlauf", "long")}
      <div class="charts">
        ${trendPanel({ id: id("views"), title: "Aufrufe pro Tag", desc: `Nach Tag der Veröffentlichung · ${since} · Plattform antippen, um nur diese zu sehen`, wide: true, days: dayList, range: "long", unit: "Aufrufe", pick: true, compare: false, color: PROJECTS[p].color, series })}
        ${comparePanel(id("compare"), rows.map((r) => ({ ...r, app: p })), [p])}
        <section class="panel wide"><h3>Alle Zahlen je Plattform</h3><p class="desc">Gesamter Zeitraum · bei X, Facebook und Pinterest zählen Impressionen als Aufrufe</p>
          ${table([
            { label: "Plattform", html: (x) => `<span class="dot" style="background:${PLATFORM_COLOR[x.pl] || "#a1a1aa"}"></span>${esc(PLATFORM_NAMES[x.pl] || x.pl)}` },
            { label: "Beiträge", get: (x) => fmt(x.posts), num: true },
            { label: "Aufrufe", get: (x) => fmt(Math.round(x.views)), num: true },
            { label: "Ø Aufrufe", get: (x) => (x.measured ? fmt(Math.round(x.views / x.measured)) : "–"), num: true },
            { label: "Likes", get: (x) => fmt(Math.round(x.likes)), num: true },
            { label: "Kommentare", get: (x) => fmt(Math.round(x.comments)), num: true },
            { label: "Geteilt", get: (x) => fmt(Math.round(x.shares)), num: true },
            { label: "Ø Wiedergabe", get: (x) => (x.avgWatch === null ? "–" : `${x.avgWatch.toLocaleString("de-DE", { maximumFractionDigits: 1 })} s`), num: true },
          ], per)}</section>
        <section class="panel wide"><h3>Top-Beiträge</h3><p class="desc">Nach Aufrufen · Klick öffnet den Beitrag</p>
          ${table([
            { label: "Datum", get: (x) => shortDay(x.day) },
            { label: "Plattform", get: (x) => PLATFORM_NAMES[x.platform] || x.platform },
            { label: "Beitrag", html: (x) => x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.text_snippet || "ansehen")}</a>` : esc(x.text_snippet), clip: true },
            { label: "Aufrufe", get: (x) => fmt(Math.round(Number(x.views) || 0)), num: true },
            { label: "Likes", get: (x) => fmt(Math.round(Number(x.likes) || 0)), num: true },
            { label: "Komm.", get: (x) => fmt(Math.round(Number(x.comments) || 0)), num: true },
          ], top)}</section>
      </div>
      ${tiktokSection(id("tiktok"), rows, PROJECTS[p].color)}`;
    return { html, draw: drawTrends };
  }

  // Video und Post des Vortags auf allen Plattformen
  function yesterdaySection(p, rows) {
    const day = shiftIso(todayIso(), -1);
    const list = rows.filter((r) => r.day === day);
    const platforms = [...new Set([...PLATFORMS[p], ...list.map((r) => r.platform)])];
    const lines = platforms.flatMap((pl) => {
      const own = list.filter((r) => r.platform === pl).sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0));
      return own.length ? own : NOT_DAILY.has(pl) ? [] : [{ platform: pl, missing: true }];
    });
    const sum = (k) => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const num = (x, k) => (x.missing || x[k] === null || x[k] === undefined ? "–" : fmt(Math.round(Number(x[k]))));
    const stand = list.reduce((a, r) => (r.updated_at && r.updated_at > a ? r.updated_at : a), "");
    return `
      <h3 style="margin:22px 0 8px;font-size:15px">Gestern · ${wdDay(day)}</h3>
      <div class="tiles">
        ${tile("Aufrufe gestern", fmt(Math.round(sum("views"))), `${fmt(list.length)} Beiträge`, `accent-${p}`)}
        ${tile("Likes gestern", fmt(Math.round(sum("likes"))), "", `accent-${p}`)}
        ${tile("Kommentare gestern", fmt(Math.round(sum("comments"))), "", `accent-${p}`)}
      </div>
      <section class="panel wide" style="margin-top:14px"><p class="desc">Video bzw. Post vom Vortag je Plattform · Klick öffnet den Beitrag${stand ? ` · Stand ${dateTime(stand)}` : ""}</p>
        ${table([
          { label: "Plattform", html: (x) => `<span class="dot" style="background:${PLATFORM_COLOR[x.platform] || "#a1a1aa"}"></span>${esc(PLATFORM_NAMES[x.platform] || x.platform)}` },
          { label: "Beitrag", html: (x) => (x.missing ? `<span class="muted">Noch keine Zahlen</span>` : x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.text_snippet || "ansehen")}</a>` : esc(x.text_snippet || "–")), clip: true },
          { label: "Aufrufe", get: (x) => num(x, "views"), num: true },
          { label: "Likes", get: (x) => num(x, "likes"), num: true },
          { label: "Komm.", get: (x) => num(x, "comments"), num: true },
          { label: "Geteilt", get: (x) => num(x, "shares"), num: true },
        ], lines)}</section>`;
  }

  // Welche Wörter/Zitate kommen an? Social-Aufrufe des Tages (je Plattform nur der stärkste Beitrag,
  // damit Mehrfach-Posts nicht doppelt zählen) neben Favoriten und Nutzung in der App.
  function itemsSection(p, items, posts) {
    const id = `items-${p}`;
    const best = {};
    posts.filter((r) => !NOT_DAILY.has(r.platform)).forEach((r) => {
      const k = `${r.day}|${r.platform}`;
      best[k] = Math.max(best[k] || 0, Number(r.views) || 0);
    });
    const views = {};
    Object.entries(best).forEach(([k, v]) => { const d = k.split("|")[0]; views[d] = (views[d] || 0) + v; });
    const rows = items.map((x) => ({ ...x, views: views[x.day] ?? null, app: Number(x.favorites) + Number(x.used) }));
    // Beliebtheit = Mittel der Rangplätze (0–100) bei Social Media und in der App
    const pct = (key) => {
      const list = rows.filter((r) => r[key] !== null).map((r) => r[key]).sort((a, b) => a - b);
      return (v) => (v === null || list.length < 2 ? null : (100 * list.filter((x) => x < v).length) / (list.length - 1));
    };
    const pv = pct("views"), pa = pct("app");
    rows.forEach((r) => {
      const parts = [pv(r.views), pa(r.app)].filter((x) => x !== null);
      r.score = parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : null;
    });
    const noun = p === "wort" ? "Wort" : "Zitat";
    const sorts = { score: "Beliebtheit gesamt", views: "Social-Media-Aufrufe", favorites: "Favoriten in der App", used: p === "wort" ? "Benutzt in der App" : "Angewendet in der App", day: "Datum" };
    const body = (key) => {
      const list = [...rows].sort((a, b) => (key === "day" ? (a.day < b.day ? 1 : -1) : (b[key] ?? -1) - (a[key] ?? -1)));
      return table([
        { label: "Datum", get: (x) => shortDay(x.day) },
        { label: noun, html: (x) => `${esc(x.title)}${x.author ? ` <span class="muted small">— ${esc(x.author)}</span>` : ""}`, clip: true },
        { label: "Social-Aufrufe", get: (x) => (x.views === null ? "–" : fmt(Math.round(x.views))), num: true },
        { label: "Favoriten", get: (x) => fmt(x.favorites), num: true },
        { label: sorts.used.replace(" in der App", ""), get: (x) => fmt(x.used), num: true },
        { label: "Beliebtheit", html: (x) => (x.score === null ? "–" : `<span style="white-space:nowrap"><span class="meter"><i style="width:${Math.round(x.score)}%"></i></span> ${Math.round(x.score)}</span>`), num: true },
      ], list, "Noch keine Daten.");
    };
    const html = `
      <h3 style="margin:22px 0 8px;font-size:15px">Was kommt am besten an?</h3>
      <section class="panel wide">
        <p class="desc">Jedes ${noun} mit den Social-Media-Aufrufen seines Tages und wie oft es in der App favorisiert und ${p === "wort" ? "benutzt" : "angewendet"} wurde (ohne Bots). Beliebtheit 100 = überall vorne.
          <label class="small sort">Sortieren nach <select id="${id}-sort">${Object.entries(sorts).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label></p>
        <div id="${id}-body" style="max-height:520px;overflow:auto">${body("score")}</div>
      </section>`;
    return { html, draw: () => { const s = $(`#${id}-sort`); if (s) s.onchange = () => { $(`#${id}-body`).innerHTML = body(s.value); }; } };
  }

  async function renderSocial(p) {
    destroyCharts();
    const title = `${PROJECTS[p].name} · Social Media`;
    view().innerHTML = head(title) + loading();
    let html = head(title, "Reichweite der täglichen Videos und wo gepostet wurde (gesamter Zeitraum)<!--stand-->", `<button class="btn small" id="soc-refresh">↻ Aktualisieren</button>`);
    let yesterday = "";
    const draws = [];
    {
      let posts = [];
      try {
        posts = await socialPosts(p, "select=post_id,platform,channel_name,day,sent_at,link,text_snippet,views,reach,likes,comments,shares,saves,avg_watch_sec,watch_time_min,metrics_updated_at,updated_at&order=day.desc");
        const m = metricsSection(p, posts);
        html += m.html;
        yesterday = yesterdaySection(p, posts);
        const stand = posts.reduce((a, r) => (r.updated_at && r.updated_at > a ? r.updated_at : a), "");
        if (stand) html = html.replace("<!--stand-->", ` · Zahlen von ${dateTime(stand)}`);
        draws.push(m.draw);
      } catch (e) {
        html += `<div class="note-box">${/social_metrics/.test(e.message) ? "Die Tabelle für die Kennzahlen fehlt noch – bitte das SQL ausführen." : esc(e.message)}</div>`;
      }
      try {
        const items = await rpc(p, "admin_item_stats");
        const s = itemsSection(p, items, posts);
        html += s.html;
        draws.push(s.draw);
      } catch (e) {
        html += `<h3 style="margin:22px 0 8px;font-size:15px">Was kommt am besten an?</h3><div class="note-box">${/admin_item_stats/.test(e.message) ? "Dafür fehlt noch die Funktion – bitte das neue SQL ausführen." : esc(e.message)}</div>`;
      }
      html += `<h3 style="margin:22px 0 8px;font-size:15px">Wurde gepostet?</h3>
        <p class="legend"><span>✓ veröffentlicht (Klick öffnet den Beitrag)</span><span class="bad-text">2× mehrfach gepostet</span><span>✗ fehlgeschlagen</span><span>– kein Eintrag</span></p>`;
      try {
        const rows = await api(p, `social_posts?select=day,platform,status,link,message,updated_at&order=day.desc`);
        const g = socialGrid(p, rows, posts);
        html += `<p class="muted small">${g.summary}</p><section class="panel">${g.html}</section>`;
      } catch (e) {
        html += `<div class="note-box">${/social_posts/.test(e.message) ? "Die Tabelle für die Historie fehlt noch – bitte das SQL ausführen." : esc(e.message)}</div>`;
      }
    }
    html += yesterday;
    html += `<p class="muted small" style="margin-top:14px">Kennzahlen kommen alle 2 Stunden aus Buffer und wachsen noch einige Tage nach dem Posten. Aufrufe und Likes bei YouTube kommen zusätzlich aus dem öffentlichen Kanal-Feed (neueste 15 Videos), ältere behalten ihren letzten Stand. </p>`;
    view().innerHTML = html.replace("<!--stand-->", "");
    const btn = $("#soc-refresh");
    if (btn) btn.onclick = () => renderSocial(p);
    draws.forEach((f) => f());
  }

  // ---------- Social Media gesamt: beide Apps zusammen
  async function renderSocialAll() {
    destroyCharts();
    const title = "Social Media gesamt";
    view().innerHTML = head(title) + loading();
    const apps = ["wort", "zitat"].filter(loggedIn);
    const cols = "post_id,platform,channel_name,day,sent_at,link,text_snippet,views,reach,likes,comments,shares,saves,avg_watch_sec,watch_time_min,metrics_updated_at,updated_at";
    const data = {}, errors = {};
    await Promise.all(apps.map(async (p) => {
      try { data[p] = await socialPosts(p, `select=${cols}&order=day.desc`); } catch (e) { errors[p] = e.message; }
    }));
    const today_ = await Promise.all(apps.map((p) => socialToday(p)));
    const loaded = apps.filter((p) => data[p]);
    const all = loaded.flatMap((p) => data[p].map((r) => ({ ...r, app: p })));
    const num = (v) => Number(v) || 0;
    const sum = (k, list = all) => list.reduce((a, r) => a + num(r[k]), 0);
    const of = (p) => all.filter((r) => r.app === p);
    const split = (k) => loaded.map((p) => `${p === "wort" ? "Wort" : "Zitat"} ${fmt(Math.round(sum(k, of(p))))}`).join(" · ");
    const stand = all.reduce((a, r) => (r.updated_at && r.updated_at > a ? r.updated_at : a), "");

    let html = head(title, `Beide Apps zusammen – alle Plattformen${stand ? ` · Zahlen von ${dateTime(stand)}` : ""}`, `<button class="btn small" id="soca-refresh">↻ Aktualisieren</button>`);
    if (apps.length < 2) html += `<div class="note-box">Für die Gesamtübersicht bei beiden Apps anmelden – angezeigt wird nur ${apps.map((p) => PROJECTS[p].name).join(", ") || "nichts"}.</div>`;
    Object.entries(errors).forEach(([p, m]) => { html += `<div class="note-box">${esc(PROJECTS[p].name)}: ${esc(m)}</div>`; });
    if (!all.length) { view().innerHTML = html + `<div class="note-box">Noch keine Kennzahlen.</div>`; return; }

    // Heute gepostet?
    html += `<div class="tiles">${apps.map((p, i) => `<a class="tile accent-${p}${today_[i].warn ? " warn" : ""}" href="#${p}-social" style="text-decoration:none"><div class="label">${esc(PROJECTS[p].name)} · heute gepostet</div><div class="value">${today_[i].text}</div><div class="hint">${esc(today_[i].hint)}</div></a>`).join("")}</div>`;

    // Summen
    const interactions = (list) => sum("likes", list) + sum("comments", list) + sum("shares", list) + sum("saves", list);
    const rate = (list) => (sum("views", list) ? `${((100 * interactions(list)) / sum("views", list)).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %` : "–");
    html += `<h2 class="section-title">Gesamt seit Beginn</h2><div class="tiles">
      ${tile("Aufrufe", fmt(Math.round(sum("views"))), split("views"))}
      ${tile("Reichweite", fmt(Math.round(sum("reach"))), split("reach"))}
      ${tile("Likes", fmt(Math.round(sum("likes"))), split("likes"))}
      ${tile("Kommentare", fmt(Math.round(sum("comments"))), split("comments"))}
      ${tile("Geteilt & gespeichert", fmt(Math.round(sum("shares") + sum("saves"))), "")}
      ${tile("Beiträge", fmt(all.length), loaded.map((p) => `${p === "wort" ? "Wort" : "Zitat"} ${fmt(of(p).length)}`).join(" · "))}
      ${tile("Interaktionsrate", rate(all), loaded.map((p) => `${p === "wort" ? "Wort" : "Zitat"} ${rate(of(p))}`).join(" · "))}
    </div>`;

    // Trend: Beiträge brauchen einige Tage, bis ihre Aufrufe gezählt sind. Deshalb zwei abgeschlossene
    // 7-Tage-Zeiträume vergleichen, die die letzten 3 Tage auslassen (nach Tag der Veröffentlichung).
    const t = todayIso();
    const end = shiftIso(t, -3);
    const inRange = (list, from, to) => list.filter((r) => r.day > from && r.day <= to);
    const trend = (list) => {
      const now = sum("views", inRange(list, shiftIso(end, -7), end)), before = sum("views", inRange(list, shiftIso(end, -14), shiftIso(end, -7)));
      const pct = before ? Math.round((100 * (now - before)) / before) : null;
      return { now, hint: pct === null ? "Kein Vergleichszeitraum" : `${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct)} % zu den 7 Tagen davor`, warn: pct !== null && pct < 0 };
    };
    const tr = [["Beide Apps", all, ""], ...loaded.map((p) => [PROJECTS[p].name, of(p), `accent-${p}`])].map(([l, list, c]) => { const x = trend(list); return tile(`Aufrufe · ${l}`, fmt(Math.round(x.now)), x.hint, `${c}${x.warn ? " warn" : ""}`); });
    html += `<h2 class="section-title">Entwicklung</h2><p class="muted small" style="margin:-4px 0 10px">Beiträge vom ${shortDay(shiftIso(end, -6))} bis ${shortDay(end)} – die letzten 3 Tage fehlen, weil ihre Aufrufe noch wachsen.</p><div class="tiles">${tr.join("")}</div>`;

    // Verlauf pro Woche (Montag als Wochenbeginn)
    const monday = (iso) => { const d = parse(iso); return shiftIso(iso, -((d.getUTCDay() + 6) % 7)); };
    const firstDay = all.reduce((a, r) => (r.day < a ? r.day : a), t);
    const weeks = [];
    for (let w = monday(firstDay); w <= t; w = shiftIso(w, 7)) weeks.push(w);
    const weekly = (list, k = "views") => weeks.map((w) => Math.round(sum(k, list.filter((r) => monday(r.day) === w))));
    const series = loaded.map((p) => ({ label: PROJECTS[p].name, color: PROJECTS[p].color, data: weekly(of(p)) }));
    const likeSeries = loaded.map((p) => ({ label: PROJECTS[p].name, color: PROJECTS[p].color, data: weekly(of(p), "likes") }));
    html += `<h2 class="section-title">Verlauf</h2><div class="charts">
      ${trendPanel({ id: "soca-views", title: "Aufrufe pro Woche", desc: `Woche ab Montag · nach Tag der Veröffentlichung · seit ${shortDay(firstDay)}`, wide: true, week: true, days: weeks, unit: "Aufrufe", compare: false, series })}
      ${trendPanel({ id: "soca-likes", title: "Likes pro Woche", wide: true, week: true, days: weeks, unit: "Likes", compare: false, series: likeSeries })}
    </div>`;

    // Plattformen: beide Apps nebeneinander
    const platforms = [...new Set(all.map((r) => r.platform))].sort((a, b) => sum("views", all.filter((r) => r.platform === b)) - sum("views", all.filter((r) => r.platform === a)));
    const total = sum("views") || 1;
    const per = platforms.map((pl) => {
      const list = all.filter((r) => r.platform === pl);
      const x = { pl, views: sum("views", list), posts: list.length, measured: measured(list).length, likes: sum("likes", list) };
      loaded.forEach((p) => { x[p] = sum("views", list.filter((r) => r.app === p)); x[`${p}Posts`] = list.filter((r) => r.app === p).length; });
      return x;
    });
    html += `${rangeHead("Plattformen", "long")}<div class="charts">${comparePanel("soca-compare", all, loaded)}</div>
      <section class="panel wide" style="margin-top:14px"><h3>Alle Zahlen je Plattform</h3><p class="desc">Gesamter Zeitraum · Aufrufe je Plattform und App · bei X, Facebook und Pinterest zählen Impressionen als Aufrufe</p>
      ${table([
        { label: "Plattform", html: (x) => `<span class="dot" style="background:${PLATFORM_COLOR[x.pl] || "#a1a1aa"}"></span>${esc(PLATFORM_NAMES[x.pl] || x.pl)}` },
        ...loaded.map((p) => ({ label: p === "wort" ? "Wort" : "Zitat", get: (x) => (x[`${p}Posts`] ? fmt(Math.round(x[p])) : "–"), num: true })),
        { label: "Gesamt", get: (x) => fmt(Math.round(x.views)), num: true },
        { label: "Anteil", html: (x) => `<span style="white-space:nowrap"><span class="meter"><i style="width:${Math.round((100 * x.views) / total)}%"></i></span> ${Math.round((100 * x.views) / total)} %</span>`, num: true },
        { label: "Ø je Beitrag", get: (x) => (x.measured ? fmt(Math.round(x.views / x.measured)) : "–"), num: true },
        { label: "Likes", get: (x) => fmt(Math.round(x.likes)), num: true },
      ], per)}</section>`;

    html += tiktokSection("soca-tiktok", all, cssVar("--soft"));

    // Top-Beiträge beider Apps
    const top = [...all].sort((a, b) => num(b.views) - num(a.views)).slice(0, 15);
    html += `<h2 class="section-title">Top-Beiträge</h2><section class="panel wide"><p class="desc">Die 15 Beiträge mit den meisten Aufrufen · Klick öffnet den Beitrag</p>
      ${table([
        { label: "App", html: (x) => `<span class="dot ${x.app}"></span>${x.app === "wort" ? "Wort" : "Zitat"}` },
        { label: "Datum", get: (x) => shortDay(x.day) },
        { label: "Plattform", get: (x) => PLATFORM_NAMES[x.platform] || x.platform },
        { label: "Beitrag", html: (x) => (x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.text_snippet || "ansehen")}</a>` : esc(x.text_snippet)), clip: true },
        { label: "Aufrufe", get: (x) => fmt(Math.round(num(x.views))), num: true },
        { label: "Likes", get: (x) => fmt(Math.round(num(x.likes))), num: true },
      ], top)}</section>`;

    html += `<p class="muted small" style="margin-top:14px">Kennzahlen kommen alle 2 Stunden aus Buffer und wachsen noch einige Tage nach dem Posten. Details je App unter „Social Media“ bei Wort bzw. Zitat.</p>`;
    view().innerHTML = html;
    drawTrends();
    const btn = $("#soca-refresh");
    if (btn) btn.onclick = () => renderSocialAll();
  }

  async function socialToday(p) {
    try {
      const rows = await api(p, `social_posts?select=platform,status&day=eq.${todayIso()}`);
      if (!rows.length) return { text: "Noch nichts", hint: "Heute kein Eintrag", warn: true };
      const ok = rows.filter((r) => r.status === "sent" || r.status === "scheduled").length;
      const bad = rows.length - ok;
      return { text: bad ? `${ok} ✓ · ${bad} ✗` : `${ok} ✓`, hint: bad ? "Fehler – siehe Social Media" : "Alle Plattformen ok", warn: !!bad };
    } catch {
      return { text: "–", hint: "Historie noch nicht eingerichtet", warn: false };
    }
  }

  // ---------- Alle Nutzer (beide Apps)
  const usersState = { zitat: { q: "", sort: "last_sign_in_at" }, wort: { q: "", sort: "last_sign_in_at" } };
  const usersCache = { zitat: null, wort: null };

  async function renderAllUsers(p) {
    const title = `${PROJECTS[p].name} · Alle Nutzer`;
    view().innerHTML = head(title) + loading();
    if (!usersCache[p]) {
      try { usersCache[p] = await rpc(p, "admin_users"); }
      catch (e) { view().innerHTML = head(title) + `<div class="note-box">${/admin_users/.test(e.message) ? "Die Funktion fehlt noch – bitte das SQL ausführen." : esc(e.message)}</div>`; return; }
    }
    const all = usersCache[p];
    const st = usersState[p];
    const isZ = p === "zitat";
    const sorts = isZ
      ? [["last_sign_in_at", "Letzter Login"], ["last_seen", "Zuletzt aktiv"], ["created_at", "Registriert"], ["points", "Punkte"], ["active_days", "Aktive Tage"]]
      : [["last_sign_in_at", "Letzter Login"], ["last_seen", "Zuletzt aktiv"], ["created_at", "Registriert"], ["xp", "XP"], ["active_days", "Aktive Tage"]];
    const today = todayIso();
    const seenWithin = (n) => all.filter((u) => u.last_seen && daysBetween(u.last_seen, today) < n).length;
    const never = all.filter((u) => !u.last_sign_in_at).length;

    const draw = () => {
      const q = st.q.toLowerCase();
      const name = (u) => (isZ ? u.username : u.name) || "";
      const list = all
        .filter((u) => !q || name(u).toLowerCase().includes(q) || (u.email || "").toLowerCase().includes(q))
        .sort((a, b) => {
          const va = a[st.sort], vb = b[st.sort];
          if (va === vb) return 0;
          if (va === null || va === undefined) return 1;
          if (vb === null || vb === undefined) return -1;
          return va < vb ? 1 : -1;
        });
      const ago = (iso) => {
        if (!iso) return "nie";
        const d = daysBetween(iso.slice(0, 10), today);
        return d <= 0 ? "heute" : d === 1 ? "gestern" : `vor ${d} Tagen`;
      };
      $("#users-table").innerHTML = table([
        isZ ? { label: "Nutzer", html: (u) => reportName(u.user_id, name(u)) } : { label: "Nutzer", get: (u) => name(u) || "–" },
        { label: "E-Mail", get: (u) => u.email },
        { label: "Letzter Login", html: (u) => `${esc(u.last_sign_in_at ? dateTime(u.last_sign_in_at) : "nie")}<div class="muted small">${ago(u.last_sign_in_at)}</div>` },
        { label: "Zuletzt aktiv", html: (u) => `${esc(u.last_seen ? shortDay(u.last_seen) : "–")}<div class="muted small">${u.last_seen ? ago(u.last_seen) : ""}</div>` },
        { label: "Registriert", get: (u) => dateTime(u.created_at) },
        { label: "Aktive Tage", get: (u) => fmt(u.active_days), num: true },
        isZ ? { label: "Punkte", get: (u) => fmt(u.points), num: true } : { label: "XP", get: (u) => fmt(u.xp), num: true },
      ], list.slice(0, 500), "Keine Treffer.") + (list.length > 500 ? `<p class="muted small">Die ersten 500 von ${fmt(list.length)} – Suche verfeinern.</p>` : "");
      if (isZ) $("#users-table").querySelectorAll("[data-user]").forEach((b) => { b.onclick = () => renderUserReports(b.dataset.user, () => renderAllUsers(p)); });
      $("#users-count").textContent = `${fmt(list.length)} von ${fmt(all.length)}`;
    };

    view().innerHTML = head(title, `${fmt(all.length)} Nutzer ohne Bots`) + `
      <div class="tiles">
        ${tile("Aktiv heute", fmt(seenWithin(1)), "", `accent-${p}`)}
        ${tile("Aktiv in 7 Tagen", fmt(seenWithin(7)), "", `accent-${p}`)}
        ${tile("Aktiv in 30 Tagen", fmt(seenWithin(30)), "", `accent-${p}`)}
        ${tile("Länger als 30 Tage weg", fmt(all.length - seenWithin(30)), "oder nie aktiv", `accent-${p}`)}
        ${tile("Nie eingeloggt", fmt(never), "Konto angelegt, aber kein Login", `accent-${p}`)}
      </div>
      <div class="toolbar" style="margin:18px 0 10px">
        <input type="search" id="users-q" placeholder="Name oder E-Mail suchen …" value="${esc(st.q)}" style="max-width:320px">
        <label class="check" style="gap:8px">Sortieren nach
          <select id="users-sort" style="width:auto">${sorts.map(([k, l]) => `<option value="${k}"${k === st.sort ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        <span class="muted small" id="users-count"></span>
      </div>
      <section class="panel" id="users-table"></section>`;
    $("#users-q").addEventListener("input", (e) => { st.q = e.target.value; draw(); });
    $("#users-sort").addEventListener("change", (e) => { st.sort = e.target.value; draw(); });
    draw();
  }

  // ---------- Meilensteine (gespeichert im Zitat-Projekt, gelten für beide Apps)
  const MILESTONE_APPS = { beide: "Beide Apps", zitat: "Zitat des Tages", wort: "Wort des Tages" };

  function editMilestone(r = {}) {
    formDialog({
      title: r.id ? "Meilenstein bearbeiten" : "Neuer Meilenstein",
      fields: [
        { name: "title", label: "Was ist passiert?", value: r.title, required: true, placeholder: "z. B. Veröffentlichung im Play Store" },
        [{ name: "day", label: "Datum", type: "date", value: r.day || todayIso(), required: true },
          { name: "app", label: "App", type: "select", value: r.app || "beide", options: Object.entries(MILESTONE_APPS).map(([value, label]) => ({ value, label })) }],
        { name: "note", label: "Text (optional, öffentlich sichtbar)", type: "textarea", value: r.note },
      ],
      danger: r.id ? "Löschen" : null,
      onSubmit: async (d) => {
        if (!d.title || !d.day) throw new Error("Bitte Titel und Datum angeben.");
        const body = { title: d.title, day: d.day, app: d.app, note: nullIfEmpty(d.note) };
        if (r.id) await api("zitat", `milestones?id=eq.${Number(r.id)}`, { method: "PATCH", body, prefer: "return=minimal" });
        else await api("zitat", "milestones", { method: "POST", body, prefer: "return=minimal" });
        toast("Gespeichert");
        renderMilestones();
      },
      onDanger: async () => {
        if (!confirm("Diesen Meilenstein wirklich löschen?")) throw new Error("Abgebrochen");
        await api("zitat", `milestones?id=eq.${Number(r.id)}`, { method: "DELETE" });
        toast("Gelöscht");
        renderMilestones();
      },
    });
  }

  async function renderMilestones() {
    const title = "Meilensteine";
    const add = `<button class="btn small primary" data-add>+ Meilenstein</button>`;
    view().innerHTML = head(title, "", add) + loading();
    let rows;
    try {
      rows = await api("zitat", "milestones?select=id,day,title,note,app&order=day.desc,id.desc");
    } catch (e) {
      view().innerHTML = head(title) + `<div class="note-box">${/milestones/.test(e.message) ? "Dafür fehlt noch die Tabelle – bitte das SQL „Zitat_9_Meilensteine.sql“ ausführen." : esc(e.message)}</div>`;
      return;
    }
    const today = todayIso();
    const years = [...new Set(rows.map((r) => r.day.slice(0, 4)))];
    view().innerHTML = head(title, rows.length ? `${fmt(rows.length)} ${rows.length === 1 ? "Eintrag" : "Einträge"}` : "", add)
      + `<div class="note-box">Einträge erscheinen ab ihrem Datum öffentlich auf <a href="/meilensteine.html" target="_blank" rel="noopener">wortdestages.eu/meilensteine.html</a>. Geplante Einträge siehst bis dahin nur du.</div>`
      + (rows.length
      ? years.map((y) => `<h3 class="ms-year">${y}</h3><div class="timeline">${rows.filter((r) => r.day.startsWith(y)).map((r) => `
          <div class="ms-row accent-${r.app}" data-id="${r.id}" tabindex="0">
            <div class="ms-date">${wdDay(r.day)}${r.day > today ? `<span class="ms-soon">geplant</span>` : ""}</div>
            <div class="ms-body"><b>${esc(r.title)}</b><span class="ms-app">${esc(MILESTONE_APPS[r.app] || r.app)}</span>${r.note ? `<p>${esc(r.note)}</p>` : ""}</div>
          </div>`).join("")}</div>`).join("")
      : `<div class="note-box">Noch keine Meilensteine. Trag den ersten ein, zum Beispiel die Veröffentlichung im Play Store.</div>`);
    view().querySelector("[data-add]").addEventListener("click", () => editMilestone());
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    view().querySelectorAll(".ms-row").forEach((el) => {
      const open = () => editMilestone(byId[el.dataset.id]);
      el.addEventListener("click", open);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    });
  }

  // ---------------------------------------------------------------- Webseite (anonyme Aufrufe aus zaehler.js)

  async function renderWebsite() {
    const s = await rpc("zitat", "admin_site_views", { p_days: 60 });
    if (!s) throw new Error("Keine Berechtigung für die Webseiten-Statistik.");
    // Tage vor dem Start der Zählung weglassen, sonst drücken sie den Durchschnitt
    const start = (s.days || []).findIndex((d) => Number(d.views) > 0);
    const days = (s.days || []).slice(Math.max(0, start));
    const sum = (n) => days.slice(-n).reduce((a, d) => a + Number(d.views || 0), 0);
    const today = days.length ? Number(days[days.length - 1].views || 0) : 0;
    const c = PROJECTS.zitat.color;
    view().innerHTML = head("Webseite", "Aufrufe von wortdestages.eu – anonym gezählt, ohne Cookies") + `
      <div class="tiles">
        ${tile("Aufrufe heute", fmt(today), "", "accent-zitat")}
        ${tile("Aufrufe (7 Tage)", fmt(sum(7)), "", "accent-zitat")}
        ${tile("Aufrufe (30 Tage)", fmt(sum(30)), "", "accent-zitat")}
        ${tile("Aufrufe gesamt", fmt(s.total), "seit Beginn der Zählung", "accent-zitat")}
      </div>
      ${rangeHead("Verlauf")}<div class="charts">
        ${trendPanel({ id: "web-days", title: "Seitenaufrufe pro Tag", desc: "Jeder Aufruf einer Seite zählt einmal", wide: true, days: days.map((d) => d.day), unit: "Aufrufe", series: [{ key: "views", label: "Aufrufe", color: c, data: days.map((d) => Number(d.views || 0)) }] })}
      </div>
      <div class="charts" style="margin-top:14px">
        <section class="panel"><h3>Meistbesuchte Seiten</h3><p class="desc">Letzte 60 Tage</p>
          ${table([{ label: "Seite", get: (x) => x.page, clip: true }, { label: "Aufrufe", get: (x) => fmt(x.views), num: true }], s.pages || [])}</section>
        <section class="panel"><h3>Videoaufrufe auf der Webseite</h3><p class="desc">Gesamt · einmal pro Video und Besuch</p>
          ${table([{ label: "Video", get: (x) => x.video.replace(/\.[^.]+$/, ""), clip: true }, { label: "Aufrufe", get: (x) => fmt(x.views), num: true }], s.videos || [])}</section>
      </div>`;
    drawTrends();
  }


  // ---------------------------------------------------------------- Kommentare (beide Apps)
  // Neueste Kommentare an Beiträgen, Videos und Autoren. „Neu“ = seit dem letzten Besuch dieser Seite
  // (auf diesem Gerät gemerkt). Antworten gehen direkt unter dem Admin-Konto der jeweiligen App raus.

  const COMMENTS_SEEN = "wdt-admin-comments-seen";
  const commentsSeen = () => localStorage.getItem(COMMENTS_SEEN) || "1970-01-01T00:00:00Z";

  async function fetchComments(limit = 150) {
    const out = [];
    await Promise.all(Object.keys(PROJECTS).filter(loggedIn).map(async (p) => {
      try { (await rpc(p, "admin_comments", { p_limit: limit })).forEach((r) => out.push({ ...r, app: p })); }
      catch (e) { out.push({ app: p, error: e.message }); }
    }));
    return out;
  }

  // Social Media: Kommentarzahlen je Beitrag kommen täglich aus Buffer (Tabelle social_metrics).
  // Die Texte selbst liefert Buffer nicht – deshalb Link zum Beitrag, „neu“ = Zahl gestiegen seit dem letzten Besuch.
  const SOCIAL_SEEN = "wdt-admin-social-comments-seen";
  const socialSeen = () => { try { return JSON.parse(localStorage.getItem(SOCIAL_SEEN)) || null; } catch { return null; } };
  async function fetchSocialComments() {
    const out = [], errors = [];
    await Promise.all(Object.keys(PROJECTS).filter(loggedIn).map(async (p) => {
      try {
        (await socialPosts(p, "select=post_id,platform,day,sent_at,link,text_snippet,comments,updated_at&comments=gt.0&order=day.desc"))
          .forEach((r) => out.push({ ...r, app: p, key: `${p}|${r.platform}|${r.post_id}`, n: Number(r.comments) || 0 }));
      } catch (e) { errors.push({ app: p, error: e.message }); }
    }));
    // Echte Kommentare mit Text (YouTube direkt über die API), Tabelle social_comments
    const texts = [];
    await Promise.all(Object.keys(PROJECTS).filter(loggedIn).map(async (p) => {
      try { (await api(p, `social_comments?select=*&order=published_at.desc&limit=200`)).forEach((r) => texts.push({ ...r, app: r.app || p })); }
      catch { /* Tabelle fehlt in dieser App noch */ }
    }));
    // Wo die Texte vorliegen, entfällt die reine Zählerzeile. „youtube-videos“ sind Videos desselben YouTube-Kanals,
    // deshalb zählt die Plattform ohne Zusatz – sonst stünde derselbe Kommentar zweimal da.
    const base = (pl) => String(pl).split("-")[0];
    const direct = new Set(texts.map((t) => `${t.app}|${base(t.platform)}`));
    const once = [...new Map(texts.map((t) => [t.id, t])).values()].sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
    return { rows: out.filter((r) => !direct.has(`${r.app}|${base(r.platform)}`)), texts: once, errors };
  }
  // Haken „erledigt“ – liegt in der Datenbank der jeweiligen App (Tabelle admin_done), gilt also auf allen Geräten
  const doneKey = {
    app: (r) => `app|${r.kind}|${r.id}`,
    text: (t) => `text|${t.platform}|${t.id}`,
    count: (r) => `count|${r.platform}|${r.post_id}|${r.n}`, // mit Anzahl: kommt ein Kommentar dazu, ist die Zeile wieder offen
  };
  async function fetchDone() {
    const done = new Set(), errors = [];
    await Promise.all(Object.keys(PROJECTS).filter(loggedIn).map(async (p) => {
      try { (await api(p, "admin_done?select=key&order=done_at.desc&limit=1000")).forEach((r) => done.add(`${p}|${r.key}`)); }
      catch (e) { errors.push({ app: p, error: e.message }); }
    }));
    return { done, errors };
  }
  const setDone = (p, key, on) => on
    ? api(p, "admin_done?on_conflict=key", { method: "POST", body: { key }, prefer: "resolution=ignore-duplicates,return=minimal" })
    : api(p, `admin_done?key=eq.${encodeURIComponent(key)}`, { method: "DELETE", prefer: "return=minimal" });
  const doneBox = (p, key, on) => `<label class="c-done" title="Erledigt"><input type="checkbox" data-done="${esc(key)}" data-app="${p}"${on ? " checked" : ""}><span>Erledigt</span></label>`;
  let showDone = false;

  const socialNew = (r, seen) => seen ? Math.max(0, r.n - (seen[r.key] || 0)) : 0;

  async function loadCommentBadge() {
    const seen = commentsSeen();
    const [rows, social, { done }] = await Promise.all([fetchComments(60), fetchSocialComments(), fetchDone()]);
    const sseen = socialSeen();
    const n = rows.filter((r) => !r.error && !r.is_me && r.created_at > seen && !done.has(`${r.app}|${doneKey.app(r)}`)).length
      + social.rows.filter((r) => !done.has(`${r.app}|${doneKey.count(r)}`)).reduce((a, r) => a + socialNew(r, sseen), 0)
      + social.texts.filter((t) => !t.is_mine && t.published_at > seen && !done.has(`${t.app}|${doneKey.text(t)}`)).length;
    document.querySelectorAll('[data-badge="comments"]').forEach((el) => { el.textContent = n ? String(n) : ""; });
  }

  // Kurzname eines Videos wie auf wortdestages.eu/video/ (Teil vor „–“, ohne Umlaute)
  const videoSlug = (t) => t.split(" – ")[0].toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  async function renderComments(keepSeen) {
    const title = "Kommentare";
    view().innerHTML = head(title, "Beide Apps · neueste zuerst") + loading();
    // Beim Neuzeichnen nach Haken/Löschen bleiben die „neu“-Punkte dieses Besuchs stehen
    const seen = keepSeen?.seen ?? commentsSeen();
    const [everything, social, { done, errors: doneErrors }] = await Promise.all([fetchComments(), fetchSocialComments(), fetchDone()]);
    const sseen = keepSeen ? keepSeen.sseen : socialSeen();
    const again = () => renderComments({ seen, sseen });
    const isDone = (kind, r) => done.has(`${r.app}|${doneKey[kind](r)}`);
    const nDone = everything.filter((r) => !r.error && isDone("app", r)).length + social.texts.filter((t) => isDone("text", t)).length + social.rows.filter((r) => isDone("count", r)).length;
    const visible = (kind) => (r) => r.error || showDone || !isDone(kind, r);
    const all = everything.filter(visible("app"));
    social.texts = social.texts.filter(visible("text"));
    social.rows = social.rows.filter(visible("count"));
    social.rows.forEach((r) => { r.neu = socialNew(r, sseen); });
    social.rows.sort((a, b) => (b.neu > 0) - (a.neu > 0) || String(b.sent_at || b.day).localeCompare(String(a.sent_at || a.day)));
    const textNeu = social.texts.filter((t) => !t.is_mine && t.published_at > seen);
    const socialNeu = social.rows.reduce((a, r) => a + r.neu, 0) + textNeu.length;
    const textHtml = social.texts.length ? `<div class="crows ctexts">${social.texts.slice(0, 60).map((t) => {
      const neu = !t.is_mine && t.published_at > seen;
      const ok = isDone("text", t);
      return `<div class="cwrap${ok ? " is-done" : ""}"><a class="crow ctext${neu ? " is-new" : ""}${t.is_mine ? " is-me" : ""}" href="${esc(t.link)}" target="_blank" rel="noopener" title="Kommentar auf ${esc(PLATFORM_NAMES[t.platform] || t.platform)} öffnen">
        <span class="c-app" title="${esc(PROJECTS[t.app]?.name || t.app)}"><span class="dot ${t.app}"></span></span>
        <span class="c-pl">${esc(PLATFORM_NAMES[t.platform] || t.platform)}</span>
        <span class="c-body"><span class="c-who">${neu ? `<i class="c-new"></i>` : ""}${t.is_mine ? "Du" : esc(t.author || "?")}${t.parent_id ? ` <span class="muted">· Antwort</span>` : ""}</span> ${esc(t.text || "")}
          <span class="c-ctx">${esc(t.post_title || "")}</span></span>
        <span class="c-day">${dateTime(t.published_at)}</span>
        <span class="c-go">↗</span></a>${doneBox(t.app, doneKey.text(t), ok)}</div>`; }).join("")}</div>` : "";
    const socialStand = [...social.rows, ...social.texts].reduce((m, r) => (r.updated_at > m ? r.updated_at : m), "");
    const socialHtml = `<h2 class="sec-title">Social Media</h2>
      <p class="muted small sec-sub">Alle 2 Stunden aktualisiert${socialStand ? ` · Stand ${dateTime(socialStand)}` : ""} · Klick öffnet den Kommentar, dort antworten</p>`
      + social.errors.map((e) => `<div class="note-box">${esc(PROJECTS[e.app].name)}: ${esc(e.error)}</div>`).join("")
      + textHtml
      + (social.rows.length ? `<p class="muted small sec-sub">Weitere Plattformen – nur Anzahl, Text über Buffer nicht abrufbar:</p><div class="crows">${social.rows.map((r) => {
        const inner = `
        <span class="c-app" title="${esc(PROJECTS[r.app].name)}"><span class="dot ${r.app}"></span></span>
        <span class="c-pl">${esc(PLATFORM_NAMES[r.platform] || r.platform)}</span>
        <span class="c-text">${esc(r.text_snippet || "–")}</span>
        <span class="c-day">${r.day ? shortDay(r.day) : ""}</span>
        <span class="c-n">${r.neu ? `<i class="c-new" title="${fmt(r.neu)} neu seit dem letzten Besuch"></i>` : ""}${fmt(r.n)} ${r.n === 1 ? "Kommentar" : "Kommentare"}</span>
        <span class="c-go">${r.link ? "↗" : ""}</span>`;
        const ok = isDone("count", r);
        return `<div class="cwrap${ok ? " is-done" : ""}">${r.link ? `<a class="crow${r.neu ? " is-new" : ""}" href="${esc(r.link)}" target="_blank" rel="noopener" title="Beitrag öffnen">${inner}</a>` : `<div class="crow">${inner}</div>`}${doneBox(r.app, doneKey.count(r), ok)}</div>`;
      }).join("")}</div>` : (social.texts.length ? "" : `<p class="empty">Keine offenen Kommentare auf Social Media.</p>`))
      + `<h2 class="sec-title">In den Apps</h2>`;
    const errors = all.filter((r) => r.error);
    const rows = all.filter((r) => !r.error).sort((a, b) => b.created_at.localeCompare(a.created_at));
    // Beantwortet = nach dem Kommentar hat das Admin-Konto am selben Ziel geschrieben
    const key = (r) => `${r.app}|${r.kind}|${r.target}`;
    const lastMine = {};
    everything.filter((r) => !r.error).filter((r) => r.is_me).forEach((r) => { if (!lastMine[key(r)] || r.created_at > lastMine[key(r)]) lastMine[key(r)] = r.created_at; });
    const fresh = rows.filter((r) => !r.is_me && r.created_at > seen).length;
    const kindLabel = (r) => r.kind === "video" ? "Video" : r.kind === "author" ? "Autor" : "Beitrag";
    const context = (r) => {
      if (r.kind === "video") {
        const anim = r.target_label.startsWith("videos/animation/");
        const t = r.target_label.replace(/^videos\/(animation\/)?/, "").replace(/\.[^.]+$/, "");
        return `🎬 <a href="https://wortdestages.eu/video/?${anim ? "animation-" + videoSlug(t.replace(/ – /g, " ")) : videoSlug(t)}" target="_blank" rel="noopener">${esc(t)} ↗</a>`;
      }
      if (r.kind === "author") return `👤 Autorenseite <b>${esc(r.target_label)}</b> (Austausch)`;
      return `💬 Beitrag von <b>${esc(r.target_owner || "?")}</b>: <span class="quote-ctx">„${esc(r.target_label)}${r.target_label.length >= 160 ? "…" : ""}“</span>`;
    };
    const neuGesamt = fresh + socialNeu;
    view().innerHTML = head(title, `Social Media & Apps · ${neuGesamt ? `<b>${neuGesamt} neu</b>` : "nichts Neues"} seit dem letzten Besuch`)
      + `<div class="actions r-tabs"><button class="btn small" data-showdone>${showDone ? "Erledigte ausblenden" : `Erledigte anzeigen (${nDone})`}</button></div>`
      + doneErrors.map((e) => `<div class="note-box">${esc(PROJECTS[e.app].name)} (Haken): ${esc(e.error)}</div>`).join("")
      + socialHtml
      + errors.map((e) => `<div class="note-box">${esc(PROJECTS[e.app].name)}: ${esc(e.error)}</div>`).join("")
      + (rows.length ? `<div class="list">${rows.map((r, i) => {
        const isNew = !r.is_me && r.created_at > seen;
        const answered = !r.is_me && lastMine[key(r)] > r.created_at;
        return `
      <article class="item comment${isNew ? " is-new" : ""}${r.is_me ? " is-me" : ""}${isDone("app", r) ? " is-done" : ""}" data-i="${i}">
        <div class="meta"><span class="dot ${r.app}"></span> ${esc(PROJECTS[r.app].name)} · ${kindLabel(r)} · ${dateTime(r.created_at)}
          ${isNew ? `<i class="c-new" title="Neu seit dem letzten Besuch"></i>` : ""}${answered ? `<span class="pill ok">✓ beantwortet</span>` : ""}${r.parent_id ? `<span class="pill">Antwort</span>` : ""}</div>
        <div class="meta">${context(r)}</div>
        <div class="body"><b>${r.is_me ? "Du" : esc(r.user_name || "?")}:</b> ${esc(r.text)}</div>
        <div class="actions">${r.is_me ? "" : `<button class="btn small ghost" data-reply>Antworten</button>`}<button class="btn small ghost danger" data-del>Löschen</button>${doneBox(r.app, doneKey.app(r), isDone("app", r))}</div>
        ${r.is_me ? "" : `
        <form class="reply" hidden><textarea maxlength="500" placeholder="Antwort an ${esc(r.user_name || "")} …" required></textarea>
          <div class="actions"><button class="btn small primary" type="submit">Senden</button><button class="btn small ghost" type="button" data-cancel>Abbrechen</button></div></form>`}
      </article>`; }).join("")}</div>` : `<p class="empty">Keine offenen Kommentare in den Apps.</p>`);
    localStorage.setItem(COMMENTS_SEEN, new Date().toISOString());
    if (!social.errors.length) localStorage.setItem(SOCIAL_SEEN, JSON.stringify(Object.fromEntries(social.rows.map((r) => [r.key, r.n]))));
    document.querySelectorAll('[data-badge="comments"]').forEach((el) => { el.textContent = ""; });
    view().querySelector("[data-showdone]").onclick = () => { showDone = !showDone; again(); };
    view().querySelectorAll("[data-done]").forEach((box) => {
      box.onchange = async () => {
        box.disabled = true;
        try { await setDone(box.dataset.app, box.dataset.done, box.checked); await again(); }
        catch (e) { box.checked = !box.checked; box.disabled = false; toast(e.message, true); }
      };
    });
    view().querySelectorAll(".item.comment").forEach((el) => {
      const r = rows[Number(el.dataset.i)];
      el.querySelector("[data-del]").onclick = async (ev) => {
        const replies = !r.parent_id && r.kind !== "post" ? " Antworten darauf werden mit gelöscht." : "";
        if (!confirm(`Kommentar von ${r.is_me ? "dir" : r.user_name || "?"} in der App endgültig löschen?${replies}\n\n„${r.text.slice(0, 200)}“`)) return;
        ev.target.disabled = true;
        try {
          await rpc(r.app, { video: "delete_video_comment", author: "delete_author_comment" }[r.kind] || "delete_comment", { p_id: r.id });
          toast("Kommentar gelöscht");
          await again();
        } catch (e) { toast(e.message, true); ev.target.disabled = false; }
      };
      const form = el.querySelector("form.reply");
      if (!form) return;
      const ta = form.querySelector("textarea");
      el.querySelector("[data-reply]").onclick = () => {
        form.hidden = false;
        if (!ta.value && r.user_name && r.kind === "post") ta.value = `@${r.user_name} `;
        ta.focus();
      };
      form.querySelector("[data-cancel]").onclick = () => { form.hidden = true; };
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const text = ta.value.trim(); if (!text) return;
        form.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        try {
          if (r.kind === "video") await rpc(r.app, "add_video_comment", { p_video: r.target, p_text: text, p_parent: r.parent_id || r.id });
          else if (r.kind === "author") await rpc(r.app, "add_author_comment", { p_author: r.target, p_text: text, p_parent: r.parent_id || r.id });
          else await rpc(r.app, "add_comment", { p_post: Number(r.target), p_text: text });
          toast("Antwort gesendet");
          await again();
        } catch (e) { toast(e.message, true); form.querySelectorAll("button").forEach((b) => { b.disabled = false; }); }
      };
    });
  }

  // ---------------------------------------------------------------- Navigation

  const ROUTES = {
    overview: [null, renderOverview],
    comments: [null, () => renderComments()],
    milestones: ["zitat", renderMilestones],
    "social-all": [null, renderSocialAll],
    website: ["zitat", renderWebsite],
    "zitat-stats": ["zitat", renderZitatStats],
    "zitat-plan": ["zitat", renderZitatPlan],
    "zitat-suggestions": ["zitat", renderZitatSuggestions],
    "zitat-reports": ["zitat", renderZitatReports],
    "zitat-ideas": ["zitat", renderZitatIdeas],
    "zitat-users": ["zitat", renderZitatUsers],
    "wort-stats": ["wort", renderWortStats],
    "wort-plan": ["wort", renderWortPlan],
    "wort-suggestions": ["wort", renderWortSuggestions],
    "wort-ideas": ["wort", renderWortIdeas],
    "wort-users": ["wort", renderWortUsers],
    "zitat-social": ["zitat", () => renderSocial("zitat")],
    "wort-social": ["wort", () => renderSocial("wort")],
    "zitat-allusers": ["zitat", () => renderAllUsers("zitat")],
    "wort-allusers": ["wort", () => renderAllUsers("wort")],
  };

  async function route() {
    const key = ROUTES[location.hash.slice(1)] ? location.hash.slice(1) : "overview";
    document.querySelectorAll("#nav a").forEach((a) => a.toggleAttribute("aria-current", a.getAttribute("href") === `#${key}`));
    mobileNav(key);
    destroyCharts();
    const [p, render] = ROUTES[key];
    if (p && !loggedIn(p)) { view().innerHTML = notLoggedIn(p); bindRelogin(); return; }
    try { await render(); } catch (e) {
      if (/abgelaufen|Nicht angemeldet/.test(e.message)) return showLogin(e.message);
      view().innerHTML += `<div class="note-box">${esc(e.message)}</div>`;
    }
    view().focus({ preventScroll: true });
  }

  // Handy: untere Leiste, Reiter je App und ausklappbares Menü (am PC per CSS ausgeblendet)
  const app = $("#app"), menuBtn = $("#menu");
  function setMenu(open) {
    app.classList.toggle("menu-open", open);
    menuBtn.setAttribute("aria-expanded", String(open));
    if (open) $("#nav a[aria-current]")?.focus();
  }
  menuBtn.addEventListener("click", () => setMenu(!app.classList.contains("menu-open")));
  $("#shade").addEventListener("click", () => setMenu(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && app.classList.contains("menu-open")) { setMenu(false); menuBtn.focus(); } });
  $("#nav").addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });

  function mobileNav(key) {
    setMenu(false);
    const group = key.split("-")[0];
    const inApp = !!PROJECTS[group];
    let hit = false;
    document.querySelectorAll("#tabs a").forEach((a) => {
      const on = a.dataset.group ? inApp && a.dataset.group === group : a.getAttribute("href") === `#${key}`;
      hit = hit || on;
      a.toggleAttribute("aria-current", on);
    });
    menuBtn.toggleAttribute("aria-current", !hit);
    const sub = $("#subnav");
    sub.hidden = !inApp;
    sub.innerHTML = inApp ? document.querySelector(`.nav-group[data-project="${group}"]`).innerHTML.replace(/<span class="nav-title">.*?<\/span>\s*(?=<a)/s, "") : "";
    const cur = sub.querySelector("[aria-current]");
    if (cur) sub.scrollLeft = cur.offsetLeft - 60;
    window.scrollTo(0, 0);
  }

  function bindRelogin() {
    view().querySelector("[data-relogin]")?.addEventListener("click", (e) => { e.preventDefault(); showLogin(); });
  }

  function showApp() {
    $("#login").hidden = true;
    $("#app").hidden = false;
    document.querySelectorAll(".nav-group").forEach((g) => g.classList.toggle("disabled", !loggedIn(g.dataset.project)));
    route();
    loadStats("zitat");
    loadStats("wort");
    loadCommentBadge().catch(() => {});
  }

  function showLogin(msg = "") {
    $("#app").hidden = true;
    $("#login").hidden = false;
    $("#login-error").textContent = msg;
  }

  // ---------------------------------------------------------------- Start

  $("#same").addEventListener("change", (e) => { $("#cred-wort").hidden = e.target.checked; });

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const same = $("#same").checked;
    const creds = {
      zitat: { email: f.get("zitat-email").trim(), password: f.get("zitat-password") },
      wort: same ? null : { email: f.get("wort-email").trim(), password: f.get("wort-password") },
    };
    creds.wort = creds.wort && creds.wort.email ? creds.wort : creds.zitat;
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    $("#login-error").textContent = "";
    const errors = [];
    await Promise.all(Object.keys(PROJECTS).map(async (p) => {
      try {
        await authCall(p, "password", creds[p]);
        await loadStats(p, true);
        if (statsError[p] && /Admin/i.test(statsError[p])) { saveSession(p, null); errors.push(`${PROJECTS[p].name}: kein Admin-Konto`); }
      } catch (err) {
        errors.push(`${PROJECTS[p].name}: ${err.message}`);
      }
    }));
    btn.disabled = false;
    e.target.querySelectorAll("input[type=password]").forEach((i) => { i.value = ""; });
    if (loggedIn("zitat") || loggedIn("wort")) {
      if (errors.length) toast(errors.join(" · "), true);
      showApp();
    } else {
      $("#login-error").textContent = errors.join(" · ");
    }
  });

  $("#logout").addEventListener("click", () => {
    for (const p of Object.keys(PROJECTS)) saveSession(p, null);
    stats.zitat = stats.wort = null;
    location.hash = "";
    showLogin();
  });

  $("#refresh").addEventListener("click", async () => {
    stats.zitat = stats.wort = null;
    await route();
    loadCommentBadge().catch(() => {});
    toast("Aktualisiert");
  });

  window.addEventListener("hashchange", () => { if (!$("#app").hidden) route(); });

  if (loggedIn("zitat") || loggedIn("wort")) showApp();
  else showLogin();
})();
