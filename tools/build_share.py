"""
Erzeugt teilbare Einzelseiten für jedes erschienene Wort und Zitat – mit eigenem Vorschaubild
für WhatsApp, Instagram, Facebook usw. Läuft täglich als GitHub-Ablauf und committet das Ergebnis.

  wort/<wort>/index.html + og.png       z. B. wortdestages.eu/wort/chiffre/
  zitat/<datum>/index.html + og.png     z. B. wortdestages.eu/zitat/2026-10-29/
  sitemap.xml

Die Daten kommen mit den öffentlichen Schlüsseln aus config.js – also nur, was ohnehin öffentlich ist
(Wörter bis heute, Zitate der letzten 30 Tage). Einmal erzeugte Seiten bleiben bestehen.
"""

import datetime as dt
import html
import json
import os
import re
import sys
import textwrap
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://wortdestages.eu"
TODAY = dt.datetime.now(ZoneInfo("Europe/Berlin")).date()
MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]
WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
STORE = {"wort": "https://play.google.com/store/apps/details?id=wort.des.tages",
         "zitat": "https://play.google.com/store/apps/details?id=zitat.des.tages"}
FONT_DIRS = ["/usr/share/fonts/truetype/noto", "/usr/share/fonts/truetype/roboto/unhinted/RobotoTTF", "C:/Windows/Fonts"]


def config():
    """Öffentliche Schlüssel aus config.js lesen (dieselben wie auf der Webseite)."""
    src = (ROOT / "config.js").read_text(encoding="utf-8")
    out = {}
    for name in ("wort", "zitat"):
        block = re.search(name + r"\s*:\s*\{(.*?)\}", src, re.S).group(1)
        out[name] = {k: re.search(k + r"\s*:\s*[\"']([^\"']+)", block).group(1) for k in ("url", "key")}
    return out


def sb(cfg, path, body=None):
    h = {"apikey": cfg["key"], "Content-Type": "application/json"}
    if cfg["key"].startswith("eyJ"):
        h["Authorization"] = f"Bearer {cfg['key']}"
    url = f"{cfg['url'].rstrip('/')}/rest/v1/{path}"
    r = requests.post(url, headers=h, json=body, timeout=30) if body is not None else requests.get(url, headers=h, timeout=30)
    r.raise_for_status()
    return r.json()


def slug(s):
    s = s.lower()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-") or "wort"


def long_date(iso):
    d = dt.date.fromisoformat(iso)
    return f"{WEEKDAYS[d.weekday()]}, {d.day}. {MONTHS[d.month - 1]} {d.year}"


def esc(s):
    return html.escape(str(s or ""), quote=True)


# ---------------------------------------------------------------- Vorschaubild 1200 × 630

def font(names, size):
    for d in FONT_DIRS:
        for n in names:
            p = Path(d) / n
            if p.exists():
                return ImageFont.truetype(str(p), size)
    return ImageFont.load_default(size)


SERIF = ["NotoSerif-Regular.ttf", "georgia.ttf"]
SERIF_BOLD = ["NotoSerif-Bold.ttf", "georgiab.ttf"]
SANS = ["Roboto-Medium.ttf", "NotoSans-Medium.ttf", "segoeui.ttf"]


def fit(draw, text, names, max_w, max_h, start, minimum, spacing=1.25):
    """Größte Schrift, bei der der umbrochene Text in den Kasten passt."""
    for size in range(start, minimum - 1, -2):
        f = font(names, size)
        avg = draw.textlength("abcdefghijklmnopqrstuvwxyz", font=f) / 26
        lines = textwrap.wrap(text, width=max(8, int(max_w / avg)))
        if all(draw.textlength(l, font=f) <= max_w for l in lines) and len(lines) * size * spacing <= max_h:
            return f, lines, size
    f = font(names, minimum)
    avg = draw.textlength("abcdefghijklmnopqrstuvwxyz", font=f) / 26
    lines = textwrap.wrap(text, width=max(8, int(max_w / avg)))
    keep = max(1, int(max_h / (minimum * spacing)))
    if len(lines) > keep:
        lines = lines[:keep]
        lines[-1] = lines[-1].rstrip(" ,.;:") + " …"
    return f, lines, minimum


def og_wort(w, path):
    img = Image.new("RGB", (1200, 630), "#000000")
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 1200, 8], fill="#22d3d8")
    d.text((80, 70), "WORT DES TAGES", font=font(SANS, 30), fill="#22d3d8")
    f, lines, size = fit(d, w["wort"], SERIF_BOLD, 1040, 150, 120, 60)
    y = 130
    for l in lines:
        d.text((80, y), l, font=f, fill="#fafafa")
        y += int(size * 1.15)
    meta = " · ".join(x for x in (w.get("lautschrift"), w.get("wortart")) if x)
    if meta:
        d.text((82, y + 18), meta, font=font(SERIF, 30), fill="#a3a3a3")
        y += 70
    f2, lines2, s2 = fit(d, w.get("definition") or "", SERIF, 1040, 520 - y, 40, 26)
    y += 16
    for l in lines2:
        d.text((80, y), l, font=f2, fill="#d4d4d4")
        y += int(s2 * 1.3)
    d.text((80, 560), "wortdestages.eu", font=font(SANS, 26), fill="#71717a")
    img.save(path, optimize=True)


def og_zitat(q, path):
    img = Image.new("RGB", (1200, 630), "#faf6f1")
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 1200, 8], fill="#ae3049")
    d.text((80, 70), "ZITAT DES TAGES", font=font(SANS, 30), fill="#ae3049")
    d.text((1040, 20), "”", font=font(SERIF_BOLD, 220), fill="#e39aa8")
    f, lines, size = fit(d, f"„{q['text']}“", SERIF, 1040, 330, 64, 30, 1.3)
    y = 140
    for l in lines:
        d.text((80, y), l, font=f, fill="#1e1814")
        y += int(size * 1.3)
    d.text((80, y + 20), f"— {q['author']}", font=font(SERIF, 34), fill="#ae3049")
    d.text((80, 560), "wortdestages.eu", font=font(SANS, 26), fill="#9f9388")
    img.save(path, optimize=True)


# ---------------------------------------------------------------- Seiten

ORG = {"@type": "Organization", "@id": f"{SITE}/#org", "name": "Wort des Tages & Zitat des Tages", "url": f"{SITE}/",
       "logo": f"{SITE}/img/zitat-icon.png", "sameAs": [STORE["wort"], STORE["zitat"]]}
SITE_LD = {"@type": "WebSite", "@id": f"{SITE}/#website", "name": "Wort des Tages & Zitat des Tages", "url": f"{SITE}/",
           "inLanguage": "de-DE", "publisher": {"@id": f"{SITE}/#org"}}


def ld(*objs):
    """Strukturierte Daten (schema.org) als ein JSON-LD-Block."""
    data = {"@context": "https://schema.org", "@graph": list(objs)}
    return f'<script type="application/ld+json">{json.dumps(data, ensure_ascii=False)}</script>\n'


def faq_ld(url, pairs):
    return {"@type": "FAQPage", "@id": f"{url}#faq", "inLanguage": "de-DE",
            "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in pairs]}


def crumbs_ld(url, items):
    return {"@type": "BreadcrumbList", "@id": f"{url}#crumbs",
            "itemListElement": [{"@type": "ListItem", "position": i + 1, "name": n, "item": u} for i, (n, u) in enumerate(items)]}


def answers_html(pairs):
    """Kurze Fragen und Antworten unter der Karte – für Suchmaschinen und Antwortmaschinen."""
    return '<section class="answers" aria-label="Fragen und Antworten">\n' + "\n".join(
        f"    <h2>{esc(q)}</h2>\n    <p>{esc(a)}</p>" for q, a in pairs) + "\n  </section>"


def page(kind, url, title, description, date_iso, body, extra_head="", after=""):
    other = "zitat" if kind == "wort" else "wort"
    app = "Wort des Tages" if kind == "wort" else "Zitat des Tages"
    icon = "wort-icon.webp" if kind == "wort" else "zitat-icon.png"
    return f"""<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Wort des Tages &amp; Zitat des Tages">
<meta property="og:locale" content="de_DE">
<meta property="og:url" content="{url}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:image" content="{url}og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="article:published_time" content="{date_iso}">
<meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f4f4f5">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0c0c0d">
<link rel="icon" href="../../img/favicon.png" type="image/png" sizes="512x512">
<link rel="apple-touch-icon" href="../../img/apple-touch-icon.png">
<link rel="stylesheet" href="../../style.css">
{extra_head}</head>
<body data-page="share">
<header class="top"><div class="wrap">
  <a class="brand" href="../../index.html"><span class="icons"><img src="../../img/wort-icon.webp" alt=""><img src="../../img/zitat-icon.png" alt=""></span>Wort &amp; Zitat des Tages</a>
  <nav class="nav"><a href="../../index.html">Heute</a><a href="../../video/">Videos</a><a href="../../apps.html">Apps</a><a href="../../meilensteine.html">Meilensteine</a><a href="../../updates.html">Updates</a><a href="../../archiv.html">Archiv</a><a href="../../konto/">Konto</a></nav>
</div></header>
<main>
<section class="wrap share">
  <article class="card {kind}-card">
    <div class="card-head">
      <a class="app" href="../../apps.html#{kind}"><img src="../../img/{icon}" alt=""><span class="kicker">{app}</span></a>
      <time datetime="{date_iso}">{long_date(date_iso)}</time>
    </div>
    {body}
  </article>
  <div class="share-actions">
    <button class="btn" type="button" data-share>Teilen</button>
    <a class="btn ghost" href="{STORE[kind]}">Jeden Tag neu in der App „{app}“</a>
  </div>
  {after}
  <p class="share-more"><a href="../../index.html">Heutiges Wort und Zitat ansehen →</a> · <a href="../">{'Alle Wörter von A bis Z' if kind == 'wort' else 'Alle Zitate'}</a> · <a href="../../archiv.html#{'woerter' if kind == 'wort' else 'zitate'}">Archiv</a></p>
</section>
</main>
<footer class="foot"><div class="wrap">
  <span>© {TODAY.year} Wort &amp; Zitat des Tages</span>
  <nav>
    <a href="../../apps.html">Apps</a>
    <a href="../../faq.html">Häufige Fragen</a>
    <a href="../../ueber-uns.html">Über uns</a>
    <a href="../../impressum.html">Impressum</a>
    <a href="../../datenschutz.html">Datenschutz</a>
  </nav>
</div></footer>
<script>
document.querySelector("[data-share]").addEventListener("click", async (e) => {{
  const data = {{ title: document.title, url: location.href }};
  try {{
    if (navigator.share) await navigator.share(data);
    else {{ await navigator.clipboard.writeText(location.href); e.target.textContent = "Link kopiert"; }}
  }} catch {{}}
}});
</script>
<script src="/zaehler.js" defer></script>
</body>
</html>
"""


def word_pairs(w):
    """Fragen und Antworten zu einem Wort – so, wie Menschen danach suchen."""
    name = w["wort"]
    pairs = []
    if w.get("definition"):
        art = f" ({w['wortart']})" if w.get("wortart") else ""
        pairs.append((f"Was bedeutet „{name}“?", f"„{name}“{art} bedeutet: {w['definition']}"))
    if w.get("lautschrift"):
        pairs.append((f"Wie spricht man „{name}“ aus?", f"„{name}“ spricht man {w['lautschrift']} aus."))
    if w.get("beispielsatz"):
        pairs.append((f"Wie verwendet man „{name}“ in einem Satz?", f"Zum Beispiel so: „{w['beispielsatz']}“"))
    syn = [x for x in (w.get("synonyme") or []) if x]
    if syn:
        pairs.append((f"Welche Synonyme gibt es für „{name}“?", f"Ähnliche Wörter sind {', '.join(syn[:-1]) + ' und ' + syn[-1] if len(syn) > 1 else syn[0]}."))
    return pairs


def wort_page(w):
    s = slug(w["wort"])
    url = f"{SITE}/wort/{s}/"
    meta = " · ".join(x for x in (esc(w.get("lautschrift")), f"<i>{esc(w['wortart'])}</i>" if w.get("wortart") else "") if x)
    syn = [x for x in (w.get("synonyme") or []) if x]
    body = f"""<h1 class="word">{esc(w['wort'])}</h1>
    {f'<div class="word-meta">{meta}</div>' if meta else ''}
    <p class="definition">{esc(w.get('definition'))}</p>
    {f'<p class="example">„{esc(w["beispielsatz"])}“</p>' if w.get('beispielsatz') else ''}
    {'<div class="chips">' + ''.join(f'<span class="chip">{esc(x)}</span>' for x in syn) + '</div>' if syn else ''}"""
    desc = f"Was bedeutet „{w['wort']}“? {w.get('definition') or ''}"
    if w.get("beispielsatz") or syn:
        desc += " Mit Beispielsatz" + (" und Synonymen." if syn else ".")
    pairs = word_pairs(w)
    term = {"@type": "DefinedTerm", "@id": f"{url}#term", "name": w["wort"], "description": w.get("definition") or "",
            "inLanguage": "de", "url": url,
            "inDefinedTermSet": {"@type": "DefinedTermSet", "@id": f"{SITE}/wort/#set", "name": "Wort des Tages – alle Wörter", "url": f"{SITE}/wort/"}}
    webpage = {"@type": "WebPage", "@id": url, "url": url, "name": f"{w['wort']} – Bedeutung, Synonyme & Beispiel",
               "inLanguage": "de-DE", "datePublished": w["datum"], "isPartOf": {"@id": f"{SITE}/#website"},
               "publisher": {"@id": f"{SITE}/#org"}, "primaryImageOfPage": f"{url}og.png", "mainEntity": {"@id": f"{url}#term"},
               "breadcrumb": {"@id": f"{url}#crumbs"}}
    crumbs = crumbs_ld(url, [("Start", f"{SITE}/"), ("Alle Wörter", f"{SITE}/wort/"), (w["wort"], url)])
    head = ld(webpage, term, crumbs, *( [faq_ld(url, pairs)] if pairs else [] ), ORG, SITE_LD)
    d = ROOT / "wort" / s
    d.mkdir(parents=True, exist_ok=True)
    title = f"{w['wort']} – Bedeutung, Synonyme & Beispiel | Wort des Tages"
    (d / "index.html").write_text(page("wort", url, title, desc[:300], w["datum"], body, head, answers_html(pairs)), encoding="utf-8")
    og_wort(w, d / "og.png")
    return {"slug": s, **w}


def quote_pairs(q):
    short = q["text"] if len(q["text"]) <= 90 else q["text"][:88].rstrip(" ,.;:") + " …"
    origin = " · ".join(x for x in (q.get("source"), q.get("year")) if x)
    pairs = [(f"Von wem stammt das Zitat „{short}“?",
              f"Das Zitat stammt von {q['author']}" + (f" ({origin})." if origin else "."))]
    if q.get("explanation"):
        pairs.append(("Was bedeutet das Zitat?", q["explanation"]))
    return pairs


def zitat_page(q, og=True):
    url = f"{SITE}/zitat/{q['day']}/"
    src = " · ".join(esc(x) for x in (q.get("source"), q.get("year")) if x)
    body = f"""<div class="qmark" aria-hidden="true">”</div>
    <blockquote class="quote">{esc(q['text'])}</blockquote>
    <div class="author">— {esc(q['author'])}</div>
    {f'<div class="source">{src}</div>' if src else ''}
    {f'<div class="explain"><span class="kicker">Zum Zitat</span>{esc(q["explanation"])}</div>' if q.get('explanation') else ''}"""
    desc = f"„{q['text']}“ – {q['author']}"
    if q.get("explanation"):
        desc += f". Bedeutung: {q['explanation']}"
    pairs = quote_pairs(q)
    quotation = {"@type": "Quotation", "@id": f"{url}#quote", "text": q["text"], "inLanguage": "de", "url": url,
                 "creator": {"@type": "Person", "name": q["author"]}, "spokenByCharacter": {"@type": "Person", "name": q["author"]}}
    origin = " · ".join(x for x in (q.get("source"), q.get("year")) if x)
    if origin:
        quotation["citation"] = origin
    if q.get("explanation"):
        quotation["description"] = q["explanation"]
    webpage = {"@type": "WebPage", "@id": url, "url": url, "name": f"Zitat von {q['author']}", "inLanguage": "de-DE",
               "datePublished": q["day"], "isPartOf": {"@id": f"{SITE}/#website"}, "publisher": {"@id": f"{SITE}/#org"},
               "primaryImageOfPage": f"{url}og.png", "mainEntity": {"@id": f"{url}#quote"}, "breadcrumb": {"@id": f"{url}#crumbs"}}
    crumbs = crumbs_ld(url, [("Start", f"{SITE}/"), ("Alle Zitate", f"{SITE}/zitat/"), (q["author"], url)])
    head = ld(webpage, quotation, crumbs, faq_ld(url, pairs), ORG, SITE_LD)
    d = ROOT / "zitat" / q["day"]
    d.mkdir(parents=True, exist_ok=True)
    title = f"„{q['text'][:60]}{'…' if len(q['text']) > 60 else ''}“ – {q['author']}"
    (d / "index.html").write_text(page("zitat", url, title, desc[:300], q["day"], body, head, answers_html(pairs)), encoding="utf-8")
    if og:
        og_zitat(q, d / "og.png")
    return q


def read_quote(day_dir):
    """Ältere Zitat-Seiten (nicht mehr öffentlich abrufbar) aus der vorhandenen Seite lesen, um sie neu aufzubauen."""
    t = (day_dir / "index.html").read_text(encoding="utf-8")
    get = lambda pat: (lambda m: html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip() if m else None)(re.search(pat, t, re.S))
    text, author = get(r'<blockquote class="quote">(.*?)</blockquote>'), get(r'<div class="author">— (.*?)</div>')
    if not text or not author:
        return None
    return {"day": day_dir.name, "text": text, "author": author, "source": get(r'<div class="source">(.*?)</div>'), "year": None,
            "explanation": get(r'<div class="explain"><span class="kicker">Zum Zitat</span>(.*?)</div>')}


# ---------------------------------------------------------------- Übersichten, Startseite, llms.txt

def index_page(kind, title, description, intro, items_html, head):
    url = f"{SITE}/{kind}/"
    return f"""<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Wort des Tages &amp; Zitat des Tages">
<meta property="og:locale" content="de_DE">
<meta property="og:url" content="{url}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f4f4f5">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0c0c0d">
<link rel="icon" href="../img/favicon.png" type="image/png" sizes="512x512">
<link rel="apple-touch-icon" href="../img/apple-touch-icon.png">
<link rel="stylesheet" href="../style.css">
{head}</head>
<body data-page="index">
<header class="top"><div class="wrap">
  <a class="brand" href="../index.html"><span class="icons"><img src="../img/wort-icon.webp" alt=""><img src="../img/zitat-icon.png" alt=""></span>Wort &amp; Zitat des Tages</a>
  <nav class="nav"><a href="../index.html">Heute</a><a href="../video/">Videos</a><a href="../apps.html">Apps</a><a href="../meilensteine.html">Meilensteine</a><a href="../updates.html">Updates</a><a href="../archiv.html">Archiv</a><a href="../konto/">Konto</a></nav>
</div></header>
<main class="wrap">
  <section class="hero" style="padding-bottom:0">
    <div class="kicker">{'Wort des Tages' if kind == 'wort' else 'Zitat des Tages'}</div>
    <h1>{esc(title.split(' | ')[0])}</h1>
    <p class="note">{intro}</p>
  </section>
{items_html}
</main>
<footer class="foot"><div class="wrap">
  <span>© {TODAY.year} Wort &amp; Zitat des Tages</span>
  <nav>
    <a href="../apps.html">Apps</a>
    <a href="../faq.html">Häufige Fragen</a>
    <a href="../ueber-uns.html">Über uns</a>
    <a href="../impressum.html">Impressum</a>
    <a href="../datenschutz.html">Datenschutz</a>
  </nav>
</div></footer>
<script src="/zaehler.js" defer></script>
</body>
</html>
"""


def word_index(words):
    words = sorted(words, key=lambda w: w["wort"].lower().replace("ä", "a").replace("ö", "o").replace("ü", "u"))
    groups = {}
    for w in words:
        letter = w["wort"][0].upper().replace("Ä", "A").replace("Ö", "O").replace("Ü", "U")
        groups.setdefault(letter, []).append(w)
    jump = '<nav class="az-jump">' + "".join(f'<a href="#{l}">{l}</a>' for l in groups) + "</nav>"
    blocks = "\n".join(
        f'  <section class="az" id="{l}"><h2>{l}</h2><ul>' + "".join(
            f'<li><a href="{w["slug"]}/">{esc(w["wort"])}</a> <span>– {esc(w.get("definition"))}</span>'
            f' <time class="idx-date" datetime="{w["datum"]}">{day_label(w["datum"])}</time></li>' for w in ws) + "</ul></section>"
        for l, ws in groups.items())
    url = f"{SITE}/wort/"
    head = ld({"@type": "DefinedTermSet", "@id": f"{url}#set", "name": "Wort des Tages – alle Wörter", "url": url, "inLanguage": "de",
               "hasDefinedTerm": [{"@type": "DefinedTerm", "name": w["wort"], "url": f"{url}{w['slug']}/"} for w in words]},
              crumbs_ld(url, [("Start", f"{SITE}/"), ("Alle Wörter", url)]), ORG, SITE_LD)
    text = index_page("wort", "Alle Wörter von A bis Z | Wort des Tages",
                      f"Alle {len(words)} bisherigen Wörter des Tages von A bis Z – seltene, schöne und besondere deutsche Wörter mit Bedeutung, Beispiel und Synonymen.",
                      f"{len(words)} besondere deutsche Wörter mit Bedeutung, Beispielsatz und Synonymen. Jeden Tag kommt eines dazu.",
                      f"  {jump}\n{blocks}", head)
    (ROOT / "wort" / "index.html").write_text(text, encoding="utf-8")


def quote_index(quotes):
    # Nach Autor sortiert (A–Z), das Datum steht dabei – aber nicht als Sortierung
    def key(a):
        return a.lower().replace("ä", "a").replace("ö", "o").replace("ü", "u")
    quotes = sorted(quotes, key=lambda q: (key(q["author"]), q["day"]))
    groups = {}
    for q in quotes:
        letter = q["author"][0].upper().replace("Ä", "A").replace("Ö", "O").replace("Ü", "U")
        groups.setdefault(letter, []).append(q)
    jump = '<nav class="az-jump">' + "".join(f'<a href="#{l}">{l}</a>' for l in groups) + "</nav>"
    items = "\n".join(
        f'  <section class="az" id="{l}"><h2>{l}</h2><ul class="quote-index">' + "".join(
            f'<li><a href="{q["day"]}/">„{esc(q["text"])}“</a> <span>– {esc(q["author"])}</span>'
            f' <time class="idx-date" datetime="{q["day"]}">{day_label(q["day"])}</time></li>' for q in qs) + "</ul></section>"
        for l, qs in groups.items())
    url = f"{SITE}/zitat/"
    head = ld({"@type": "CollectionPage", "@id": url, "url": url, "name": "Alle Zitate des Tages", "inLanguage": "de-DE",
               "isPartOf": {"@id": f"{SITE}/#website"},
               "hasPart": [{"@type": "Quotation", "text": q["text"], "creator": {"@type": "Person", "name": q["author"]}, "url": f"{url}{q['day']}/"} for q in quotes]},
              crumbs_ld(url, [("Start", f"{SITE}/"), ("Alle Zitate", url)]), ORG, SITE_LD)
    authors = sorted({q["author"] for q in quotes})
    text = index_page("zitat", "Alle Zitate des Tages | Zitate großer Köpfe mit Erklärung",
                      f"Alle {len(quotes)} bisherigen Zitate des Tages – von {', '.join(authors[:6])} und vielen mehr, jeweils mit Herkunft und kurzer Erklärung.",
                      f"{len(quotes)} Zitate großer Köpfe, jeweils mit Herkunft und kurzer Erklärung. Jeden Tag kommt eines dazu.",
                      f"  {jump}\n{items}", head)
    (ROOT / "zitat" / "index.html").write_text(text, encoding="utf-8")


def between(text, name, content):
    """Inhalt zwischen <!--name--> und <!--/name--> ersetzen (Vorrendern für Suchmaschinen und KI-Crawler)."""
    a, b = f"<!--{name}-->", f"<!--/{name}-->"
    if a not in text:
        return text
    i, j = text.index(a) + len(a), text.index(b)
    return text[:i] + content + text[j:]


def day_label(iso):
    d = dt.date.fromisoformat(iso)
    return f"{d.day}. {MONTHS[d.month - 1]} {d.year}"


def short_date(iso):
    d = dt.date.fromisoformat(iso)
    return f"{d.day}. {MONTHS[d.month - 1]} {d.year}"


def home(words, quotes):
    """Heutiges Wort und Zitat fest in die Startseite schreiben – die Seite lädt sie zusätzlich live nach."""
    p = ROOT / "index.html"
    t = p.read_text(encoding="utf-8")
    today = TODAY.isoformat()
    w = max((x for x in words if x["datum"] <= today), key=lambda x: x["datum"], default=None)
    q = max((x for x in quotes if x["day"] <= today), key=lambda x: x["day"], default=None)
    if w:
        meta = " · ".join(x for x in (esc(w.get("lautschrift")), f"<i>{esc(w['wortart'])}</i>" if w.get("wortart") else "") if x)
        syn = [x for x in (w.get("synonyme") or []) if x]
        t = between(t, "W", f"""
      <h3 class="word"><a class="word-link" href="wort/{w['slug']}/">{esc(w['wort'])}</a></h3>
      {f'<div class="word-meta">{meta}</div>' if meta else ''}
      <p class="definition">{esc(w.get('definition'))}</p>
      {f'<p class="example">„{esc(w["beispielsatz"])}“</p>' if w.get('beispielsatz') else ''}
      {'<div class="chips">' + ''.join(f'<span class="chip">{esc(x)}</span>' for x in syn) + '</div>' if syn else ''}
    """)
        t = re.sub(r'(<time id="wort-date"[^>]*>)[^<]*(</time>)', lambda m: m.group(1) + short_date(w["datum"]) + m.group(2), t)
        t = re.sub(r'(<meta property="og:image" content=")[^"]*(")', lambda m: m.group(1) + f"{SITE}/wort/{w['slug']}/og.png" + m.group(2), t)
    if q:
        src = " · ".join(esc(x) for x in (q.get("source"), q.get("year")) if x)
        t = between(t, "Z", f"""
      <div class="qmark" aria-hidden="true">”</div>
      <blockquote class="quote"><a class="quote-link" href="zitat/{q['day']}/">{esc(q['text'])}</a></blockquote>
      <div class="author">— {esc(q['author'])}</div>
      {f'<div class="source">{src}</div>' if src else ''}
      {f'<div class="explain"><span class="kicker">Zum Zitat</span>{esc(q["explanation"])}</div>' if q.get('explanation') else ''}
    """)
        t = re.sub(r'(<time id="zitat-date"[^>]*>)[^<]*(</time>)', lambda m: m.group(1) + short_date(q["day"]) + m.group(2), t)
    t = re.sub(r'(<h1 id="today-date">)[^<]*(</h1>)', lambda m: m.group(1) + long_date(today) + m.group(2), t)
    p.write_text(t, encoding="utf-8")


def archive(words, quotes):
    """Archiv: die letzten 30 Tage fest in die Seite schreiben (die Seite lädt live nach)."""
    p = ROOT / "archiv.html"
    t = p.read_text(encoding="utf-8")
    since = (TODAY - dt.timedelta(days=30)).isoformat()
    recent = sorted((w for w in words if since < w["datum"] <= TODAY.isoformat()), key=lambda w: w["datum"], reverse=True)
    t = between(t, "LIST", "\n" + "\n".join(
        f'<article class="card wort-card entry"><time datetime="{w["datum"]}">{short_date(w["datum"])}</time><div>'
        f'<h3 class="word"><a class="word-link" href="wort/{w["slug"]}/">{esc(w["wort"])}</a></h3><p class="definition">{esc(w.get("definition"))}</p></div></article>'
        for w in recent) + "\n")
    p.write_text(t, encoding="utf-8")


def llms(words, quotes):
    """llms.txt (Überblick) und llms-full.txt (alle Inhalte) für Sprachmodelle und KI-Suchmaschinen."""
    words = sorted(words, key=lambda w: w["datum"], reverse=True)
    quotes = sorted(quotes, key=lambda q: q["day"], reverse=True)
    head = f"""# Wort & Zitat des Tages

> wortdestages.eu zeigt jeden Tag ein besonderes deutsches Wort (mit Bedeutung, Aussprache, Beispielsatz und Synonymen) und ein Zitat großer Köpfe (mit Herkunft und kurzer Erklärung). Dazu gibt es die kostenlosen Android-Apps „Wort des Tages“ und „Zitat des Tages“ – ohne Werbung, mit Erinnerung am Morgen, Favoriten, Quiz und Community.

Sprache: Deutsch. Stand: {TODAY.isoformat()}. Neue Inhalte erscheinen täglich um Mitternacht (deutsche Zeit).

## Seiten

- [Heute]({SITE}/): Wort und Zitat des heutigen Tages
- [Alle Wörter von A bis Z]({SITE}/wort/): alle bisherigen Wörter des Tages mit Bedeutung
- [Alle Zitate]({SITE}/zitat/): alle bisherigen Zitate des Tages
- [Die Apps]({SITE}/apps.html): „Wort des Tages“ und „Zitat des Tages“ im Google Play Store
- [Häufige Fragen]({SITE}/faq.html): Antworten rund um Wort, Zitat und die Apps
- [Über uns]({SITE}/ueber-uns.html): Wer hinter den Apps steht, ihre christlichen Werte und wie sie mit Claude Code entstehen
- [Update-Informationen]({SITE}/updates.html): Neuerungen in jeder App-Version
- [Vollständige Inhalte als Text]({SITE}/llms-full.txt)

## Apps

- [Wort des Tages (Google Play)]({STORE['wort']}): jeden Tag ein seltenes oder schönes deutsches Wort
- [Zitat des Tages (Google Play)]({STORE['zitat']}): jeden Tag ein Zitat mit Herkunft und Erklärung
"""
    short = head + "\n## Neueste Wörter\n\n" + "\n".join(
        f"- [{w['wort']}]({SITE}/wort/{w['slug']}/): {w.get('definition') or ''}" for w in words[:60]) + "\n\n## Neueste Zitate\n\n" + "\n".join(
        f"- [„{q['text']}“ – {q['author']}]({SITE}/zitat/{q['day']}/)" for q in quotes[:30]) + "\n"
    (ROOT / "llms.txt").write_text(short, encoding="utf-8")
    full = [head, "\n## Alle Wörter des Tages\n"]
    for w in words:
        full.append(f"\n### {w['wort']}\n\nURL: {SITE}/wort/{w['slug']}/  \nWort des Tages am: {w['datum']}")
        for q_, a in word_pairs(w):
            full.append(f"\n**{q_}** {a}")
    full.append("\n\n## Alle Zitate des Tages\n")
    for q in quotes:
        full.append(f"\n### „{q['text']}“ – {q['author']}\n\nURL: {SITE}/zitat/{q['day']}/  \nZitat des Tages am: {q['day']}")
        for q_, a in quote_pairs(q):
            full.append(f"\n**{q_}** {a}")
    (ROOT / "llms-full.txt").write_text("\n".join(full) + "\n", encoding="utf-8")


def sitemap():
    today = TODAY.isoformat()
    urls = [(f"{SITE}/", today), (f"{SITE}/wort/", today), (f"{SITE}/zitat/", today), (f"{SITE}/archiv.html", today),
            (f"{SITE}/video/", None), (f"{SITE}/apps.html", None), (f"{SITE}/faq.html", None), (f"{SITE}/ueber-uns.html", None), (f"{SITE}/meilensteine.html", None), (f"{SITE}/updates.html", None)]
    for kind in ("wort", "zitat"):
        for f in sorted((ROOT / kind).glob("*/index.html")):
            m = re.search(r'<time datetime="([\d-]+)"', f.read_text(encoding="utf-8"))
            urls.append((f"{SITE}/{kind}/{f.parent.name}/", m.group(1) if m else None))
    items = "\n".join(f"  <url><loc>{u}</loc>{f'<lastmod>{d}</lastmod>' if d else ''}</url>" for u, d in urls)
    (ROOT / "sitemap.xml").write_text(f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{items}\n</urlset>\n', encoding="utf-8")


def main():
    cfg = config()
    errors = 0
    words, quotes = [], []
    try:
        rows = sb(cfg["wort"], f"words?select=wort,lautschrift,wortart,definition,beispielsatz,synonyme,datum&datum=lte.{TODAY}&order=datum.asc")
        by_slug = {}
        for w in rows:  # aufsteigend: kommt ein Wort zweimal vor, gewinnt das neuere Datum
            if w.get("wort") and w.get("datum"):
                by_slug[slug(w["wort"])] = wort_page(w)
        words = list(by_slug.values())
        print(f"{len(words)} Wort-Seiten")
    except Exception as e:
        errors += 1
        print("Wörter fehlgeschlagen:", e)
    try:
        fresh = sb(cfg["zitat"], "rpc/web_quotes", {"p_days": 30})
        days = set()
        for q in fresh:
            quotes.append(zitat_page(q))
            days.add(q["day"])
        # Ältere Seiten im neuen Aufbau neu schreiben (Inhalt aus der vorhandenen Seite)
        for d in sorted((ROOT / "zitat").glob("*/index.html")):
            if d.parent.name not in days:
                old = read_quote(d.parent)
                if old:
                    quotes.append(zitat_page(old, og=False))
        print(f"{len(quotes)} Zitat-Seiten ({len(fresh)} aktuell)")
    except Exception as e:
        errors += 1
        print("Zitate fehlgeschlagen:", e)
    if words:
        word_index(words)
        archive(words, quotes)
    if quotes:
        quote_index(quotes)
    if words and quotes:
        home(words, quotes)
        llms(words, quotes)
    sitemap()
    if errors == 2:
        sys.exit(1)


if __name__ == "__main__":
    main()
