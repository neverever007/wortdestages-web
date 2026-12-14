// Lädt Wort und Zitat des Tages direkt aus den Datenbanken der beiden Apps.
(() => {
  const CFG = window.WDT_CONFIG;
  const DAYS = 30;
  const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

  // Heute in Berlin, unabhängig von der Zeitzone des Besuchers
  const todayIso = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());

  const parse = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const shiftIso = (iso, days) => { const t = parse(iso); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10); };
  const longDate = (iso) => { const t = parse(iso); return `${WEEKDAYS[t.getUTCDay()]}, ${t.getUTCDate()}. ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
  const shortDate = (iso) => { const t = parse(iso); return `${t.getUTCDate()}. ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
  // Adresse der Einzelseite (gleiche Regel wie tools/build_share.py)
  const slug = (s) => String(s).toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "wort";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  async function sb({ url, key }, path, body) {
    const headers = { apikey: key, "Content-Type": "application/json" };
    if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
    const res = await fetch(`${url}/rest/v1/${path}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.json();
  }

  const loadWords = () => sb(CFG.wort,
    `words?select=wort,lautschrift,wortart,definition,beispielsatz,synonyme,datum` +
    `&and=(datum.lte.${todayIso},datum.gt.${shiftIso(todayIso, -DAYS)})&order=datum.desc`);
  const loadQuotes = () => sb(CFG.zitat, "rpc/web_quotes", { p_days: DAYS });

  // ---------- Bausteine

  function wordBody(w, compact) {
    const meta = [w.lautschrift && esc(w.lautschrift), w.wortart && `<i>${esc(w.wortart)}</i>`].filter(Boolean).join(" · ");
    const syn = (w.synonyme || []).filter(Boolean);
    return `
      <h3 class="word"><a class="word-link" href="wort/${slug(w.wort)}/">${esc(w.wort)}</a></h3>
      ${meta ? `<div class="word-meta">${meta}</div>` : ""}
      <p class="definition">${esc(w.definition)}</p>
      ${w.beispielsatz && !compact ? `<p class="example">„${esc(w.beispielsatz)}“</p>` : ""}
      ${syn.length && !compact ? `<div class="chips">${syn.map((s) => `<span class="chip">${esc(s)}</span>`).join("")}</div>` : ""}`;
  }

  function quoteBody(q, compact) {
    const src = [q.source, q.year].filter(Boolean).map(esc).join(" · ");
    return `
      ${compact ? "" : `<div class="qmark" aria-hidden="true">”</div>`}
      <blockquote class="quote"><a class="quote-link" href="zitat/${q.day}/">${esc(q.text)}</a></blockquote>
      <div class="author">— ${esc(q.author)}</div>
      ${src ? `<div class="source">${src}</div>` : ""}
      ${q.explanation && !compact ? `<div class="explain"><span class="kicker">Zum Zitat</span>${esc(q.explanation)}</div>` : ""}`;
  }

  const failed = (what) => `<p class="skeleton">${what} konnte gerade nicht geladen werden. Bitte später erneut versuchen.</p>`;

  // ---------- Startseite

  async function home() {
    document.getElementById("today-date").textContent = longDate(todayIso);
    const wEl = document.getElementById("wort-body");
    const qEl = document.getElementById("zitat-body");
    const [words, quotes] = await Promise.allSettled([loadWords(), loadQuotes()]);

    if (words.status === "fulfilled" && words.value.length) {
      const w = words.value[0];
      document.getElementById("wort-date").textContent = shortDate(w.datum);
      wEl.innerHTML = wordBody(w);
    } else wEl.innerHTML = failed("Das Wort des Tages");

    if (quotes.status === "fulfilled" && quotes.value.length) {
      const q = quotes.value[0];
      document.getElementById("zitat-date").textContent = shortDate(q.day);
      qEl.innerHTML = quoteBody(q);
    } else qEl.innerHTML = failed("Das Zitat des Tages");
  }

  // ---------- Archiv

  async function archive() {
    const listEl = document.getElementById("list");
    const tabs = document.querySelectorAll(".tabs a");
    const show = async (kind) => {
      tabs.forEach((t) => t.toggleAttribute("aria-current", t.dataset.kind === kind));
      listEl.innerHTML = `<p class="skeleton">Wird geladen …</p>`;
      try {
        if (kind === "woerter") {
          const words = await loadWords();
          listEl.innerHTML = words.map((w) => `
            <article class="card wort-card entry"><time datetime="${w.datum}">${shortDate(w.datum)}</time><div>${wordBody(w, true)}</div></article>`).join("")
            || `<p class="skeleton">Noch keine Wörter.</p>`;
        } else {
          const quotes = await loadQuotes();
          listEl.innerHTML = quotes.map((q) => `
            <article class="card zitat-card entry"><time datetime="${q.day}">${shortDate(q.day)}</time><div>${quoteBody(q, true)}</div></article>`).join("")
            || `<p class="skeleton">Noch keine Zitate.</p>`;
        }
      } catch {
        listEl.innerHTML = failed("Das Archiv");
      }
    };
    tabs.forEach((t) => t.addEventListener("click", (e) => {
      e.preventDefault();
      history.replaceState(null, "", `#${t.dataset.kind}`);
      show(t.dataset.kind);
    }));
    show(location.hash === "#zitate" ? "zitate" : "woerter");
  }

  // ---------- Meilensteine (geplante Einträge bleiben bis zu ihrem Datum unsichtbar)

  const MILESTONE_APPS = {
    beide: { label: "Beide Apps", icons: ["img/wort-icon.webp", "img/zitat-icon.png"] },
    wort: { label: "Wort des Tages", icons: ["img/wort-icon.webp"] },
    zitat: { label: "Zitat des Tages", icons: ["img/zitat-icon.png"] },
  };

  async function milestones() {
    const el = document.getElementById("milestones");
    try {
      const rows = await sb(CFG.zitat, `milestones?select=day,title,note,app&day=lte.${todayIso}&order=day.desc,id.desc`);
      const years = [...new Set(rows.map((r) => r.day.slice(0, 4)))];
      el.innerHTML = years.map((y) => `
        <h2 class="ms-year">${y}</h2>
        <ol class="ms-list">${rows.filter((r) => r.day.startsWith(y)).map((r) => {
          const app = MILESTONE_APPS[r.app] || MILESTONE_APPS.beide;
          return `
          <li class="ms ms-${MILESTONE_APPS[r.app] ? r.app : "beide"}">
            <time datetime="${r.day}">${shortDate(r.day)}</time>
            <h3>${esc(r.title)}</h3>
            <div class="ms-app"><span class="icons">${app.icons.map((i) => `<img src="${i}" alt="">`).join("")}</span>${app.label}</div>
            ${r.note ? `<p>${esc(r.note)}</p>` : ""}
          </li>`;
        }).join("")}</ol>`).join("") || `<p class="skeleton">Die ersten Meilensteine folgen bald.</p>`;
    } catch {
      el.innerHTML = failed("Die Meilensteine");
    }
  }

  // Update-Informationen: updates.json im Repo, neueste Version oben.
  // "datum" ist ein Tag (JJJJ-MM-TT) oder nur ein Monat (JJJJ-MM), wenn der genaue Tag nicht bekannt ist.
  const updDate = (d) => {
    const [y, m, day] = d.split("-").map(Number);
    return day ? `${day}. ${MONTHS[m - 1]} ${y}` : `${MONTHS[m - 1]} ${y}`;
  };

  async function updates() {
    const el = document.getElementById("updates");
    let rows;
    try {
      const res = await fetch("updates.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`${res.status}`);
      rows = await res.json();
    } catch {
      el.innerHTML = failed("Die Update-Informationen");
      return;
    }
    const render = (app) => {
      const list = rows.filter((r) => !app || r.app === app);
      const years = [...new Set(list.map((r) => r.datum.slice(0, 4)))];
      el.innerHTML = years.map((y) => `
        <h2 class="ms-year">${y}</h2>
        <ol class="ms-list">${list.filter((r) => r.datum.startsWith(y)).map((r) => {
          const a = MILESTONE_APPS[r.app] || MILESTONE_APPS.beide;
          return `
          <li class="ms ms-${MILESTONE_APPS[r.app] ? r.app : "beide"} upd">
            <time datetime="${esc(r.datum)}">${updDate(r.datum)}</time>
            <h3>${esc(r.titel)}</h3>
            <div class="ms-app"><span class="icons">${a.icons.map((i) => `<img src="${i}" alt="">`).join("")}</span>${a.label} · Version ${esc(r.version)}</div>
            ${r.text ? `<p>${esc(r.text)}</p>` : ""}
            ${r.punkte?.length ? `<ul class="upd-list">${r.punkte.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
          </li>`;
        }).join("")}</ol>`).join("") || `<p class="skeleton">Noch keine Update-Informationen.</p>`;
    };
    const buttons = document.querySelectorAll(".upd-filter button");
    buttons.forEach((b) => b.addEventListener("click", () => {
      buttons.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      render(b.dataset.app);
    }));
    render("");
  }

  const page = document.body.dataset.page;
  if (page === "updates") updates();
  else if (page === "meilensteine") milestones();
  else if (page === "archiv") archive();
  else if (page === "home") home();
})();
