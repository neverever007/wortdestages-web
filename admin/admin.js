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
  // „21.–27.12.“ bzw. „28.12.–3.1.“ – eine Woche darf nicht wie ein einzelner Tag aussehen
  const weekSpan = (iso) => {
    const a = parse(iso), b = parse(shiftIso(iso, 6)), m = (d) => d.getUTCMonth() + 1;
    return `${a.getUTCDate()}.${m(a) === m(b) ? "" : `${m(a)}.`}–${b.getUTCDate()}.${m(b)}.`;
  };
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
      if (opts.sums) opts.sums.forEach((v, i) => { const b = chart.getDatasetMeta(0).data[i]; if (v > opts.cap) cuts.push({ v, x: b.x, w: b.width || 0 }); });
      else chart.data.datasets.forEach((ds, k) => {
        ds.data.forEach((v, i) => { if (v > opts.cap) cuts.push({ v, x: chart.getDatasetMeta(k).data[i].x, w: chart.getDatasetMeta(k).data[i].width || 0 }); });
      });
      ctx.save();
      ctx.font = `600 11px ${Chart.defaults.font.family}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      const placed = [];
      cuts.sort((x, y) => y.v - x.v).forEach((c) => {
        if (c.w) {
          ctx.strokeStyle = cssVar("--bg");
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
  // spec: id, title, days (ISO), unit, series [{ label, color, data }], agg "sum" | "avg", week, n (feste Länge), stack (Reihen stapeln),
  //       variants (Kennzahlen zum Umschalten), onDay (Antippen eines Tages in der Wochenansicht), hero (Kennzahl darüber, Standard an)
  const RANGES = { day: [[7, "7 Tage"], [30, "30 Tage"], [60, "60 Tage"]], long: [[7, "7 Tage"], [30, "30 Tage"], [90, "90 Tage"], [0, "Alles"]] };
  const RANGE_KEY = "wdt-admin-zeitraum";
  const rangeState = { day: 7, long: 7 };
  try { Object.assign(rangeState, JSON.parse(localStorage.getItem(RANGE_KEY)) || {}); } catch { /* Standard */ }
  for (const k of Object.keys(RANGES)) if (!RANGES[k].some(([n]) => n === rangeState[k])) rangeState[k] = 7;
  const saveRange = () => { try { localStorage.setItem(RANGE_KEY, JSON.stringify(rangeState)); } catch { /* nur für diesen Besuch */ } };

  const rangeSeg = (kind) => `<div class="seg" role="group" aria-label="Zeitraum">${RANGES[kind].map(([n, l]) => `<button type="button" data-range="${kind}:${n}" aria-pressed="${rangeState[kind] === n}">${l}</button>`).join("")}</div>`;
  const lastDays = (n) => (n ? `in den letzten ${n} Tagen` : "insgesamt");

  function trendPanel(spec) {
    trends.push({ agg: "sum", unit: "Anzahl", range: "day", hero: true, variant: 0, ...spec, full: false });
    return `<section class="trend" id="${spec.id}">
      <div data-part="variants"></div>
      <div data-part="hero"></div>
      <div data-part="legend"></div>
      <div data-part="week"></div>
      <div class="chart-box"><canvas role="img" aria-label="${esc(spec.title)}"></canvas></div>
      <div data-part="note" class="cut-note"></div>
      <p data-part="hint" class="desc trend-hint"></p>
      <details class="as-table"><summary>Zahlen als Tabelle</summary><div data-part="table"></div></details>
    </section>`;
  }

  const total = (list) => list.reduce((a, b) => a + (Number(b) || 0), 0);
  const oneDigit = (n) => n > 0 && n < 0.05 ? "unter 0,1" : n.toLocaleString("de-DE", { maximumFractionDigits: n < 10 ? 1 : 0 });

  // „12 % mehr als in den 7 Tagen davor“ – bei kleinen Zahlen lieber die Zahl selbst
  function delta(now, before, n, show = (v) => fmt(Math.round(v))) {
    if (before === null || before === undefined) return "";
    const p = before ? Math.round((100 * (now - before)) / before) : null;
    if (p === null || before < 20 || Math.abs(p) > 200) return now === before ? `Genauso viel wie in den ${n} Tagen davor` : `<span class="${now > before ? "up" : "down"}">${now > before ? "▲" : "▼"}</span> In den ${n} Tagen davor: ${show(before)}`;
    return p === 0 ? `Genauso viel wie in den ${n} Tagen davor` : `<span class="${p > 0 ? "up" : "down"}">${p > 0 ? "▲" : "▼"} ${fmt(Math.abs(p))} %</span> ${p > 0 ? "mehr" : "weniger"} als in den ${n} Tagen davor`;
  }

  // Wochenansicht: jeder Tag mit Zahl, deshalb ohne Achse und ohne Kappen-Hinweis
  function weekBars(t, days, visible, sums) {
    const all = t.stack ? sums : visible.flatMap((s) => s.values);
    const max = (t.full ? null : outlierCap(all)) * 1.35 || Math.max(...all, 1);
    const h = (v) => (v ? `calc((100% - 20px) * ${Math.max(0.015, Math.min(1, v / max)).toFixed(3)})` : "0"); // 20px für die Zahl darüber
    const tag = t.onDay ? "button" : "div";
    return `<div class="week">${days.map((d, i) => {
      const cols = t.stack
        ? `<span class="w-col"><b>${fmt(Math.round(sums[i]))}</b><span class="w-bar${sums[i] > max ? " cut" : ""}" style="height:${h(sums[i])}">${visible.map((s) => (s.values[i] ? `<i style="flex:${s.values[i]};background:${s.color}"></i>` : "")).join("")}</span></span>`
        : visible.map((s) => `<span class="w-col"><b>${fmt(Math.round(s.values[i]))}</b><span class="w-bar${s.values[i] > max ? " cut" : ""}" style="height:${h(s.values[i])}"><i style="flex:1;background:${s.color}"></i></span></span>`).join("");
      const isToday = d === todayIso();
      return `<${tag} class="w-day${isToday ? " today" : ""}"${t.onDay ? ` type="button" data-day="${d}" aria-pressed="${t.day === d}"` : ""} aria-label="${esc(longDay(d))}: ${visible.map((s) => `${esc(s.label)} ${fmt(Math.round(s.values[i]))}`).join(", ")}">
        <span class="w-plot">${cols}</span><span class="w-name">${isToday ? "Heute" : WD[parse(d).getUTCDay()]}<small>${parse(d).getUTCDate()}.${parse(d).getUTCMonth() + 1}.</small></span></${tag}>`;
    }).join("")}</div>`;
  }

  function drawTrend(t) {
    const root = document.getElementById(t.id);
    if (!root) return;
    const part = (n) => root.querySelector(`[data-part="${n}"]`);
    const el = root.querySelector("canvas");
    const today = todayIso();
    if (t.variants) {
      Object.assign(t, t.variants[t.variant]);
      part("variants").innerHTML = `<div class="chips" role="group" aria-label="Kennzahl">${t.variants.map((v, i) => `<button type="button" data-variant="${i}" aria-pressed="${i === t.variant}">${esc(v.label)}</button>`).join("")}</div>`;
      part("variants").querySelectorAll("[data-variant]").forEach((b) => {
        b.onclick = () => { const x = part("variants").firstElementChild.scrollLeft; t.variant = Number(b.dataset.variant); t.onVariant?.(t.variant); t.full = false; drawTrend(t); part("variants").firstElementChild.scrollLeft = x; part("variants").querySelector('[aria-pressed="true"]').focus({ preventScroll: true }); };
      });
    }
    const n = Math.min(t.n || (t.week ? 0 : rangeState[t.range]) || t.days.length, t.days.length);
    const from = t.days.length - n;
    const days = t.days.slice(from);
    const last = days[days.length - 1];
    const running = t.week ? shiftIso(last, 6) >= today : last === today; // letzter Tag / letzte Woche läuft noch
    const num = (d) => d.map((v) => Number(v) || 0);
    const visible = t.series.map((s) => ({ ...s, data: num(s.data), values: num(s.data).slice(from) }));
    const sumData = t.days.map((_, i) => total(visible.map((s) => s.data[i])));
    const sums = sumData.slice(from);
    const single = visible.length === 1, one = single || t.stack;
    const isWeek = !t.week && days.length <= 7;
    const step = t.week ? "Woche" : "Tag";
    const name = (d) => (t.week ? `Ganze Woche ${weekSpan(d)}` : wdDay(d));
    const axisDay = (d) => (t.week ? weekSpan(d) : shortDay(d));

    // Eine große Zahl, ein Satz dazu
    if (one && t.hero) {
      const avg = (l) => total(l) / (l.length || 1), f = t.agg === "avg" ? avg : total, show = t.agg === "avg" ? oneDigit : (v) => fmt(Math.round(v));
      const before = from >= n ? f(sumData.slice(from - n, from)) : null;
      part("hero").innerHTML = `<p class="hero"><b>${show(f(sums))}</b> ${esc(t.unit)}${t.agg === "avg" ? ` pro ${step}` : ""}</p><p class="hero-sub">${[before === null ? "" : delta(f(sums), before, n, show)].filter(Boolean).join("")}</p>`;
    } else part("hero").innerHTML = "";
    part("legend").innerHTML = single ? "" : `<div class="legend">${visible.map((s) => `<span><i class="bar" style="background:${s.color}"></i>${esc(s.label)} <b>${t.agg === "avg" ? `${oneDigit(total(s.values) / s.values.length)} pro ${step}` : fmt(Math.round(total(s.values)))}</b></span>`).join("")}</div>`;

    part("hint").textContent = t.hint || "";
    const box = root.querySelector(".chart-box"), fold = root.querySelector("details");
    if (t.chart) { t.chart.destroy(); charts = charts.filter((c) => c !== t.chart); t.chart = null; }
    box.hidden = fold.hidden = isWeek;
    part("note").innerHTML = "";
    part("week").innerHTML = isWeek ? weekBars(t, days, visible, sums) : "";
    if (isWeek) {
      if (t.onDay) part("week").querySelectorAll("[data-day]").forEach((b) => {
        b.onclick = () => {
          t.day = t.day === b.dataset.day ? null : b.dataset.day;
          part("week").querySelectorAll("[data-day]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.day === t.day)));
          t.onDay(t.day);
        };
      });
      return;
    }

    // Ausreißer
    const rowsForAxis = t.stack ? [sums] : visible.map((s) => s.values);
    const height = Math.max(...rowsForAxis.map((v) => outlierCap(v) || Math.max(...v)));
    const peak = Math.max(...rowsForAxis.flat());
    const hasCut = peak >= 2 * height;
    const axis = niceAxis(hasCut && !t.full ? height * 1.05 : peak);
    const cap = hasCut && !t.full ? axis.max : null;
    const cuts = cap ? rowsForAxis.flatMap((v) => v.map((x, i) => ({ v: x, i })).filter((x) => x.v > cap)).sort((a, b) => b.v - a.v) : [];
    part("note").innerHTML = !hasCut ? "" : `<span>${t.full
      ? "Volle Höhe, normale Tage wirken dadurch sehr klein."
      : `Höher als das Diagramm: ${cuts.slice(0, 3).map((x) => `${t.week ? "Woche " : ""}${axisDay(days[x.i])} <b>${fmt(Math.round(x.v))}</b>`).join(", ")}${cuts.length > 3 ? ` und ${cuts.length - 3} weitere` : ""}`}</span>
      <button type="button" class="linkish" data-full>${t.full ? "Ausreißer kappen" : "Ganz zeigen"}</button>`;
    const toggle = part("note").querySelector("[data-full]");
    if (toggle) toggle.onclick = () => { t.full = !t.full; drawTrend(t); part("note").querySelector("[data-full]")?.focus({ preventScroll: true }); };

    // Tabelle erst beim Aufklappen füllen
    const fill = () => {
      part("table").innerHTML = table([
        { label: t.week ? "Woche" : "Tag", get: (i) => (t.week ? weekSpan(days[i]) : wdDay(days[i])) },
        ...visible.map((s) => ({ label: single ? t.unit : s.label, get: (i) => fmt(Math.round(s.values[i])), num: true })),
      ], days.map((_, i) => i).reverse());
    };
    fold.ontoggle = () => { if (fold.open) fill(); };
    if (fold.open) fill();
    if (!window.Chart) { part("note").innerHTML = "Das Diagramm konnte nicht geladen werden. Die Zahlen stehen in der Tabelle."; return; }

    const datasets = one
      ? visible.map((s) => ({
        type: "bar", label: s.label, data: s.values, stack: "a", maxBarThickness: 30, categoryPercentage: 0.9, barPercentage: 0.85,
        backgroundColor: s.values.map((_, i) => alpha(s.color, running && i === s.values.length - 1 ? 0.4 : 1)),
      }))
      : visible.map((s) => ({
        type: "line", label: s.label, data: s.values, borderColor: s.color, backgroundColor: s.color, borderWidth: 2,
        pointRadius: days.length <= 20 ? 3 : 0, pointHoverRadius: 5, cubicInterpolationMode: "monotone",
        segment: { borderDash: (c) => (running && c.p1DataIndex === days.length - 1 ? [4, 4] : undefined) },
      }));
    const sc = scales(el, axis);
    sc.x.stacked = sc.y.stacked = one;
    t.chart = new Chart(el, {
      data: { labels: days.map(axisDay), datasets },
      plugins: [cutPlugin],
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        layout: { padding: { top: cap ? 20 : 4 } },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false }, cut: { cap, sums: t.stack ? sums : null },
          tooltip: { callbacks: {
            title: (items) => name(days[items[0].dataIndex]),
            label: (c) => ` ${c.dataset.label}: ${fmt(Math.round(c.raw))}`,
            footer: (items) => (running && items[0].dataIndex === days.length - 1 ? `läuft noch, ${step} ist nicht vollständig` : ""),
          } },
        },
        scales: sc,
      },
    });
    charts.push(t.chart);
  }

  function drawTrends() {
    chartTheme();
    trends.forEach(drawTrend);
    view().querySelectorAll("[data-range]").forEach((b) => {
      b.onclick = () => {
        const [kind, n] = b.dataset.range.split(":");
        rangeState[kind] = Number(n);
        saveRange();
        if (kind === "long") { const y = scrollY; renderSocial().then(() => scrollTo(0, y)); return; }
        view().querySelectorAll(`[data-range^="${kind}:"]`).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        trends.filter((t) => t.range === kind).forEach((t) => { t.full = false; drawTrend(t); });
      };
    });
  }
  matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (trends.length) route(); });

  // ---------- Verteilung als beschriftete Balken: jeder Wert steht daneben, auch neben einem Ausreißer
  function barsPanel(rows, app) {
    const sum = total(rows.map((r) => r.n)), max = Math.max(...rows.map((r) => r.n), 1);
    return sum ? `<div class="bars ${app}">${rows.map((r) => `<span class="b-label">${esc(r.label)}</span><span class="b-track"><i style="width:${((100 * r.n) / max).toFixed(1)}%"></i></span><b>${fmt(r.n)}</b><small>${Math.round((100 * r.n) / sum)} %</small>`).join("")}</div>` : `<p class="empty">Noch keine Daten.</p>`;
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
    const S = { wort: w, zitat: z }, apps = ["wort", "zitat"];
    const row = (label, f) => `<tr><th scope="row">${label}</th>${apps.map((p) => `<td>${S[p] ? f(S[p], p) : "–"}</td>`).join("")}</tr>`;
    const todo = [
      ["Kommentare", "#comments", "comments", Number(document.querySelector('[data-badge="comments"]')?.textContent || 0)],
      ["Wort-Vorschläge", "#wort-suggestions", "wort-suggestions", w?.open?.suggestions], ["Zitat-Vorschläge", "#zitat-suggestions", "zitat-suggestions", z?.open?.suggestions],
      ["Meldungen", "#zitat-reports", "zitat-reports", z?.open?.reports],
      ["Ideen zu Wort", "#wort-ideas", "wort-ideas", w?.open?.ideas], ["Ideen zu Zitat", "#zitat-ideas", "zitat-ideas", z?.open?.ideas],
    ].filter(([, , , n], i) => i === 0 || n);
    view().innerHTML = head("Übersicht", longDay(todayIso())) + `
      ${apps.filter((p) => !S[p]).map((p) => `<div class="note-box">${esc(PROJECTS[p].name)}: ${esc(statsError[p] || "Nicht angemeldet.")}</div>`).join("")}
      <div class="todo">${todo.map(([l, h, k, n]) => `<a href="${h}">${l}<b class="badge" data-badge="${k}">${n || ""}</b></a>`).join("")}</div>
      ${w?.daily || z?.daily ? `<div class="sec-head"><h2>Nutzer</h2>${rangeSeg("day")}</div>${trendPanel({
        id: "ov-trend", title: "Nutzer pro Tag", days: (w || z).daily.map((d) => d.day),
        variants: [["active", "Aktive Nutzer", "avg"], ["signups", "Neue Nutzer", "sum"]].map(([key, label, agg]) => ({
          label, unit: label, agg, series: apps.filter((p) => S[p]?.daily).map((p) => ({ label: APP_SHORT[p], color: PROJECTS[p].color, data: S[p].daily.map((d) => d[key]) })),
        })),
      })}` : ""}
      <div class="sec-head"><h2>Wort und Zitat im Vergleich</h2></div>
      <table class="versus"><thead><tr><td></td>${apps.map((p) => `<th scope="col"><a href="#${p}-stats" class="mark ${p}">${APP_SHORT[p]}</a></th>`).join("")}</tr></thead><tbody>
        ${row("Aktiv heute", (s) => fmt(s.active_today))}
        ${row("Aktiv in 7 Tagen", (s) => fmt(s.active_7))}
        ${row("Neu in 7 Tagen", (s) => fmt(s.new_7))}
        ${row("Nutzer gesamt", (s) => fmt(s.users_total))}
        ${row("Social-Aufrufe in 7 Tagen", (s, p) => `<span id="ov-views-${p}">…</span>`)}
        ${row("Heute gepostet", (s, p) => `<span id="ov-today-${p}">…</span>`)}
        ${row("Geplant bis", (s) => { const t = planUntil(s); return `<span class="${t.warn ? "bad-text" : ""}">${t.text}</span>`; })}
      </tbody></table>
      <p class="foot">Gezählt werden Konten, Gäste ohne Konto nicht.</p>`;
    drawTrends();
    const put = (id, text, warn) => { const el = $(`#${id}`); if (el) { el.textContent = text; el.classList.toggle("bad-text", !!warn); } };
    apps.filter((p) => S[p]).forEach((p) => socialToday(p).then((t) => put(`ov-today-${p}`, t.text, t.warn)));
    loadSocial().then((posts) => apps.forEach((p) => put(`ov-views-${p}`, social.errors[p] ? "–" : whole(viewsOf(inDays(posts, 7).filter((r) => r.app === p))))));
  }

  // ---------- Statistik einer App
  const STATS = {
    zitat: {
      daily: [["favorites", "Favoriten"], ["applied", "Angewendet"], ["quiz", "Quiz"], ["posts", "Beiträge"], ["shares", "Geteilt"]],
      top: (s) => [
        ["Beliebteste Zitate", (s.top_quotes || []).map((x) => ({ text: x.text, sub: x.author, n: x.favs })), "Favoriten"],
        ["Top-Nutzer", (s.top_users || []).map((x) => ({ text: x.username, sub: `${fmt(x.days)} aktive Tage`, n: x.points })), "Punkten"],
      ],
      more: (s, t) => [["Zitate in der Datenbank", t.quotes], ["davon noch nie gezeigt", s.planning?.unused_quotes], ["Favoriten", t.favorites], ["Im Alltag angewendet", t.applied], ["Quiz-Runden", t.quiz],
        ["Beiträge im Feed", t.posts], ["Reaktionen", t.reactions], ["Geteilt", t.shares], ["Duelle", t.duels], ["Einladungen", t.invites], ["Freundschaften", t.friendships], ["Zitat-Vorschläge", t.suggestions]],
    },
    wort: {
      daily: [["used", "Wort verwendet"], ["favorites", "Favoriten"], ["personal", "Eigene Wörter"], ["votes", "Bewertungen"], ["notif_clicks", "Erinnerung geöffnet"]],
      top: (s) => [
        ["Beliebteste Wörter", (s.top_favorites || []).map((x) => ({ text: x.wort, sub: shortDay(x.datum), n: x.n })), "Favoriten"],
        ["Top-Nutzer", (s.top_users || []).map((x) => ({ text: x.name, sub: LEVELS[x.level_key] || x.level_key, n: x.xp })), "XP"],
      ],
      more: (s, t) => [["Erschienene Wörter", t.words], ["davon aus der Community", t.community_words], ["Wort verwendet", t.used], ["Favoriten", t.favorites], ["Eigene Wörter", t.personal], ["Bewertungen", t.votes],
        ["Erinnerung eingeschaltet", s.notifications?.enabled], ["Erinnerung geöffnet", t.notif_clicks], ["Freundschaften", t.friendships], ["Wort-Vorschläge", t.suggestions], ["App-Ideen", t.ideas]],
    },
  };

  async function renderStats(p) {
    const title = PROJECTS[p].name, C = STATS[p], c = PROJECTS[p].color;
    view().innerHTML = head(title) + loading();
    const s = await loadStats(p);
    if (!s) { view().innerHTML = head(title) + `<div class="note-box">${esc(statsError[p])}</div>`; return; }
    const r = s.retention || {}, data = (key) => s.daily.map((d) => d[key]);
    const variants = [["active", "Aktive Nutzer"], ["signups", "Neue Nutzer"], ...C.daily].filter(([k], i) => i < 2 || total(data(k)))
      .map(([key, label]) => ({ label, unit: label, agg: key === "active" ? "avg" : "sum", series: [{ label, color: c, data: data(key) }] }));
    const back = [["Am nächsten Tag", r.d1, r.d1_n], ["In der 2. Woche", r.d7, r.d7_n], ["Nach 30 Tagen", r.d30, r.d30_n]];

    view().innerHTML = head(title) + `
      <div class="controls">${rangeSeg("day")}</div>
      ${trendPanel({ id: "app-trend", title: "Pro Tag", days: s.daily.map((d) => d.day), variants })}
      <dl class="facts">${[["Nutzer gesamt", s.users_total], ["Aktiv heute", s.active_today], ["Aktiv in 7 Tagen", s.active_7], ["Aktiv in 30 Tagen", s.active_30]].map(([l, v]) => `<div><dt>${l}</dt><dd>${fmt(v)}</dd></div>`).join("")}</dl>
      <div class="charts">
        <section><div class="sec-head"><h2>Kommen neue Nutzer wieder?</h2></div>
          <div class="bars ${p}">${back.map(([l, v, n]) => `<span class="b-label">${l}</span><span class="b-track"><i style="width:${v || 0}%"></i></span><b>${pct(v)}</b><small>von ${fmt(n)}</small>`).join("")}</div></section>
        <section><div class="sec-head"><h2>Aktive Tage je Nutzer</h2></div>${barsPanel(s.active_days_30.map((d) => ({ label: /Tag/.test(d.bucket) ? d.bucket : `${d.bucket} Tage`, n: d.n })), p)}<p class="desc">In den letzten 30 Tagen</p></section>
        ${C.top(s).map(([t, l, unit]) => `<section><div class="sec-head"><h2>${t}</h2><span class="desc">nach ${unit}</span></div>${l.length ? `<ol class="top">${l.slice(0, 5).map((x) => `<li><span><b>${fmt(x.n)}</b><span class="top-text"><span>${esc(x.text)}</span><small>${esc(x.sub)}</small></span></span></li>`).join("")}</ol>` : `<p class="empty">Noch keine Daten.</p>`}</section>`).join("")}
      </div>
      <details class="fold" id="items"><summary>Welche ${p === "wort" ? "Wörter" : "Zitate"} kommen am besten an?</summary><div>${loading()}</div></details>
      <details class="fold"><summary>Alle Gesamtzahlen</summary><dl class="totals">${C.more(s, s.totals || {}).map(([l, v]) => `<div><dt>${l}</dt><dd>${fmt(v)}</dd></div>`).join("")}</dl></details>
      ${p === "wort" ? `<p class="foot">App-Starts werden erst seit Einrichtung des Dashboards genau gespeichert, ältere Tage sind eher zu niedrig.</p>` : ""}`;
    $("#items").ontoggle = async (e) => { // erst beim Aufklappen laden
      const box = e.target.querySelector("div");
      if (!e.target.open || box.dataset.done) return;
      box.dataset.done = "1";
      try {
        const [items, posts] = await Promise.all([rpc(p, "admin_item_stats"), loadSocial()]);
        const x = itemsSection(p, items, posts.filter((q) => q.app === p));
        box.innerHTML = x.html;
        x.draw();
      } catch (err) { box.innerHTML = `<p class="empty">${esc(err.message)}</p>`; }
    };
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
      return `<tr${any ? "" : ' class="soc-missing"'}><td>${d === today ? "Heute" : wdDay(d)}</td>${cells}</tr>`;
    }).join("");
    const dups = Object.entries(count).filter(([, n]) => n > 1).map(([k, n]) => { const [day, pl] = k.split("|"); return { day, pl, n }; })
      .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
    const summary = `${fmt(ok)} veröffentlicht · ${fmt(bad)} fehlgeschlagen · ${fmt(missingDays)} Tage ganz ohne Eintrag${dups.length ? ` · <b class="bad-text">${fmt(dups.length)}× mehrfach gepostet</b>` : ""} · seit ${shortDay(first)}`;
    return { summary, dups, html: `<div class="table-wrap"><table class="soc-table"><thead><tr><th>Tag</th>${platforms.map((pl) => `<th class="soc">${esc(PLATFORM_NAMES[pl] || pl)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>` };
  }

  // Beiträge einer App. @zdt.social (Zitat) hängt am Buffer-Konto von Wort des Tages und steht deshalb in dessen Datenbank.
  // Buffer legt neue Beiträge mit lauter Nullen an und misst erst später nach. Liegt die letzte Messung vor dem
  // Veröffentlichen, gibt es noch keine Zahlen – dann „–“ zeigen und den Beitrag aus Durchschnitten heraushalten.
  function markPending(r) {
    r.pending = !!(r.metrics_updated_at && r.sent_at && r.metrics_updated_at < r.sent_at && !Number(r.views));
    if (r.pending) ["views", "reach", "likes", "comments", "shares", "saves", "avg_watch_sec", "watch_time_min"].forEach((k) => { if (k in r) r[k] = null; });
  }
  const measured = (list) => list.filter((r) => r.views !== null && r.views !== undefined);
  const pendingHint = (list) => { const n = list.filter((r) => r.pending).length; return n ? `${fmt(n)} noch ohne Zahlen` : ""; };
  async function socialPosts(p, query) {
    const load = (from) => api(from, `social_metrics?${query}&app=eq.${p}`);
    const other = p === "zitat" && loggedIn("wort") ? load("wort").catch(() => []) : [];
    const [own, extra] = await Promise.all([load(p), other]);
    const ids = new Set(own.map((r) => r.post_id));
    const all = [...own, ...extra.filter((r) => !ids.has(r.post_id))];
    all.forEach(markPending);
    return all.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  }

  const RATE_MIN_VIEWS = 100; // darunter sagt eine Interaktionsrate nichts aus
  const viewsOf = (list) => total(list.map((r) => r.views));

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
        <p class="desc">Jedes ${noun} mit den Social-Media-Aufrufen seines Tages und wie oft es in der App favorisiert und ${p === "wort" ? "benutzt" : "angewendet"} wurde (ohne Bots). Beliebtheit 100 = überall vorne.
          <label class="small sort">Sortieren nach <select id="${id}-sort">${Object.entries(sorts).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label></p>
        <div id="${id}-body" style="max-height:520px;overflow:auto">${body("score")}</div>`;
    return { html, draw: () => { const s = $(`#${id}-sort`); if (s) s.onchange = () => { $(`#${id}-body`).innerHTML = body(s.value); }; } };
  }

  // ---------------------------------------------------------------- Social Media
  // #social-all               alle Plattformen          #social-all/tiktok            eine Plattform
  // #social-all/vergleich     A gegen B                 #social-all/tiktok/@konto     ein Kanal
  // #social-all/gepostet      Wochenplan
  const GROUP = { "tiktok-videos": "tiktok", "tiktok-animation": "tiktok", "youtube-videos": "youtube" };
  const groupOf = (r) => GROUP[r.platform] || r.platform;
  const ORDER = ["youtube", "tiktok", "instagram", "facebook", "threads", "x", "pinterest"];
  const APP_SHORT = { wort: "Wort", zitat: "Zitat" };
  const kanal = (r) => (r.channel_name || "").toLowerCase().replace(/^@/, "");
  // Einzelner Kanal: bei TikTok das Konto, bei YouTube der tägliche bzw. der Video-Kanal, sonst die App
  const channelOf = (r) => (groupOf(r) === "tiktok" ? `@${kanal(r) || "unbekannt"}`
    : r.platform === "youtube-videos" ? "Zitat, lange Videos" : r.platform === "youtube" ? `${APP_SHORT[r.app]}, täglich` : APP_SHORT[r.app]);

  const POST_COLS = "post_id,platform,channel_name,day,sent_at,link,text_snippet,views,reach,likes,comments,shares,saves,avg_watch_sec,metrics_updated_at,updated_at";
  const social = { posts: null, gains: [], view: 0, errors: {}, app: "alle", a: null, b: null, sort: "new", day: null, show: 10, allDays: false };

  async function loadSocial(force = false) {
    if (social.posts && !force) return social.posts;
    social.errors = {};
    const lists = await Promise.all(["wort", "zitat"].filter(loggedIn).map(async (p) => {
      try { return (await socialPosts(p, `select=${POST_COLS}&order=day.desc`)).map((r) => ({ ...r, app: p })); }
      catch (e) { social.errors[p] = e.message; return []; }
    }));
    // Echter Zuwachs je Tag, wird seit 2.1.2027 in der Datenbank mitgeschrieben (Trigger social_gains_track)
    social.gains = (await Promise.all(["wort", "zitat"].filter(loggedIn).map((p) => api(p, "social_gains?select=day,app,platform,channel_name,views&order=day&limit=5000")
      .then((l) => l.filter((r) => p === "wort" || r.app === "zitat")).catch(() => [])))).flat();
    social.posts = lists.flat();
    return social.posts;
  }

  const inDays = (list, n) => (n ? list.filter((r) => r.day > shiftIso(todayIso(), -n)) : list);
  const perPost = (l) => (measured(l).length ? viewsOf(l) / measured(l).length : null);
  const sumOf = (k) => (l) => total(l.map((r) => r[k]));
  const rateOf = (l) => (viewsOf(l) < RATE_MIN_VIEWS ? null : (100 * total(l.flatMap((r) => [r.likes, r.comments, r.shares, r.saves]))) / viewsOf(l));
  const whole = (v) => (v === null ? "–" : fmt(Math.round(v)));
  const dayRange = (from) => { const l = []; for (let d = from; d <= todayIso(); d = shiftIso(d, 1)) l.push(d); return l; };

  async function renderSocial(force = false) {
    const [, arg = "", ch = ""] = location.hash.slice(1).split("/").map(decodeURIComponent);
    const tab = arg === "vergleich" || arg === "gepostet" ? arg : "zahlen";
    const pl = tab === "zahlen" ? arg : "";
    const appSeg = `<div class="seg" role="group" aria-label="App">${[["alle", "Beide"], ["wort", "Wort"], ["zitat", "Zitat"]].map(([k, l]) => `<button type="button" data-app="${k}" aria-pressed="${social.app === k}">${l}</button>`).join("")}</div>`;
    const frame = (body) => `
      <div class="page-head"><h1>Social Media</h1><button class="icon-btn" id="soc-refresh" type="button" aria-label="Aktualisieren" title="Aktualisieren">↻</button></div>
      <nav class="tabline" aria-label="Ansicht">${[["zahlen", "#social-all", "Zahlen"], ["vergleich", "#social-all/vergleich", "Vergleich"], ["gepostet", "#social-all/gepostet", "Gepostet"]].map(([k, h, l]) => `<a href="${h}"${k === tab ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>${body}`;
    const wire = () => {
      $("#soc-refresh").onclick = () => renderSocial(true);
      view().querySelectorAll("[data-app]").forEach((b) => { b.onclick = () => { social.app = b.dataset.app; social.day = null; const y = scrollY; renderSocial().then(() => scrollTo(0, y)); }; });
    };
    destroyCharts();
    if (!social.posts || force) { view().innerHTML = frame(loading()); wire(); }
    const hash = location.hash;
    const everything = await loadSocial(force);
    if (location.hash !== hash) return; // inzwischen woanders hingeklickt
    destroyCharts();
    const all = everything.filter((r) => social.app === "alle" || r.app === social.app);
    // Der Abruf läuft mehrmals am Tag. Bleibt er aus, sehen die Zahlen sonst nur schlecht aus, statt zu fehlen.
    const stale = ["wort", "zitat"].filter((p) => social.app === "alle" || social.app === p).map((p) => {
      const last = everything.filter((r) => r.app === p).reduce((a, r) => (r.updated_at > a ? r.updated_at : a), "");
      return last && Date.now() - new Date(last) > 12 * 3600e3 ? `<div class="note-box warn-box"><b>${esc(PROJECTS[p].name)}: keine neuen Zahlen seit ${dateTime(last)}.</b> Der Abruf auf GitHub läuft nicht. Spätere Beiträge fehlen hier, die Summen sind zu niedrig.</div>` : "";
    });
    const errors = Object.entries(social.errors).map(([p, m]) => `<div class="note-box">${esc(PROJECTS[p].name)}: ${esc(m)}</div>`).concat(stale).join("");

    if (tab === "gepostet") {
      view().innerHTML = frame(`<div class="controls">${appSeg}</div>${errors}<div id="posted">${loading()}</div>`);
      wire();
      return drawPosted(all);
    }
    if (tab === "vergleich") {
      view().innerHTML = frame(`<div class="controls">${rangeSeg("long")}</div>${errors}<div id="duel"></div>${socialFoot}`);
      wire();
      drawDuel(inDays(everything, rangeState.long));
      return drawTrends();
    }

    // Zahlen: alle Plattformen, eine Plattform oder ein Kanal
    const groups = ORDER.concat([...new Set(all.map(groupOf))].filter((g) => !ORDER.includes(g))).filter((g) => all.some((r) => groupOf(r) === g));
    const mine = all.filter((r) => (!pl || groupOf(r) === pl) && (!ch || channelOf(r) === ch));
    const n = rangeState.long, posts = inDays(mine, n);
    const first = mine.reduce((a, r) => (r.day < a ? r.day : a), todayIso());
    const days = dayRange(n ? [first, shiftIso(todayIso(), 1 - n)].sort()[0] : first);
    const byDay = (list) => { const m = {}; list.forEach((r) => { m[r.day] = (m[r.day] || 0) + (Number(r.views) || 0); }); return days.map((d) => m[d] || 0); };
    const apps = ["wort", "zitat"].filter((p) => mine.some((r) => r.app === p));
    const series = apps.map((p) => ({ label: APP_SHORT[p], color: PROJECTS[p].color, data: byDay(mine.filter((r) => r.app === p)) }));
    const none = [{ label: "Aufrufe", color: cssVar("--soft") }];
    // Neue Aufrufe: egal wie alt der Beitrag ist. Nach Beitrag: alles, was die Beiträge eines Tages bis heute gesammelt haben.
    const gains = social.gains.filter((r) => (social.app === "alle" || r.app === social.app) && (!pl || groupOf(r) === pl) && (!ch || channelOf(r) === ch));
    const gStart = social.gains.reduce((a, r) => (r.day < a ? r.day : a), todayIso()), gDays = dayRange(gStart);
    const gSeries = apps.map((p) => ({ label: APP_SHORT[p], color: PROJECTS[p].color, data: gDays.map((d) => Math.max(0, viewsOf(gains.filter((r) => r.app === p && r.day === d)))) }));
    const views = [
      { label: "Nach Beitrag", unit: `Aufrufe für Beiträge ${n ? `der letzten ${n} Tage` : "insgesamt"}`, days, n: n || days.length, series: series.length ? series : none.map((x) => ({ ...x, data: days.map(() => 0) })),
        hint: "Jeder Balken zeigt, was die Beiträge von diesem Tag bis heute gesammelt haben.",
        onDay: (d) => { social.day = d; social.show = 10; drawPosts(posts, !!pl); if (d) $("#posts").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }); } },
      { label: "Neu pro Tag", unit: `neue Aufrufe ${gDays.length < (n || Infinity) ? `seit ${shortDay(gStart)}` : lastDays(n)}`, days: gDays, n: Math.min(n || gDays.length, gDays.length), series: gSeries.length ? gSeries : none.map((x) => ({ ...x, data: gDays.map(() => 0) })), onDay: null,
        hint: `Aufrufe, die an dem Tag wirklich dazugekommen sind, auch auf ältere Beiträge. Wird seit dem 2. Januar 2027 mitgeschrieben.${social.gains.length ? "" : " Die ersten Zahlen kommen mit dem nächsten Abruf."}` },
    ];
    const facts = [["Likes", sumOf("likes")], ["Kommentare", sumOf("comments")], ["Geteilt", sumOf("shares")], ["Aufrufe pro Beitrag", perPost]];
    const rows = pl
      ? [...new Set(mine.map(channelOf))].map((c) => ({ name: c, href: `#social-all/${pl}/${encodeURIComponent(c)}`, list: mine.filter((r) => channelOf(r) === c) }))
      : groups.map((g) => ({ name: PLATFORM_NAMES[g] || g, href: `#social-all/${g}`, list: mine.filter((r) => groupOf(r) === g) }));
    const board = rows.map((r) => ({ ...r, now: inDays(r.list, n) })).filter((r) => r.now.length).sort((a, b) => viewsOf(b.now) - viewsOf(a.now));

    view().innerHTML = frame(`
      ${pl ? `<div class="crumb"><a href="#social-all${ch ? `/${pl}` : ""}">‹ ${ch ? esc(PLATFORM_NAMES[pl] || pl) : "Alle Plattformen"}</a><h2>${esc(ch || PLATFORM_NAMES[pl] || pl)}</h2></div>` : ""}
      <div class="controls">${appSeg}${rangeSeg("long")}</div>${errors}
      ${mine.length ? trendPanel({ id: "soc-trend", title: "Aufrufe pro Tag", range: "long", stack: true, variants: views, variant: social.view, onVariant: (i) => { social.view = i; if (social.day) { social.day = null; drawPosts(posts, !!pl); } } }) : `<p class="empty">Hier gibt es noch keine Beiträge.</p>`}
      ${ch || board.length < (pl ? 2 : 1) ? "" : `<div class="sec-head"><h2>${pl ? "Kanäle" : "Plattformen"}</h2></div><div class="board">${board.map((r) => boardRow(r, days, n)).join("")}</div>`}
      <dl class="facts">${facts.map(([l, f]) => `<div><dt>${l}</dt><dd>${whole(f(posts))}</dd></div>`).join("")}</dl>
      <div id="posts"></div>${socialFoot}`);
    wire();
    social.day = null;
    social.show = 10;
    drawTrends();
    drawPosts(posts, !!pl);
  }

  const socialFoot = `<p class="foot">Die Zahlen kommen mehrmals am Tag aus Buffer und von YouTube und zählen zum Tag der Veröffentlichung. Neue Beiträge misst Buffer oft erst am nächsten Tag, so lange steht dort „–“. Bei X, Facebook und Pinterest zählen Impressionen.</p>`;

  // Zeile mit Mini-Verlauf, führt zur Einzelansicht
  function boardRow(r, days, n) {
    const shown = n ? days.slice(-n) : days, size = Math.ceil(shown.length / 30), m = {};
    r.now.forEach((x) => { m[x.day] = (m[x.day] || 0) + (Number(x.views) || 0); });
    const bars = [];
    for (let i = 0; i < shown.length; i += size) bars.push(total(shown.slice(i, i + size).map((d) => m[d])));
    const max = (outlierCap(bars) || 0) * 1.2 || Math.max(...bars, 1);
    const now = viewsOf(r.now), before = n && r.list.some((x) => x.day <= shiftIso(todayIso(), -2 * n)) ? viewsOf(inDays(r.list, 2 * n)) - now : null;
    const p = before ? Math.round((100 * (now - before)) / before) : null;
    return `<a class="b-row" href="${r.href}"><span class="b-name">${esc(r.name).replaceAll(".", ".<wbr>")}<small>${fmt(r.now.length)} ${r.now.length === 1 ? "Beitrag" : "Beiträge"}</small></span>
      <span class="b-bars" aria-hidden="true">${bars.map((v) => `<i style="height:${v ? Math.max(6, 100 * Math.min(1, v / max)).toFixed(0) : 0}%"></i>`).join("")}</span>
      <span class="b-num">${fmt(now)}<small>${p === null || before < 20 || Math.abs(p) > 999 ? (before === null ? "" : `davor ${fmt(before)}`) : `<span class="${p >= 0 ? "up" : "down"}">${p >= 0 ? "▲" : "▼"} ${fmt(Math.abs(p))} %</span>`}</small></span></a>`;
  }

  // Beiträge des Zeitraums oder des angetippten Tages
  function drawPosts(posts, onePlatform) {
    const root = $("#posts");
    if (!root) return;
    const list = posts.filter((r) => !social.day || r.day === social.day)
      .sort((a, b) => (social.sort === "top" ? (Number(b.views) || -1) - (Number(a.views) || -1) : 0) || ((a.sent_at || a.day) < (b.sent_at || b.day) ? 1 : -1));
    const where = (r) => `${onePlatform ? "" : `${PLATFORM_NAMES[groupOf(r)] || r.platform} `}${channelOf(r)}`;
    root.innerHTML = `<div class="sec-head"><h2>${social.day ? `Beiträge am ${wdDay(social.day)}` : "Beiträge"}</h2>
      <div class="seg" role="group" aria-label="Sortierung">${[["new", "Neueste"], ["top", "Beste"]].map(([k, l]) => `<button type="button" data-sort="${k}" aria-pressed="${social.sort === k}">${l}</button>`).join("")}</div></div>
      ${list.length ? `<ol class="top">${list.slice(0, social.show).map((r) => `<li>${r.link ? `<a href="${esc(r.link)}" target="_blank" rel="noopener">` : "<span>"}<b>${r.pending || r.views === null ? "–" : fmt(Math.round(Number(r.views)))}</b><span class="top-text"><span>${esc(r.text_snippet || "Ohne Text")}</span><small>${esc(where(r))}, ${r.day === todayIso() ? "heute" : wdDay(r.day)}${Number(r.likes) ? `, ${fmt(r.likes)} Likes` : ""}${Number(r.comments) ? `, ${fmt(r.comments)} Komm.` : ""}</small></span>${r.link ? "</a>" : "</span>"}</li>`).join("")}</ol>` : `<p class="empty">Keine Beiträge ${social.day ? "an diesem Tag" : "in diesem Zeitraum"}.</p>`}
      ${list.length > social.show ? `<button type="button" class="btn wide-btn" data-more>${fmt(Math.min(20, list.length - social.show))} weitere zeigen</button>` : ""}`;
    root.querySelectorAll("[data-sort]").forEach((b) => { b.onclick = () => { social.sort = b.dataset.sort; drawPosts(posts, onePlatform); root.querySelector('[data-sort][aria-pressed="true"]').focus({ preventScroll: true }); }; });
    const more = root.querySelector("[data-more]");
    if (more) more.onclick = () => { social.show += 20; drawPosts(posts, onePlatform); };
  }

  // ---------- Vergleich: A gegen B, jede Kennzahl und jeder Tag nebeneinander
  const DUEL = [
    { label: "Aufrufe", of: (l) => viewsOf(l), show: whole },
    { label: "Aufrufe pro Beitrag", of: perPost, show: whole },
    { label: "Likes", of: sumOf("likes"), show: whole },
    { label: "Kommentare", of: sumOf("comments"), show: whole },
    { label: "Reaktionen je 100 Aufrufe", of: rateOf, show: (v) => (v === null ? "–" : oneDigit(v)) },
    { label: "Beiträge", of: (l) => l.length, show: whole, neutral: true },
  ];

  // Alles, was man gegeneinander stellen kann, größte Reichweite zuerst
  function contenders(posts) {
    const pick = (key, label, test) => ({ key, label, list: posts.filter(test) });
    const uniq = (f) => [...new Set(posts.map(f))];
    const bySize = (a, b) => viewsOf(b.list) - viewsOf(a.list);
    const apps = uniq((r) => r.app).map((a) => pick(`app:${a}`, PROJECTS[a].name, (r) => r.app === a));
    const platforms = uniq(groupOf).map((g) => pick(`pl:${g}`, PLATFORM_NAMES[g] || g, (r) => groupOf(r) === g)).sort(bySize);
    const chan = (r) => `${groupOf(r)}|${channelOf(r)}`;
    const channels = uniq(chan).map((c) => { const [g, name] = c.split("|"); return pick(`ch:${c}`, `${PLATFORM_NAMES[g] || g} ${name}`, (r) => chan(r) === c); }).sort(bySize);
    return [["Plattformen", platforms], ["Apps", apps.length > 1 ? apps : []], ["Einzelne Kanäle", channels]].filter(([, l]) => l.length);
  }

  function drawDuel(posts) {
    const root = $("#duel");
    if (!root) return;
    trends.filter((t) => t.chart).forEach((t) => { t.chart.destroy(); charts = charts.filter((c) => c !== t.chart); });
    trends = [];
    const groups = contenders(posts), flat = groups.flatMap(([, l]) => l), find = (k) => flat.find((x) => x.key === k);
    if (flat.length < 2) { root.innerHTML = `<p class="empty">In diesem Zeitraum gibt es noch nichts zu vergleichen.</p>`; return; }
    if (!find(social.a)) social.a = flat.find((x) => x.key !== social.b).key;
    if (!find(social.b) || social.a === social.b) social.b = flat.find((x) => x.key !== social.a).key;
    const A = find(social.a), B = find(social.b);
    const select = (side, cur, other) => `<select data-side="${side}" aria-label="${side === "a" ? "Links" : "Rechts"}">${groups.map(([g, l]) => `<optgroup label="${g}">${l.map((x) =>
      `<option value="${esc(x.key)}"${x.key === cur ? " selected" : ""}${x.key === other ? " disabled" : ""}>${esc(x.label)}</option>`).join("")}</optgroup>`).join("")}</select>`;
    const line = (label, a, b, show, max, neutral) => {
      const win = neutral || a === null || b === null || show(a) === show(b) ? "" : a > b ? "a" : "b";
      const w = (v) => `${Math.min(100, (100 * (v || 0)) / (max || 1)).toFixed(1)}%`;
      return `<div class="duel-row"><b class="${win === "b" ? "less" : ""}">${show(a)}</b><span>${label}</span><b class="${win === "a" ? "less" : ""}">${show(b)}</b>
        <div class="duel-bars" aria-hidden="true"><i class="left"><i style="width:${w(a)}"></i></i><i class="right"><i style="width:${w(b)}"></i></i></div></div>`;
    };
    const n = rangeState.long, today = todayIso();
    const views = (list, d) => viewsOf(list.filter((r) => r.day === d));
    const week = dayRange(shiftIso(today, -6)).reverse(), dayMax = Math.max(...week.flatMap((d) => [views(A.list, d), views(B.list, d)]));

    root.innerHTML = `
      <div class="duel-head"><div class="side-a">${select("a", social.a, social.b)}</div><span>gegen</span><div class="side-b">${select("b", social.b, social.a)}</div></div>
      <div class="duel">${DUEL.map((m) => { const a = m.of(A.list), b = m.of(B.list); return line(m.label, a, b, m.show, Math.max(a || 0, b || 0), m.neutral); }).join("")}</div>
      <div class="sec-head"><h2>${n === 7 ? "Aufrufe Tag für Tag" : `Aufrufe pro ${!n || n >= 90 ? "Woche" : "Tag"}`}</h2></div>
      <p class="desc duel-note">${!n || n >= 90 ? "Jeder Punkt ist eine ganze Woche, kein einzelner Tag. " : ""}Gezählt werden alle bisherigen Aufrufe der Beiträge, die ${!n || n >= 90 ? "in der Woche" : "an dem Tag"} veröffentlicht wurden.</p>
      ${n === 7 ? `<div class="duel days">${week.map((d) => line(d === today ? "Heute" : wdDay(d), views(A.list, d), views(B.list, d), whole, dayMax)).join("")}</div>` : `<div id="duel-trend"></div>`}`;

    if (n !== 7) { // ab 90 Tagen pro Woche, sonst wird es unruhig
      const weekly = !n || n >= 90, monday = (iso) => shiftIso(iso, -((parse(iso).getUTCDay() + 6) % 7));
      const first = n ? shiftIso(today, 1 - n) : posts.reduce((m, r) => (r.day < m ? r.day : m), today);
      const days = [];
      for (let d = weekly ? monday(first) : first; d <= today; d = shiftIso(d, weekly ? 7 : 1)) days.push(d);
      const data = (list) => { const m = {}; list.forEach((r) => { const k = weekly ? monday(r.day) : r.day; m[k] = (m[k] || 0) + (Number(r.views) || 0); }); return days.map((d) => m[d] || 0); };
      $("#duel-trend").innerHTML = trendPanel({ id: "duel-chart", title: "Aufrufe im Vergleich", range: "duel", week: weekly, days, n: days.length, unit: "Aufrufe",
        series: [{ label: A.label, color: cssVar("--duel-a"), data: data(A.list) }, { label: B.label, color: cssVar("--duel-b"), data: data(B.list) }] });
      chartTheme();
      drawTrend(trends[0]);
    }
    root.querySelectorAll("[data-side]").forEach((s) => { s.onchange = () => { social[s.dataset.side] = s.value; drawDuel(posts); root.querySelector(`[data-side="${s.dataset.side}"]`).focus({ preventScroll: true }); }; });
  }

  // ---------- Gepostet: Plattformen als Zeilen, die letzten 7 Tage als Spalten
  function postedWeek(p, rows, posts) {
    const days = dayRange(shiftIso(todayIso(), -6)), today = todayIso();
    const platforms = [...new Set([...PLATFORMS[p], ...rows.map((r) => r.platform)])].filter((pl) => !NOT_DAILY.has(pl));
    const cell = (pl, d) => {
      const found = posts.filter((r) => r.platform === pl && r.day === d), entry = rows.find((r) => r.platform === pl && r.day === d);
      const st = found.length > 1 ? { icon: `${found.length}×`, label: `${found.length} Mal gepostet`, cls: "dup" } : found.length ? SOCIAL_STATE.sent
        : entry ? SOCIAL_STATE[entry.status] || { icon: "?", label: entry.status, cls: "wait" } : { icon: d === today ? "·" : "–", label: d === today ? "Heute noch nichts" : "Nichts gepostet", cls: "none" };
      const link = found.find((r) => r.link)?.link, title = `${PLATFORM_NAMES[pl] || pl}, ${wdDay(d)}: ${st.label}${!found.length && entry?.message ? ` (${entry.message})` : ""}`;
      return `<td class="soc ${st.cls}" title="${esc(title)}">${link ? `<a href="${esc(link)}" target="_blank" rel="noopener" aria-label="${esc(title)}">${st.icon}</a>` : `<span aria-label="${esc(title)}">${st.icon}</span>`}</td>`;
    };
    return `<table class="posted"><thead><tr><th>Plattform</th>${days.map((d) => `<th class="soc">${d === today ? "<b>Heute</b>" : WD[parse(d).getUTCDay()]}<small>${parse(d).getUTCDate()}.</small></th>`).join("")}</tr></thead>
      <tbody>${platforms.map((pl) => `<tr><th scope="row">${esc(PLATFORM_NAMES[pl] || pl)}</th>${days.map((d) => cell(pl, d)).join("")}</tr>`).join("")}</tbody></table>`;
  }

  async function drawPosted(all) {
    const apps = (social.app === "alle" ? ["wort", "zitat"] : [social.app]).filter(loggedIn);
    const parts = await Promise.all(apps.map(async (p) => {
      try {
        const rows = await api(p, "social_posts?select=day,platform,status,link,message,updated_at&order=day.desc"), posts = all.filter((r) => r.app === p);
        const old = social.allDays ? socialGrid(p, rows, posts) : null;
        return `<section><div class="sec-head"><h2 class="mark ${p}">${esc(PROJECTS[p].name)}</h2></div>${old ? `<p class="desc">${old.summary}</p>${old.html}` : postedWeek(p, rows, posts)}</section>`;
      } catch (e) { return `<div class="note-box">${esc(PROJECTS[p].name)}: ${esc(e.message)}</div>`; }
    }));
    const root = $("#posted");
    if (!root) return;
    root.innerHTML = `<div class="charts">${parts.join("")}</div>
      <p class="foot posted-key"><span><b class="ok">✓</b> gepostet</span><span><b class="bad-text">2×</b> mehrfach</span><span><b class="bad-text">✗</b> fehlgeschlagen</span><span>– nichts</span><button type="button" class="linkish">${social.allDays ? "Nur 7 Tage zeigen" : "Alle Tage zeigen"}</button></p>
      <p class="foot">Ein Haken öffnet den Beitrag. Gezählt werden nur die täglichen Kanäle, nicht die Animationen und langen Videos.</p>`;
    root.querySelector(".linkish").onclick = () => { social.allDays = !social.allDays; drawPosted(all); };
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
    const title = `${PROJECTS[p].name} · Nutzer`;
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
    const today = days.length ? Number(days[days.length - 1].views || 0) : 0;
    const c = PROJECTS.zitat.color;
    view().innerHTML = head("Webseite", "Aufrufe von wortdestages.eu, anonym gezählt") + `
      <div class="controls">${rangeSeg("day")}</div>
      ${trendPanel({ id: "web-days", title: "Seitenaufrufe pro Tag", days: days.map((d) => d.day), unit: "Seitenaufrufe", series: [{ label: "Aufrufe", color: c, data: days.map((d) => Number(d.views || 0)) }] })}
      <dl class="facts"><div><dt>Heute</dt><dd>${fmt(today)}</dd></div><div><dt>Seit Beginn der Zählung</dt><dd>${fmt(s.total)}</dd></div></dl>
      <div class="charts">
        ${[["Meistbesuchte Seiten", "letzte 60 Tage", (s.pages || []).map((x) => [x.page, x.views])], ["Videos auf der Webseite", "gesamt", (s.videos || []).map((x) => [x.video.replace(/\.[^.]+$/, ""), x.views])]]
          .map(([t, d, l]) => `<section><div class="sec-head"><h2>${t}</h2><span class="desc">${d}</span></div>${l.length ? `<ol class="top">${l.slice(0, 10).map(([x, v]) => `<li><span><b>${fmt(v)}</b><span class="top-text"><span>${esc(x)}</span></span></span></li>`).join("")}</ol>` : `<p class="empty">Noch keine Daten.</p>`}</section>`).join("")}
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
    "social-all": [null, () => renderSocial()],
    website: ["zitat", renderWebsite],
    "zitat-stats": ["zitat", () => renderStats("zitat")],
    "zitat-plan": ["zitat", renderZitatPlan],
    "zitat-suggestions": ["zitat", renderZitatSuggestions],
    "zitat-reports": ["zitat", renderZitatReports],
    "zitat-ideas": ["zitat", renderZitatIdeas],
    "wort-stats": ["wort", () => renderStats("wort")],
    "wort-plan": ["wort", renderWortPlan],
    "wort-suggestions": ["wort", renderWortSuggestions],
    "wort-ideas": ["wort", renderWortIdeas],
    "zitat-allusers": ["zitat", () => renderAllUsers("zitat")],
    "wort-allusers": ["wort", () => renderAllUsers("wort")],
  };

  async function route() {
    const old = location.hash.match(/^#(wort|zitat)-social$/); // alte Lesezeichen
    if (old) { social.app = old[1]; location.replace("#social-all"); return; }
    const want = location.hash.slice(1).split("/")[0], key = ROUTES[want] ? want : "overview";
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
    stats.zitat = stats.wort = social.posts = null;
    location.hash = "";
    showLogin();
  });

  $("#refresh").addEventListener("click", async () => {
    stats.zitat = stats.wort = social.posts = null;
    await route();
    loadCommentBadge().catch(() => {});
    toast("Aktualisiert");
  });

  window.addEventListener("hashchange", () => { if (!$("#app").hidden) route(); });

  if (loggedIn("zitat") || loggedIn("wort")) showApp();
  else showLogin();
})();
