#!/usr/bin/env python3
"""Wartung des Datenbestands: einmalige Nachtraege (Backfills) und Neuaufbau der App-Dateien.

Aufruf:  python3 tools/maintenance.py --backfill {kurios,praxis,cluster,werbung,aiti,aititag,paywall,kontext} [--no-git]
         python3 tools/maintenance.py --app-daten [--no-git]   (recent.json und Archiv-Monatsdateien aus index.json neu erzeugen, ohne KI)
Alle Schritte laufen unter der gemeinsamen Datensperre, danach wird veroeffentlicht (ausser mit --no-git).
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import pipeline as p  # noqa: E402

KURIOS_PROMPT = """Du bist Redakteur eines deutschsprachigen KI-Newsletters und suchst nach Meldungen für die Box "Kurios und krass".
Markiere NUR Meldungen, die wirklich kurios, skurril, verblüffend, extrem oder ein krasser Fall sind
(z. B. absurder KI-Fehler, ungewöhnliche Anwendung, spektakulärer Rechtsfall, schockierende Zahl, bizarre Geschichte).
Normale Produkt-, Business- oder Politiknews gehören nicht dazu. Höchstens etwa jede zehnte Meldung.
Zu jeder markierten Meldung: "kurios" = ein kurzer Satz (max. 90 Zeichen) auf Deutsch, warum es krass oder kurios ist,
mit echten Umlauten, ohne Gedankenstriche. Antworte NUR mit einem JSON-Array [{{"id":"..","kurios":".."}}], bei keiner Markierung [].

MELDUNGEN:
{items}
"""


PRAXIS_PROMPT = """Du bist Redakteur eines deutschsprachigen KI-Newsletters. Markiere Meldungen, die Praxistipps oder Tools sind:
Anleitungen, Tutorials, Workflows, Prompt-Tipps, konkrete Tool-Empfehlungen oder Tool-Vergleiche, die Leser direkt anwenden können.
Reine Ankündigungen, Unternehmensnews, Politik und Meinungen sind keine Praxistipps.
Antworte NUR mit einem JSON-Array der markierten Meldungen: [{{"id":".."}}], bei keiner Markierung [].

MELDUNGEN:
{items}
"""


def backfill(flag: str) -> int:
    """Einmalig: bestehende Artikel nachtraeglich pruefen (flag: kurios oder praxis), Tagesdateien werden mitgezogen."""
    prompt = KURIOS_PROMPT if flag == "kurios" else PRAXIS_PROMPT
    index = p.read_json(p.INDEX, {"items": []})
    items = index["items"]
    for i in range(0, len(items), 40):
        chunk = items[i:i + 40]
        txt = "\n".join(f'{x["id"]} | {x["thema"]} | {x["headline"]}: {x["summary"]}' for x in chunk)
        ids = {x["id"] for x in chunk}
        try:
            res = p.claude_json(prompt.format(items=txt))
        except Exception as exc:
            p.log.error("Backfill Batch fehlgeschlagen: %s", exc)
            return 1
        marks = {}
        for r in res if isinstance(res, list) else []:
            if isinstance(r, dict) and r.get("id") in ids:
                if flag == "kurios" and isinstance(r.get("kurios"), str) and r["kurios"].strip():
                    marks[r["id"]] = p.no_dashes(r["kurios"])[:120]
                elif flag == "praxis":
                    marks[r["id"]] = True
        for x in chunk:
            if x["id"] in marks:
                x[flag] = marks[x["id"]]
            else:
                x.pop(flag, None)
        p.log.info("Backfill %s %d/%d, %d markiert", flag, min(i + 40, len(items)), len(items), len(marks))
    p.save_index(index)
    p.sync_day_files(items)
    p.log.info("Backfill fertig: %d Artikel mit %s", sum(1 for x in items if x.get(flag)), flag)
    return 0


def backfill_paywall() -> int:
    """Einmalig und ohne KI: Merkmal paywall fuer Meldungen und Zusatzquellen setzen (Quelle oder Markierung im Artikel)."""
    index = p.read_json(p.INDEX, {"items": []})
    flag_by_url = {}
    for x in index["items"]:
        x.pop("paywall", None)
        if p.paywall_item(x):
            x["paywall"] = True
        flag_by_url[x["url"]] = bool(x.get("paywall"))
    for x in index["items"]:
        for a in x.get("also", []):
            a.pop("paywall", None)
            if flag_by_url.get(a["url"]) or p.is_paywall(a["source"]) or p.PAYWALL_MARKER.search(a["url"]):
                a["paywall"] = True
    p.save_index(index)
    p.sync_day_files(index["items"])
    p.log.info("Bezahlschranke markiert: %d Meldungen", sum(1 for x in index["items"] if x.get("paywall")))
    return 0


def backfill_kontext() -> int:
    """Einmalig: Hintergrundtexte fuer aktuelle Meldungen aus freien Quellen erzeugen."""
    index = p.read_json(p.INDEX, {"items": []})
    p.make_kontext(p.kontext_candidates(index["items"]), limit=80)
    p.save_index(index)
    p.sync_day_files(index["items"])
    return 0


def backfill_cluster() -> int:
    """Mehrfachmeldungen im gesamten Bestand neu zusammenfuehren."""
    index = p.read_json(p.INDEX, {"items": []})
    try:
        n = p.cluster_items(index["items"])
    except Exception as exc:
        p.log.error("Zusammenfuehren fehlgeschlagen: %s", exc)
        return 1
    if n < 0:
        p.log.error("Zusammenfuehren: keine brauchbare Antwort, Daten unveraendert")
        return 1
    p.save_index(index)
    p.sync_day_files(index["items"])
    p.log.info("Zusammenfuehren fertig: %d Gruppen, %d Nebenmeldungen", n, sum(1 for x in index["items"] if x.get("dup_of")))
    return 0


WERBUNG_PROMPT = """Du prüfst Meldungen eines deutschsprachigen KI-Newsletters auf Werbung.
Werbung sind: Anzeigen, Advertorials, gesponserte Inhalte, Bewerbung eigener Produkte, Webinare, Seminare, Kurse, Events oder Newsletter eines Anbieters
(Anmeldeaufruf, Rabatt, "jetzt buchen", "kostenlos anmelden"), Gewinnspiele. Neutrale Berichterstattung ÜBER Produkte, Studien oder Kursangebote ist keine Werbung.
Gib nur die eindeutig werblichen Meldungen zurück. Antworte NUR mit einem JSON-Array [{{"id":".."}}], bei keiner Werbung [].

MELDUNGEN:
{items}
"""

AITI_PROMPT = """Du ordnest Meldungen eines deutschsprachigen KI-Newsletters der Rubrik "KI & Lernen" zu. Die Rubrik betrifft ein KI-Weiterbildungsinstitut.
In die Rubrik gehört alles zu: Weiterbildung, Schulung, Fortbildung, Kursen, Zertifikaten, KI-Kompetenz (auch Pflichten, z. B. nach dem AI Act),
Bildungsanbietern, Hochschulen und Lernen mit KI, Förderung von Weiterbildung (z. B. AZAV, Bildungsgutschein), Qualifizierung von Beschäftigten,
Studien zu KI-Kompetenzen und alles, was ein KI-Weiterbildungsinstitut direkt betrifft. Gib nur Meldungen zurück, die eindeutig dazugehören.
Antworte NUR mit einem JSON-Array [{{"id":".."}}], sonst [].

MELDUNGEN:
{items}
"""


AITITAG_PROMPT = """Du markierst Meldungen eines deutschsprachigen KI-Newsletters, die für ein KI-Weiterbildungsinstitut (AITI) interessant sind.
Dazu gehören: Weiterbildung, Schulung, Fortbildung, Kurse, Zertifikate, KI-Kompetenz (auch Pflichten, z. B. nach dem AI Act), Bildungs- und Weiterbildungsmarkt,
Hochschulen und Lernen mit KI, Förderung (AZAV, Bildungsgutschein), Qualifizierungsbedarf und Fachkräftemangel in Unternehmen durch KI, Lernplattformen,
Anbieter und Wettbewerber von KI-Schulungen sowie Regulierung, die Schulungsbedarf auslöst. Markiere auch Meldungen, die Qualifizierungs- oder Schulungsbedarf klar erkennen lassen (z. B. Berufe und Stellenabbau durch KI mit Folgen für Beschäftigte,
KI-Nutzung in Schulen und Hochschulen). Reine Technik-, Modell-, Produkt-, Business- und Sicherheitsmeldungen ohne diesen Bezug nicht markieren.
Antworte NUR mit einem JSON-Array [{{"id":".."}}], sonst [].

MELDUNGEN:
{items}
"""


def _ask_ids(prompt: str, items: list[dict]) -> set[str]:
    found: set[str] = set()
    for i in range(0, len(items), 40):
        chunk = items[i:i + 40]
        txt = "\n".join(f'{x["id"]} | {x["thema"]} | {x["headline"]}: {x["summary"]}' for x in chunk)
        ids = {x["id"] for x in chunk}
        res = p.claude_json(prompt.format(items=txt))
        found |= {r["id"] for r in res if isinstance(r, dict) and r.get("id") in ids}
        p.log.info("Pruefung %d/%d, %d Treffer bisher", min(i + 40, len(items)), len(items), len(found))
    return found


def _day_files():
    return sorted(p.DATA.glob("20??/??/20??-??-??.json"))


def backfill_werbung() -> int:
    """Einmalig: Werbung aus dem Bestand entfernen (Index, Tagesdateien, Ueberblick), URLs werden nicht erneut aufgenommen."""
    index = p.read_json(p.INDEX, {"items": []})
    state = p.read_json(p.STATE, {"skipped": {}})
    try:
        ads = _ask_ids(WERBUNG_PROMPT, index["items"])
    except Exception as exc:
        p.log.error("Werbepruefung fehlgeschlagen: %s", exc)
        return 1
    removed = [x for x in index["items"] if x["id"] in ads]
    for x in removed:
        p.log.info("Entfernt: [%s] %s", x["source"], x["headline"][:90])
        state.setdefault("skipped", {})[p.norm_url(x["url"])] = p.now().strftime("%Y-%m-%d")
    urls = {p.norm_url(x["url"]) for x in removed}
    keep = [x for x in index["items"] if x["id"] not in ads]
    for x in keep:
        if x.get("dup_of") in ads:
            x.pop("dup_of")
        if x.get("also"):
            x["also"] = [a for a in x["also"] if p.norm_url(a["url"]) not in urls]
            if not x["also"]:
                x.pop("also")
    index["items"], index["count"] = keep, len(keep)
    p.save_index(index)
    p.write_json(p.STATE, state)
    for path in _day_files():
        day = p.read_json(path, None)
        if not day:
            continue
        d = day["date"]
        day["items"] = sorted([x for x in keep if x["date"] == d], key=lambda x: (-x["relevanz"], x["published"]))
        day["overview"] = [o for o in day.get("overview", []) if o["id"] not in ads]
        p.write_json(path, day)
    p.log.info("Werbung entfernt: %d Meldungen", len(removed))
    return 0


def backfill_aiti() -> int:
    """Einmalig: Rubrik "Weiterbildung DE" bzw. "AITI" wird "KI & Lernen", weitere passende Meldungen werden dorthin verschoben."""
    index = p.read_json(p.INDEX, {"items": []})
    items = index["items"]
    renamed = 0
    for x in items:
        if x["thema"] == "Weiterbildung DE":
            x["thema"] = "KI & Lernen"
            renamed += 1
    try:
        moved = _ask_ids(AITI_PROMPT, [x for x in items if x["thema"] != "KI & Lernen"])
    except Exception as exc:
        p.log.error("Zuordnung KI & Lernen fehlgeschlagen: %s", exc)
        return 1
    for x in items:
        if x["id"] in moved:
            p.log.info("Nach KI & Lernen: [%s] %s", x["thema"], x["headline"][:90])
            x["thema"] = "KI & Lernen"
    p.save_index(index)
    p.sync_day_files(items)
    p.log.info("KI & Lernen: %d umbenannt, %d verschoben, gesamt %d", renamed, len(moved), sum(1 for x in items if x["thema"] == "KI & Lernen"))
    return 0


def backfill_aititag() -> int:
    """Einmalig: Tag "AITI" fuer alle Meldungen der Rubrik "KI & Lernen" und weitere passende Meldungen setzen."""
    index = p.read_json(p.INDEX, {"items": []})
    items = index["items"]
    try:
        hits = _ask_ids(AITITAG_PROMPT, [x for x in items if x["thema"] != "KI & Lernen"])
    except Exception as exc:
        p.log.error("AITI-Tag fehlgeschlagen: %s", exc)
        return 1
    n = 0
    for x in items:
        if x["thema"] == "KI & Lernen" or x["id"] in hits:
            x["tags"] = p.with_aiti(list(x.get("tags", [])), True)
            n += 1
            if x["thema"] != "KI & Lernen":
                p.log.info("AITI-Tag: [%s] %s", x["thema"], x["headline"][:90])
    p.save_index(index)
    p.sync_day_files(items)
    p.log.info("AITI-Tag gesetzt: %d Meldungen", n)
    return 0


def app_daten() -> int:
    """recent.json und die Archiv-Monatsdateien aus dem lokalen index.json neu erzeugen (ohne KI)."""
    index = p.read_json(p.INDEX, None)
    if not index or not index.get("items"):
        p.log.error("Kein lokaler Bestand (data/index.json fehlt oder ist leer)")
        return 1
    p.write_app_indexes(index)
    p.log.info("App-Dateien neu erzeugt: %d Meldungen", len(index["items"]))
    return 0


BACKFILLS = {
    "kurios": lambda: backfill("kurios"),
    "praxis": lambda: backfill("praxis"),
    "cluster": backfill_cluster,
    "werbung": backfill_werbung,
    "aiti": backfill_aiti,
    "aititag": backfill_aititag,
    "paywall": backfill_paywall,
    "kontext": backfill_kontext,
}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Wartung des Datenbestands")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--backfill", choices=sorted(BACKFILLS), help="bestehende Meldungen nachtraeglich auf dieses Merkmal pruefen")
    g.add_argument("--app-daten", action="store_true", help="recent.json und Archiv-Monatsdateien neu erzeugen")
    ap.add_argument("--no-git", action="store_true", help="nicht committen und pushen")
    args = ap.parse_args(argv)
    if not p.log.handlers:
        p.setup_logging()
    try:
        with p.data_lock(label="Wartung"):
            if args.app_daten:
                rc, msg = app_daten(), "App-Daten neu erzeugt"
            else:
                rc, msg = BACKFILLS[args.backfill](), f"Markierung {args.backfill} nachgetragen"
            if rc == 0 and not args.no_git:
                fehler = p.publish(msg)
                if fehler:
                    p.log.error("Veroeffentlichen fehlgeschlagen: %s", fehler)
                    return 1
            return rc
    except p.DatenFehler as exc:
        p.log.error("Abbruch: %s", exc)
        return 1


if __name__ == "__main__":
    sys.exit(main())
