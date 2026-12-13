// Anonymer Aufrufzähler: zählt nur, wie oft eine Seite oder ein Video aufgerufen wird – ohne Cookies, ohne IP, ohne Nutzerkennung
(function () {
  var URL = "https://ffprpvzhxertglpxohft.supabase.co", KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZmcHJwdnpoeGVydGdscHhvaGZ0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIwNjM4NjEsImV4cCI6MjEwNzYzOTg2MX0.DKKaBwVFhoI-SekJdK52srKYPP4HkYatxRA2KjaS6Zc";
  // Öffentliche Abfrage (z. B. Videoaufrufe) – liefert die Antwort als JSON
  window.wdtRpc = function (fn, args) {
    return fetch(URL + "/rest/v1/rpc/" + fn, { method: "POST", keepalive: true,
      headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
      body: JSON.stringify(args || {}) }).then(function (r) { return r.ok && r.status !== 204 ? r.json() : null; });
  };
  // Zählen: nicht für Bots und nicht in der lokalen Vorschau (außer mit ?zaehltest)
  var off = navigator.webdriver || (/^(localhost|127\.|\[::1\])/.test(location.hostname) && location.search.indexOf("zaehltest") < 0);
  window.wdtCount = function (fn, args) { if (!off) window.wdtRpc(fn, args).catch(function () {}); };
  window.wdtCount("count_page_view", { p_page: location.pathname.replace(/index\.html$/, "") || "/" });
})();
