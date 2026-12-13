#!/usr/bin/env python3
"""Nimmt Beitraege aus Newsletter-Mails als Meldungen auf (Kuratierung wie in der Pipeline).

Eingabe (stdin, JSON): {"newsletter": "rundown|neuron|importai", "date": "YYYY-MM-DD", "issue_url": "optional: Web-Ausgabe aus der Mail",
                        "stories": [{"slug": "kurz-id", "title": "Titel", "snippet": "Inhalt in Stichworten, max. 900 Zeichen"}]}
Der Mail-Inhalt wird nur zur Kuratierung gelesen, gespeichert werden eigene Kurzfassungen mit Link zur Newsletter-Seite.
Die Eingabe stammt aus einer KI-Auswertung von Mails und wird deshalb streng geprueft: Link nur auf bekannte Hosts,
Kennung (slug) wird lokal gebildet, Texte werden gekuerzt.
Aufruf: python3 tools/ingest_stories.py [--no-git] < stories.json
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import quote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import pipeline as p  # noqa: E402

# Name, Quellen-ID, Startseite, erlaubte Hosts fuer den Link zur Web-Ausgabe
NEWSLETTER = {
    "rundown": ("The Rundown AI", "rundown", "https://www.therundown.ai/", {"therundown.ai", "www.therundown.ai"}),
    "neuron": ("The Neuron", "neuron", "https://www.theneuron.ai/",
               {"theneurondaily.com", "www.theneurondaily.com", "theneuron.ai", "www.theneuron.ai"}),
    "importai": ("Import AI", "import-ai", "https://importai.substack.com/", {"importai.substack.com", "jack-clark.net", "www.jack-clark.net"}),
}
MAX_STORIES = 20
MAX_TITLE = 300
MAX_SNIPPET = 900


def slugify(text: str, limit: int = 60) -> str:
    """kebab-case aus a-z, 0-9 und Bindestrichen (Umlaute werden umschrieben)."""
    t = (text or "").lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode("ascii")
    t = re.sub(r"[^a-z0-9]+", "-", t).strip("-")
    return t[:limit].rstrip("-")


def issue_base(key: str, issue) -> str | None:
    """Web-Ausgabe nur uebernehmen, wenn https und Host auf der Liste des Newsletters; ohne Query und Fragment."""
    if not isinstance(issue, str) or not issue.strip():
        return None
    u = urlparse(issue.strip())
    host = (u.hostname or "").lower()
    if u.scheme != "https" or host not in NEWSLETTER[key][3] or u.username or u.password or u.port not in (None, 443):
        print(f"issue_url verworfen (Host nicht erlaubt): {issue[:120]}")
        return None
    return f"https://{host}{quote(u.path or '/', safe='/%-._~')}"


def pruefe(data) -> tuple[str, str, str | None, list[dict]]:
    """Eingabe pruefen und bereinigen. Liefert (newsletter, datum, Basis-URL der Ausgabe oder None, Beitraege)."""
    if not isinstance(data, dict):
        raise ValueError("Eingabe ist kein JSON-Objekt")
    key = data.get("newsletter")
    if key not in NEWSLETTER:
        raise ValueError(f"unbekannter Newsletter: {key!r}")
    date = data.get("date")
    if not isinstance(date, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        raise ValueError(f"ungueltiges Datum: {date!r}")
    datetime.fromisoformat(date)  # wirft bei unmoeglichem Datum
    stories = data.get("stories")
    if not isinstance(stories, list):
        raise ValueError("stories fehlt oder ist keine Liste")
    out, slugs = [], set()
    for s in stories:
        if len(out) >= MAX_STORIES:
            break
        if not isinstance(s, dict) or not isinstance(s.get("title"), str) or not s["title"].strip():
            print("Beitrag ohne gueltigen Titel verworfen")
            continue
        title = re.sub(r"\s+", " ", s["title"]).strip()[:MAX_TITLE]
        snippet = s.get("snippet") if isinstance(s.get("snippet"), str) else ""
        snippet = snippet.strip()[:MAX_SNIPPET]
        slug = slugify(s.get("slug") if isinstance(s.get("slug"), str) else "") or slugify(title)
        if not slug:
            print("Beitrag ohne verwertbare Kennung verworfen:", title[:80])
            continue
        base, n = slug, 2
        while slug in slugs:
            slug = f"{base[:56]}-{n}"
            n += 1
        slugs.add(slug)
        out.append({"slug": slug, "title": title, "snippet": snippet})
    return key, date, issue_base(key, data.get("issue_url")), out


def tagesdateien(items: list[dict], tage: set) -> None:
    """Tagesdateien der betroffenen Tage abgleichen, fehlende anlegen (Ueberblick erzeugt der naechste Pipeline-Lauf)."""
    for d in sorted(tage):
        lst = sorted([x for x in items if x["date"] == d], key=lambda x: (-x["relevanz"], x["published"]))
        if not lst:
            continue
        day = p.read_json(p.day_path(d), None) or {"date": d, "generated_at": p.now().isoformat(timespec="seconds"), "overview": []}
        day["items"] = lst
        p.write_json(p.day_path(d), day)


def main() -> int:
    if not p.log.handlers:
        p.setup_logging()
    try:
        key, date, base, stories = pruefe(json.load(sys.stdin))
    except (ValueError, json.JSONDecodeError) as exc:
        print("Eingabe ungueltig:", exc)
        return 2
    name, sid = NEWSLETTER[key][0], NEWSLETTER[key][1]
    pub = datetime.fromisoformat(f"{date}T07:30:00").replace(tzinfo=p.TZ)
    cands = []
    for s in stories:
        slug = quote(s["slug"], safe="-")
        url = f"{base}?story={slug}" if base else f"{NEWSLETTER[key][2]}?newsletter={date}&story={slug}"
        cands.append({"id": p.art_id(url), "url": url, "title": s["title"], "snippet": s["snippet"], "published": pub,
                      "source": name, "source_id": sid, "priority": True})
    # Stand ohne Sperre lesen (atomar geschrieben), die Kuratierung dauert; vor dem Schreiben wird unter der Sperre neu gelesen
    have = {x["id"] for x in p.read_json(p.INDEX, {"items": []})["items"]}
    cands = [c for c in cands if c["id"] not in have]
    if not cands:
        print("nichts Neues")
        return 0
    res, failed = {}, 0
    for i in range(0, len(cands), p.BATCH_SIZE):
        r, f = p.summarize_robust(cands[i:i + p.BATCH_SIZE], {"skipped": {}}, date)
        res.update(r)
        failed += f
    new = []
    for a in cands:
        r = res.get(a["id"])
        if not r or r.get("ki_bezug") is False or r.get("werbung") is True or not p.valid(r):
            print("verworfen:", a["title"])
            continue
        it = p.make_item(a, r, date, pub)
        new.append(it)
        print("neu:", it["thema"], "|", it["headline"])
    if not new:
        return 1 if failed else 0
    fehler = None
    with p.data_lock(timeout=1800, label="Newsletter"):
        # Index unter der Sperre neu lesen: die Pipeline kann waehrend der Kuratierung Meldungen ergaenzt haben (nichts ueberschreiben)
        index = p.read_json(p.INDEX, {"items": []})
        items = index["items"]
        known = {x["id"] for x in items}
        new = [x for x in new if x["id"] not in known]
        if not new:
            print("inzwischen schon aufgenommen")
            return 0
        items.extend(new)
        items.sort(key=lambda x: x["published"], reverse=True)
        since = (datetime.fromisoformat(date) - timedelta(days=1)).strftime("%Y-%m-%d")
        try:
            print("Gruppen:", p.cluster_items([x for x in items if x["date"] >= since]))
        except Exception as exc:  # noqa: BLE001
            print("Zusammenfuehren fehlgeschlagen:", exc)
        index["count"] = len(items)
        index["updated"] = p.now().isoformat(timespec="seconds")
        p.save_index(index)
        tagesdateien(items, {date, since})
        if "--no-git" not in sys.argv:
            fehler = p.publish(f"Newsletter {name} {date}")
    if fehler:
        print("Veroeffentlichen fehlgeschlagen:", fehler)
        p.notify_once(f"Veroeffentlichen fehlgeschlagen: {fehler}", "push", mail=True)
    print("fertig:", len(new))
    return 0


if __name__ == "__main__":
    sys.exit(main())
