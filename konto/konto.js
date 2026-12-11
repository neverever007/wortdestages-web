// Konto-Bereich auf wortdestages.eu/konto – Anmelden, Registrieren und das eigene Konto
// für beide Apps (Wort des Tages und Zitat des Tages haben getrennte Konten).
// Spricht direkt mit Supabase (Auth + REST); die Datenbank-Regeln erlauben nur Zugriff aufs eigene Konto.
// Die Anmeldung wird pro App in localStorage gehalten, bis man sich abmeldet.
(function () {
  if (window.KONTO_LINK) return; // Link aus einer Konto-Mail: das erledigt das Skript in index.html

  var CFG = window.WDT_CONFIG || {};
  var APPS = {
    wort: {
      key: "wort", name: "Wort des Tages", cfg: CFG.wort, logo: "/img/wort-icon-mail.png",
      nameCol: "name", favId: "word_id", item: "Wort", items: "Wörter",
      legal: "https://neverever007.github.io/wort-des-tages-website/",
      favSelect: "day,note,position,folder_id,created_at,w:words(id,wort,lautschrift,wortart,definition,beispielsatz,synonyme,datum)"
    },
    zitat: {
      key: "zitat", name: "Zitat des Tages", cfg: CFG.zitat, logo: "/img/zitat-icon-mail.png",
      nameCol: "username", favId: "quote_id", item: "Zitat", items: "Zitate",
      legal: "https://neverever007.github.io/zitat-des-tages/",
      favSelect: "day,note,position,folder_id,created_at,q:quotes(id,text,author,source,year,explanation)"
    }
  };

  var $ = function (id) { return document.getElementById(id); };
  var root = $("dash");
  $("box").hidden = true;
  root.hidden = false;

  var params = new URLSearchParams(location.search);
  var appKey = APPS[params.get("app")] ? params.get("app") : (localStorage.getItem("konto-app") || "wort");
  if (!APPS[appKey]) appKey = "wort";
  var view = "login";       // login | register | forgot
  var tab = "favoriten";    // favoriten | konto
  var data = null;          // geladene Kontodaten der aktuellen App
  var filter = { q: "", folder: "all" };

  // ---------- Hilfen

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function slug(s) {
    s = String(s || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
    return s.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "wort";
  }
  function dateDe(iso) {
    if (!iso) return "";
    var d = new Date(String(iso).length <= 10 ? iso + "T12:00:00" : iso);
    return isNaN(d) ? "" : d.toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
  }
  function validMail(m) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m); }

  function friendly(e) {
    var m = String(e && e.message || e || "");
    if (/invalid login|invalid_credentials|invalid grant/i.test(m)) return "E-Mail-Adresse oder Passwort stimmen nicht.";
    if (/email not confirmed/i.test(m)) return "Bitte bestätige zuerst deine E-Mail-Adresse – den Link haben wir dir per Mail geschickt.";
    if (/already registered|already been registered|user_already_exists|email_exists/i.test(m)) return "Mit dieser E-Mail-Adresse gibt es schon ein Konto. Melde dich an oder setze dein Passwort zurück.";
    if (/rate limit|too many|over_email_send_rate/i.test(m)) return "Gerade wurden zu viele E-Mails verschickt. Bitte versuche es in ein paar Minuten noch einmal.";
    if (/weak|short|at least|characters/i.test(m)) return "Das Passwort ist zu kurz oder zu einfach. Bitte wähle ein längeres.";
    if (/same.*password|different from the old/i.test(m)) return "Das neue Passwort muss sich vom alten unterscheiden.";
    if (/invalid.*email|email.*invalid|validation_failed/i.test(m)) return "Bitte gib eine gültige E-Mail-Adresse ein.";
    if (/failed to fetch|network|load failed/i.test(m)) return "Keine Verbindung. Prüfe dein Internet und versuche es noch einmal.";
    if (/jwt|session|refresh token|not authenticated/i.test(m)) return "Deine Anmeldung ist abgelaufen. Bitte melde dich neu an.";
    return m || "Das hat leider nicht geklappt. Bitte versuche es noch einmal.";
  }

  // ---------- Anmeldung (pro App gespeichert)

  function app() { return APPS[appKey]; }
  function storeKey() { return "konto-session-" + appKey; }
  function session() { try { return JSON.parse(localStorage.getItem(storeKey()) || "null"); } catch (e) { return null; } }
  function saveSession(s) {
    if (!s || !s.access_token) { localStorage.removeItem(storeKey()); return; }
    localStorage.setItem(storeKey(), JSON.stringify({
      access_token: s.access_token, refresh_token: s.refresh_token,
      expires_at: s.expires_at || (Math.floor(Date.now() / 1000) + (s.expires_in || 3600)),
      user: s.user ? { id: s.user.id, email: s.user.email, new_email: s.user.new_email || null } : null
    }));
  }

  function request(url, opts, token) {
    opts = opts || {};
    var headers = { "apikey": app().cfg.key, "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    for (var k in (opts.headers || {})) headers[k] = opts.headers[k];
    opts.headers = headers;
    return fetch(url, opts).then(function (r) {
      return r.text().then(function (t) {
        var j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { j = t; }
        if (!r.ok) {
          var err = new Error((j && (j.msg || j.message || j.error_description || j.error)) || ("Fehler " + r.status));
          err.code = (j && j.error_code) || r.status; err.status = r.status;
          throw err;
        }
        return j;
      });
    });
  }
  function auth(path, opts, token) { return request(app().cfg.url + "/auth/v1/" + path, opts, token); }

  // Gültigen Zugangsschlüssel liefern, notfalls mit dem Refresh-Token erneuern.
  function token() {
    var s = session();
    if (!s) return Promise.reject(new Error("not authenticated"));
    if (s.expires_at - 60 > Date.now() / 1000) return Promise.resolve(s.access_token);
    return auth("token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: s.refresh_token }) })
      .then(function (n) { saveSession(n); return n.access_token; })
      .catch(function (e) { if (e.status === 400 || e.status === 401) { saveSession(null); } throw e; });
  }
  function rest(path, opts) {
    return token().then(function (t) { return request(app().cfg.url + "/rest/v1/" + path, opts, t); });
  }
  function rpc(fn, args) { return rest("rpc/" + fn, { method: "POST", body: JSON.stringify(args || {}) }); }
  function anonRpc(fn, args) {
    return request(app().cfg.url + "/rest/v1/rpc/" + fn, { method: "POST", body: JSON.stringify(args || {}) });
  }

  // ---------- Grundgerüst

  function shell(inner) {
    var a = app();
    var other = appKey === "wort" ? "zitat" : "wort";
    var otherIn = !!(function () { try { return JSON.parse(localStorage.getItem("konto-session-" + other)); } catch (e) { return null; } })();
    root.innerHTML =
      '<div class="k-switch" role="tablist" aria-label="App wählen">' +
      ["wort", "zitat"].map(function (k) {
        return '<button type="button" role="tab" data-app="' + k + '" aria-selected="' + (k === appKey) + '">' +
          '<img src="' + APPS[k].logo + '" alt="">' + APPS[k].name + "</button>";
      }).join("") + "</div>" +
      '<p class="k-sub">' + (otherIn ? "Du bist auch bei " + APPS[other].name + " angemeldet." :
        "Wort des Tages und Zitat des Tages haben getrennte Konten.") + "</p>" +
      '<div class="k-main k-' + a.key + '">' + inner + "</div>";
    Array.prototype.forEach.call(root.querySelectorAll("[data-app]"), function (b) {
      b.addEventListener("click", function () { switchApp(b.getAttribute("data-app")); });
    });
  }
  function switchApp(k) {
    if (k === appKey) return;
    appKey = k; data = null; filter = { q: "", folder: "all" }; view = "login";
    localStorage.setItem("konto-app", k);
    history.replaceState(null, "", location.pathname + "?app=" + k);
    render();
  }
  function msg(id, text, isErr) {
    var m = $(id); if (!m) return;
    m.textContent = text || ""; m.className = "msg" + (isErr ? " err" : " ok"); m.hidden = !text;
  }
  function busy(btn, on) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = "Einen Moment …"; }
    else if (btn.dataset.label) btn.textContent = btn.dataset.label;
    btn.disabled = on;
  }
  function onSubmit(id, fn) {
    var f = $(id); if (!f) return;
    f.addEventListener("submit", function (ev) { ev.preventDefault(); fn(f.querySelector("button[type=submit]")); });
  }

  function render() {
    document.title = "Dein Konto – " + app().name;
    if (!app().cfg) { shell('<p class="msg err">Konfiguration fehlt.</p>'); return; }
    if (session()) renderAccount(); else renderAuth();
  }

  // ---------- Abgemeldet: Anmelden, Registrieren, Passwort vergessen

  function renderAuth() {
    var a = app();
    var head = '<div class="k-head"><img class="k-logo" src="' + a.logo + '" alt=""><div>' +
      '<div class="kicker">' + a.name + "</div><h1>" +
      (view === "register" ? "Konto erstellen" : view === "forgot" ? "Passwort vergessen" : "Anmelden") + "</h1></div></div>";
    var body;
    if (view === "register") {
      body =
        '<form id="f" class="k-form" novalidate>' +
        '<label>Benutzername<input id="u" autocomplete="username" maxlength="24" required></label>' +
        '<label>E-Mail-Adresse<input id="e" type="email" autocomplete="email" required></label>' +
        '<label>Passwort<input id="p" type="password" autocomplete="new-password" minlength="6" required></label>' +
        '<label>Passwort wiederholen<input id="p2" type="password" autocomplete="new-password" minlength="6" required></label>' +
        '<label class="k-check"><input id="terms" type="checkbox" required><span>Ich akzeptiere die <a href="' + a.legal + '" target="_blank" rel="noopener">Nutzungsbedingungen</a> ' +
        'und habe die <a href="' + a.legal + '" target="_blank" rel="noopener">Datenschutzerklärung</a> der App gelesen. (Pflicht)</span></label>' +
        '<label class="k-check"><input id="mails" type="checkbox"><span>Ihr dürft mir E-Mails über Neuigkeiten und neue Funktionen von ' + a.name + ' schicken. (Freiwillig, jederzeit widerrufbar)</span></label>' +
        '<button class="btn" type="submit">Konto erstellen</button>' +
        '<p class="msg" id="m" hidden></p>' +
        '<p class="note">Dein Konto gilt danach auch in der App ' + a.name + ".</p>" +
        "</form>" +
        '<p class="k-alt">Schon ein Konto? <a href="#" data-view="login">Anmelden</a></p>';
    } else if (view === "forgot") {
      body =
        '<p class="note">Gib die E-Mail-Adresse deines Kontos ein. Wir schicken dir einen Link, über den du hier im Browser ein neues Passwort festlegst.</p>' +
        '<form id="f" class="k-form" novalidate>' +
        '<label>E-Mail-Adresse<input id="e" type="email" autocomplete="email" required></label>' +
        '<button class="btn" type="submit">Link schicken</button>' +
        '<p class="msg" id="m" hidden></p></form>' +
        '<p class="k-alt"><a href="#" data-view="login">Zurück zur Anmeldung</a></p>';
    } else {
      body =
        '<form id="f" class="k-form" novalidate>' +
        '<label>E-Mail-Adresse<input id="e" type="email" autocomplete="email" required></label>' +
        '<label>Passwort<input id="p" type="password" autocomplete="current-password" required></label>' +
        '<button class="btn" type="submit">Anmelden</button>' +
        '<p class="msg" id="m" hidden></p></form>' +
        '<p class="k-alt"><a href="#" data-view="forgot">Passwort vergessen?</a></p>' +
        '<p class="k-alt">Noch kein Konto? <a href="#" data-view="register">Jetzt registrieren</a></p>';
    }
    shell('<section class="k-card k-narrow">' + head + body + "</section>");
    Array.prototype.forEach.call(root.querySelectorAll("[data-view]"), function (l) {
      l.addEventListener("click", function (ev) { ev.preventDefault(); view = l.getAttribute("data-view"); render(); });
    });

    if (view === "login") onSubmit("f", function (btn) {
      var e = $("e").value.trim(), p = $("p").value;
      if (!validMail(e)) return msg("m", "Bitte gib eine gültige E-Mail-Adresse ein.", true);
      if (!p) return msg("m", "Bitte gib dein Passwort ein.", true);
      busy(btn, true); msg("m", "");
      var login = function () { return auth("token?grant_type=password", { method: "POST", body: JSON.stringify({ email: e, password: p }) }); };
      login()
        .catch(function (err) {
          // Konto nur in der anderen App? Dann den Zugang von dort übernehmen und erneut anmelden.
          if (err.code !== "invalid_credentials") throw err;
          return request(app().cfg.url + "/functions/v1/konto", { method: "POST", body: JSON.stringify({ action: "uebernehmen", email: e, password: p }) })
            .then(function (r) { if (r && r.ok) return login(); throw err; }, function () { throw err; });
        })
        .then(function (s) { saveSession(s); tab = "favoriten"; render(); })
        .catch(function (err) { busy(btn, false); msg("m", friendly(err), true); });
    });

    if (view === "forgot") onSubmit("f", function (btn) {
      var e = $("e").value.trim();
      if (!validMail(e)) return msg("m", "Bitte gib eine gültige E-Mail-Adresse ein.", true);
      busy(btn, true); msg("m", "");
      auth("recover", { method: "POST", body: JSON.stringify({ email: e }) })
        .then(function () { busy(btn, false); msg("m", "Falls es ein Konto mit dieser Adresse gibt, ist die E-Mail unterwegs. Schau auch im Spam-Ordner nach."); })
        .catch(function (err) { busy(btn, false); msg("m", friendly(err), true); });
    });

    if (view === "register") onSubmit("f", function (btn) {
      var u = $("u").value.trim(), e = $("e").value.trim(), p = $("p").value, p2 = $("p2").value;
      if (u.length < 3 || u.length > 24) return msg("m", "Der Benutzername muss 3–24 Zeichen lang sein.", true);
      if (!validMail(e)) return msg("m", "Bitte gib eine gültige E-Mail-Adresse ein.", true);
      if (p.length < 6) return msg("m", "Das Passwort muss mindestens 6 Zeichen haben.", true);
      if (p !== p2) return msg("m", "Die beiden Passwörter stimmen nicht überein.", true);
      if (!$("terms").checked) return msg("m", "Bitte stimme den Nutzungsbedingungen zu.", true);
      var mails = $("mails").checked;
      busy(btn, true); msg("m", "");
      anonRpc("username_available", { p_name: u })
        .then(function (free) {
          if (free === false) throw new Error("Dieser Benutzername ist schon vergeben.");
          // Gibt es die Adresse schon (hier oder in der anderen App)? Dann zur Anmeldung schicken.
          return request(app().cfg.url + "/functions/v1/konto", { method: "POST", body: JSON.stringify({ action: "pruefen", email: e }) })
            .catch(function () { return null; });
        })
        .then(function (k) {
          if (k && k.hier) throw new Error("Mit dieser E-Mail-Adresse gibt es schon ein Konto. Melde dich einfach an.");
          if (k && k.partner) throw new Error("Mit dieser E-Mail-Adresse hast du schon ein Konto bei „" + k.partnerName + "“. Melde dich in der App mit denselben Zugangsdaten an – dein Zugang gilt für beide Apps.");
          return auth("signup", { method: "POST", body: JSON.stringify({ email: e, password: p, data: { username: u, terms_accepted: true, terms_version: "2026-12", marketing_emails: mails } }) });
        })
        .then(function (r) {
          if (r && r.access_token) { saveSession(r); tab = "konto"; render(); return; }
          // Bestätigung per Mail nötig
          shell('<section class="k-card k-narrow"><div class="k-done">✓</div><h1>Fast geschafft!</h1>' +
            '<p class="note">Wir haben dir eine E-Mail an <b>' + esc(e) + "</b> geschickt. Klicke auf den Link darin, " +
            "um deine Adresse zu bestätigen – danach kannst du dich hier und in der App anmelden.</p>" +
            '<p class="note">Keine Mail? Schau auch im Spam-Ordner nach.</p>' +
            '<p class="k-alt"><a href="#" id="back">Zur Anmeldung</a></p></section>');
          $("back").addEventListener("click", function (ev) { ev.preventDefault(); view = "login"; render(); });
        })
        .catch(function (err) { busy(btn, false); msg("m", friendly(err), true); });
    });
  }

  // ---------- Angemeldet

  function load() {
    var a = app(), s = session();
    var uid = s && s.user && s.user.id;
    // Erst den Schlüssel erneuern (falls nötig), dann alles parallel laden.
    return token().then(function (t) {
      return Promise.all([
        rpc("my_profile"),
        rpc("my_stats").catch(function () { return null; }),
        rest("favorites?select=" + encodeURIComponent(a.favSelect) + "&user_id=eq." + uid + "&order=position.asc.nullslast,created_at.desc"),
        rest("fav_folders?select=id,name,emoji,position,is_public&order=position.asc,created_at.asc").catch(function () { return []; }),
        auth("user", {}, t).catch(function () { return null; })
      ]);
    }).then(function (r) {
      var user = r[4], cur = session();
      if (cur && user) { cur.user = { id: user.id, email: user.email, new_email: user.new_email || null }; localStorage.setItem(storeKey(), JSON.stringify(cur)); }
      return { profile: r[0] || {}, stats: r[1] || {}, favs: r[2] || [], folders: r[3] || [], user: user || (cur && cur.user) || {} };
    });
  }

  function renderAccount() {
    if (!data) {
      shell('<section class="k-card"><p class="note">Dein Konto wird geladen …</p></section>');
      var key = appKey;
      load().then(function (d) { if (key !== appKey) return; data = d; renderAccount(); })
        .catch(function (e) {
          if (!session()) { view = "login"; render(); return; }
          shell('<section class="k-card"><p class="msg err">' + esc(friendly(e)) + '</p><p><button class="btn ghost" id="retry" type="button">Noch einmal versuchen</button> ' +
            '<button class="btn ghost" id="lo" type="button">Abmelden</button></p></section>');
          $("retry").addEventListener("click", function () { renderAccount(); });
          $("lo").addEventListener("click", logout);
        });
      return;
    }
    var a = app(), p = data.profile, st = data.stats;
    var name = p.username || "–";
    var head =
      '<section class="k-card k-profile">' +
      '<div class="k-head"><img class="k-logo" src="' + a.logo + '" alt=""><div>' +
      '<div class="kicker">' + a.name + "</div><h1>" + esc(name) + "</h1>" +
      '<div class="note">' + esc(data.user.email || "") + (p.since ? " · dabei seit " + esc(dateDe(p.since)) : "") + "</div></div></div>" +
      '<div class="k-stats">' +
      stat(st.points != null ? st.points : "–", "Punkte") +
      stat(st.streak != null ? st.streak : "–", st.streak === 1 ? "Tag in Folge" : "Tage in Folge") +
      stat(data.favs.length, "Favoriten") +
      stat(st.days != null ? st.days : "–", "aktive Tage") +
      "</div></section>";
    var tabs = '<div class="tabs k-tabs" role="tablist">' +
      '<a href="#" data-tab="favoriten"' + (tab === "favoriten" ? ' aria-current="page"' : "") + ">Favoriten</a>" +
      '<a href="#" data-tab="konto"' + (tab === "konto" ? ' aria-current="page"' : "") + ">Konto &amp; Einstellungen</a></div>";
    shell(head + tabs + '<div id="tabbody"></div>');
    Array.prototype.forEach.call(root.querySelectorAll("[data-tab]"), function (l) {
      l.addEventListener("click", function (ev) { ev.preventDefault(); tab = l.getAttribute("data-tab"); renderAccount(); });
    });
    if (tab === "favoriten") renderFavorites(); else renderSettings();
  }
  function stat(v, label) { return '<div><b>' + esc(v) + "</b><span>" + esc(label) + "</span></div>"; }

  // ---------- Favoriten

  function favText(f) {
    if (appKey === "wort") {
      var w = f.w || {};
      return [w.wort, w.wortart, w.definition, w.beispielsatz, (w.synonyme || []).join(" "), f.note].join(" ");
    }
    var q = f.q || {};
    return [q.text, q.author, q.source, q.year, f.note].join(" ");
  }
  function visibleFavs() {
    var q = filter.q.trim().toLowerCase();
    return data.favs.filter(function (f) {
      if (!(f.w || f.q)) return false;
      if (filter.folder === "none" && f.folder_id) return false;
      if (filter.folder !== "all" && filter.folder !== "none" && String(f.folder_id) !== filter.folder) return false;
      return !q || favText(f).toLowerCase().indexOf(q) > -1;
    });
  }

  function renderFavorites() {
    var a = app();
    var folders = data.folders;
    var chips = folders.length ? '<div class="upd-filter k-folders">' +
      [["all", "Alle"], ["none", "Ohne Ordner"]].concat(folders.map(function (f) { return [String(f.id), (f.emoji ? f.emoji + " " : "") + f.name]; }))
        .map(function (c) { return '<button type="button" data-folder="' + esc(c[0]) + '" aria-pressed="' + (filter.folder === c[0]) + '">' + esc(c[1]) + "</button>"; }).join("") +
      "</div>" : "";
    $("tabbody").innerHTML =
      '<div class="k-tools">' +
      '<input id="q" type="search" placeholder="In deinen Favoriten suchen …" value="' + esc(filter.q) + '" aria-label="Favoriten durchsuchen">' +
      '<button class="btn ghost" id="dl" type="button">Als Text speichern</button>' +
      '<button class="btn ghost" id="pr" type="button">Drucken</button></div>' +
      chips + '<p class="note" id="count"></p><div class="k-favs" id="favs"></div>';
    $("q").addEventListener("input", function () { filter.q = this.value; drawFavs(); });
    $("dl").addEventListener("click", downloadText);
    $("pr").addEventListener("click", function () { window.print(); });
    Array.prototype.forEach.call(root.querySelectorAll("[data-folder]"), function (b) {
      b.addEventListener("click", function () { filter.folder = b.getAttribute("data-folder"); renderFavorites(); });
    });
    drawFavs();
  }

  function drawFavs() {
    var a = app(), list = visibleFavs();
    var folderName = {};
    data.folders.forEach(function (f) { folderName[f.id] = (f.emoji ? f.emoji + " " : "") + f.name; });
    $("count").textContent = data.favs.length === 0 ? "" :
      list.length === data.favs.length ? list.length + " " + (list.length === 1 ? a.item : a.items) :
      list.length + " von " + data.favs.length + " " + a.items;
    if (!data.favs.length) {
      $("favs").innerHTML = '<div class="k-empty"><p>Du hast noch keine Favoriten.</p><p class="note">Tippe in der App auf das Herz, um ' +
        (appKey === "wort" ? "ein Wort" : "ein Zitat") + " zu merken – es erscheint dann auch hier.</p></div>";
      return;
    }
    if (!list.length) { $("favs").innerHTML = '<p class="note">Nichts gefunden.</p>'; return; }
    $("favs").innerHTML = list.map(function (f) {
      var folder = f.folder_id && folderName[f.folder_id] ? '<span class="k-tag">' + esc(folderName[f.folder_id]) + "</span>" : "";
      var note = f.note ? '<p class="k-note">„' + esc(f.note) + "“</p>" : "";
      var del = '<button class="k-del" type="button" data-del="' + esc(appKey === "wort" ? f.w.id : f.q.id) + '" title="Aus den Favoriten entfernen" aria-label="Aus den Favoriten entfernen">✕</button>';
      if (appKey === "wort") {
        var w = f.w;
        return '<article class="k-fav k-fav-wort">' + del +
          '<h3><a href="/wort/' + esc(slug(w.wort)) + '/">' + esc(w.wort) + "</a></h3>" +
          '<div class="k-meta">' + [w.wortart, w.lautschrift].filter(Boolean).map(esc).join(" · ") + "</div>" +
          (w.definition ? "<p>" + esc(w.definition) + "</p>" : "") +
          (w.beispielsatz ? '<p class="k-ex">' + esc(w.beispielsatz) + "</p>" : "") +
          note + '<div class="k-foot">' + folder + '<span class="note">gemerkt am ' + esc(dateDe(f.day || f.created_at)) + "</span></div></article>";
      }
      var q = f.q;
      return '<article class="k-fav k-fav-zitat">' + del +
        '<blockquote>„' + esc(q.text) + "“</blockquote>" +
        '<div class="k-author">' + esc(q.author || "") + "</div>" +
        ((q.source || q.year) ? '<div class="k-meta">' + [q.source, q.year].filter(Boolean).map(esc).join(", ") + "</div>" : "") +
        note + '<div class="k-foot">' + folder + '<span class="note">gemerkt am ' + esc(dateDe(f.day || f.created_at)) + "</span></div></article>";
    }).join("");
    Array.prototype.forEach.call($("favs").querySelectorAll("[data-del]"), function (b) {
      b.addEventListener("click", function () { removeFav(b.getAttribute("data-del"), b); });
    });
  }

  function removeFav(id, btn) {
    var a = app();
    var f = data.favs.filter(function (x) { return String((x.w || x.q || {}).id) === id; })[0];
    var label = f ? (appKey === "wort" ? f.w.wort : "„" + String(f.q.text).slice(0, 60) + (f.q.text.length > 60 ? "…" : "") + "“") : a.item;
    if (!confirm(label + " aus deinen Favoriten entfernen?")) return;
    btn.disabled = true;
    var uid = session().user.id;
    rest("favorites?user_id=eq." + uid + "&" + a.favId + "=eq." + encodeURIComponent(id), { method: "DELETE" })
      .then(function () {
        data.favs = data.favs.filter(function (x) { return x !== f; });
        renderAccount();
      })
      .catch(function (e) { btn.disabled = false; alert(friendly(e)); });
  }

  function downloadText() {
    var a = app(), list = visibleFavs();
    var lines = ["Meine Favoriten – " + a.name, "Stand: " + dateDe(new Date().toISOString()), ""];
    list.forEach(function (f) {
      if (appKey === "wort") {
        var w = f.w;
        lines.push(w.wort + (w.wortart ? " (" + w.wortart + ")" : ""));
        if (w.definition) lines.push(w.definition);
        if (w.beispielsatz) lines.push("Beispiel: " + w.beispielsatz);
      } else {
        var q = f.q;
        lines.push("„" + q.text + "“");
        lines.push("– " + (q.author || "") + ([q.source, q.year].filter(Boolean).length ? ", " + [q.source, q.year].filter(Boolean).join(", ") : ""));
      }
      if (f.note) lines.push("Meine Notiz: " + f.note);
      lines.push("");
    });
    save(lines.join("\r\n"), "Favoriten-" + a.name.replace(/ /g, "-") + ".txt", "text/plain;charset=utf-8");
  }
  function save(text, name, type) {
    var blob = new Blob(["﻿" + text], { type: type });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url; link.download = name;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  // ---------- Konto & Einstellungen

  function renderSettings() {
    var a = app(), p = data.profile, u = data.user;
    var pending = u.new_email ? '<p class="msg ok">Änderung auf <b>' + esc(u.new_email) + "</b> wartet noch auf Bestätigung. Klicke die Links in beiden Postfächern an.</p>" : "";
    $("tabbody").innerHTML =
      '<div class="k-grid">' +
      '<section class="k-card"><h2>Benutzername</h2>' +
      '<form id="fn" class="k-form" novalidate><label>So sehen dich andere<input id="n" maxlength="24" value="' + esc(p.username || "") + '" autocomplete="username"></label>' +
      '<button class="btn" type="submit">Speichern</button><p class="msg" id="mn" hidden></p></form></section>' +

      '<section class="k-card"><h2>E-Mail-Adresse</h2>' +
      '<p class="note">Aktuell: <b>' + esc(u.email || "") + "</b></p>" + pending +
      '<form id="fe" class="k-form" novalidate><label>Neue E-Mail-Adresse<input id="ne" type="email" autocomplete="email"></label>' +
      '<button class="btn" type="submit">E-Mail-Adresse ändern</button><p class="msg" id="me" hidden></p>' +
      '<p class="note">Wir schicken einen Bestätigungslink an die alte und an die neue Adresse. Erst wenn beide bestätigt sind, gilt die neue.</p></form></section>' +

      '<section class="k-card"><h2>Passwort ändern</h2>' +
      '<form id="fp" class="k-form" novalidate>' +
      '<label>Aktuelles Passwort<input id="op" type="password" autocomplete="current-password"></label>' +
      '<label>Neues Passwort<input id="np" type="password" autocomplete="new-password" minlength="6"></label>' +
      '<label>Neues Passwort wiederholen<input id="np2" type="password" autocomplete="new-password" minlength="6"></label>' +
      '<button class="btn" type="submit">Passwort ändern</button><p class="msg" id="mp" hidden></p></form></section>' +

      '<section class="k-card"><h2>Deine Daten</h2>' +
      '<p class="note">Lade alles herunter, was zu deinem Konto bei ' + a.name + " gespeichert ist: Profil, Statistik, Favoriten und Ordner.</p>" +
      '<button class="btn ghost" id="exp" type="button">Daten herunterladen (JSON)</button>' +
      '<p class="note k-gap">Weitere Einstellungen wie Privatsphäre, Mitteilungen, Avatar und Freunde findest du in der App.</p>' +
      '<button class="btn ghost" id="lo" type="button">Abmelden</button></section>' +

      '<section class="k-card k-danger"><h2>Konto löschen</h2>' +
      '<p class="note">Löscht dein Konto bei ' + a.name + " mit allen Favoriten, Punkten, Beiträgen und Freundschaften – endgültig. " +
      "Danach bekommst du eine E-Mail, die die Löschung bestätigt.</p>" +
      '<form id="fd" class="k-form" novalidate><div id="dz"></div><label>Zur Bestätigung <b>LÖSCHEN</b> eingeben<input id="dc" autocomplete="off"></label>' +
      '<button class="btn k-red" type="submit">Konto endgültig löschen</button><p class="msg" id="md" hidden></p></form></section>' +
      "</div>";

    $("lo").addEventListener("click", logout);
    $("exp").addEventListener("click", exportData);

    onSubmit("fn", function (btn) {
      var n = $("n").value.trim();
      if (n === p.username) return msg("mn", "Das ist schon dein Benutzername.");
      if (n.length < 3 || n.length > 24) return msg("mn", "Der Benutzername muss 3–24 Zeichen lang sein.", true);
      busy(btn, true); msg("mn", "");
      rpc("username_available", { p_name: n })
        .then(function (free) {
          if (free === false) throw new Error("Dieser Benutzername ist schon vergeben.");
          var body = {}; body[a.nameCol] = n;
          return rest("profiles?id=eq." + session().user.id, { method: "PATCH", body: JSON.stringify(body), headers: { Prefer: "return=minimal" } });
        })
        .then(function () { busy(btn, false); p.username = n; msg("mn", "Gespeichert."); var h = root.querySelector(".k-profile h1"); if (h) h.textContent = n; })
        .catch(function (e) { busy(btn, false); msg("mn", friendly(e), true); });
    });

    onSubmit("fe", function (btn) {
      var e = $("ne").value.trim();
      if (!validMail(e)) return msg("me", "Bitte gib eine gültige E-Mail-Adresse ein.", true);
      if (e.toLowerCase() === String(u.email || "").toLowerCase()) return msg("me", "Das ist schon deine aktuelle E-Mail-Adresse.", true);
      busy(btn, true); msg("me", "");
      token().then(function (t) { return auth("user", { method: "PUT", body: JSON.stringify({ email: e }) }, t); })
        .then(function (user) {
          busy(btn, false); $("ne").value = "";
          if (user) data.user = { id: user.id, email: user.email, new_email: user.new_email || e };
          msg("me", "Fast geschafft! Bestätige jetzt die Links in beiden Postfächern (" + (u.email || "") + " und " + e + ").");
        })
        .catch(function (err) { busy(btn, false); msg("me", friendly(err), true); });
    });

    onSubmit("fp", function (btn) {
      var op = $("op").value, np = $("np").value, np2 = $("np2").value;
      if (!op) return msg("mp", "Bitte gib dein aktuelles Passwort ein.", true);
      if (np.length < 6) return msg("mp", "Das neue Passwort muss mindestens 6 Zeichen haben.", true);
      if (np !== np2) return msg("mp", "Die beiden neuen Passwörter stimmen nicht überein.", true);
      busy(btn, true); msg("mp", "");
      // Erst das aktuelle Passwort prüfen – so kann niemand an einem offenen Rechner einfach das Passwort ändern.
      auth("token?grant_type=password", { method: "POST", body: JSON.stringify({ email: u.email, password: op }) })
        .catch(function () { throw new Error("Das aktuelle Passwort stimmt nicht."); })
        .then(function (s) { saveSession(s); return auth("user", { method: "PUT", body: JSON.stringify({ password: np }) }, s.access_token); })
        .then(function () { busy(btn, false); $("op").value = $("np").value = $("np2").value = ""; msg("mp", "Dein neues Passwort ist gespeichert. Es gilt ab sofort auch in der App."); })
        .catch(function (e) { busy(btn, false); msg("mp", friendly(e), true); });
    });

    // Wurde das Konto auch in der anderen App schon benutzt, darf man wählen, wo gelöscht wird.
    var other = APPS[appKey === "wort" ? "zitat" : "wort"].name;
    function konto(action, body) {
      return token().then(function (t) {
        var b = { action: action }; for (var k in (body || {})) b[k] = body[k];
        return request(a.cfg.url + "/functions/v1/konto", { method: "POST", body: JSON.stringify(b) }, t);
      });
    }
    konto("partner_info").then(function (i) {
      if (!i || !i.partner || !$("dz")) return;
      $("dz").innerHTML = '<p class="note">Du nutzt dein Konto auch bei ' + esc(other) + ". Was soll gelöscht werden?</p>" +
        [["hier", "Nur " + a.name], ["partner", "Nur " + other], ["beide", "Beide Apps"]].map(function (o, n) {
          return '<label class="k-check"><input type="radio" name="dz" value="' + o[0] + '"' + (n ? "" : " checked") + "><span>" + esc(o[1]) + "</span></label>";
        }).join("");
    }).catch(function () {});

    onSubmit("fd", function (btn) {
      if ($("dc").value.trim().toUpperCase() !== "LÖSCHEN") return msg("md", "Bitte gib zur Bestätigung LÖSCHEN ein.", true);
      var sel = root.querySelector('input[name="dz"]:checked');
      var ziel = sel ? sel.value : "hier";
      var wo = ziel === "beide" ? a.name + " und " + other : (ziel === "partner" ? other : a.name);
      if (!confirm("Konto bei " + wo + " wirklich endgültig löschen? Das lässt sich nicht rückgängig machen.")) return;
      busy(btn, true); msg("md", "");
      konto("loeschen", { ziel: ziel })
        .catch(function (e) {
          // Server-Funktion nicht erreichbar: nur hier löschen, wie bisher (ohne Bestätigungsmail)
          if (ziel !== "hier") throw e;
          return rpc("delete_my_account").then(function () { return { hier: true, mail: false }; });
        })
        .then(function (r) {
          var post = r && r.mail ? " Eine Bestätigung ist per E-Mail unterwegs." : "";
          if (r && !r.hier) {
            busy(btn, false); $("dc").value = "";
            if ($("dz")) $("dz").innerHTML = "";
            return msg("md", "Dein Konto bei " + other + " wurde gelöscht." + post);
          }
          saveSession(null); data = null;
          shell('<section class="k-card k-narrow"><div class="k-done">✓</div><h1>Konto gelöscht</h1>' +
            '<p class="note">Dein Konto bei ' + esc(wo) + " und alle zugehörigen Daten wurden gelöscht." + post + " Danke, dass du dabei warst!</p>" +
            '<p class="k-alt"><a href="/">Zur Startseite</a></p></section>');
        })
        .catch(function (e) { busy(btn, false); msg("md", friendly(e), true); });
    });
  }

  function exportData() {
    var a = app();
    var out = {
      app: a.name, exportiert_am: new Date().toISOString(),
      konto: { id: data.user.id, email: data.user.email },
      profil: data.profile, statistik: data.stats,
      ordner: data.folders,
      favoriten: data.favs.map(function (f) {
        return { gemerkt_am: f.day || f.created_at, notiz: f.note || null, ordner_id: f.folder_id || null, eintrag: f.w || f.q };
      })
    };
    save(JSON.stringify(out, null, 2), "Meine-Daten-" + a.name.replace(/ /g, "-") + ".json", "application/json;charset=utf-8");
  }

  function logout() {
    var s = session();
    if (s) auth("logout", { method: "POST" }, s.access_token).catch(function () {});
    saveSession(null); data = null; view = "login";
    render();
  }

  render();
})();
