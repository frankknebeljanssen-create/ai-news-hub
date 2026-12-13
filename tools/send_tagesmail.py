#!/usr/bin/env python3
"""Verschickt die Tagesmail direkt per Gmail-SMTP (ohne Claude-App).

Aufruf aus dem Mac-Dienst (launchd) alle 20 Minuten. Gesendet wird hoechstens einmal pro Tag (nicht samstags,
sonntags kommt die Wochenendausgabe), ab 12 Uhr und bis 18 Uhr, sobald der Mittagslauf der Pipeline erfolgreich war.
Das Gmail-App-Passwort liegt im macOS-Schluesselbund, die Empfaenger in ~/Developer/ai-news-hub-berichte.
Ist die Kuratierung um 14 Uhr noch nicht aktuell, das Senden gescheitert oder ein Tag verpasst worden (Mac aus),
geht hoechstens einmal pro Tag eine Fehlermail an den Absender.

Merker (Inhalt jeweils ein Datum) in ~/Developer/ai-news-hub-berichte:
  .tagesmail-gesendet     Tagesmail erfolgreich verschickt
  .tagesmail-sendet       Versand begonnen (vor der Uebertragung gesetzt, verhindert Doppelversand nach Verbindungsabbruch)
  .tagesmail-fehler       Fehlermail verschickt
  .tagesmail-verpasst     Hinweis auf einen verpassten Tag verschickt
  .tagesmail-anschreiben  Anschreiben (Begruessung oben) wurde schon einmal mitgeschickt
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import smtplib
import subprocess
import sys
import tempfile
from email.message import EmailMessage
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import keychain  # noqa: E402

BERICHTE = Path.home() / "Developer" / "ai-news-hub-berichte"
STATE = ROOT / "data" / "state.json"
ABSENDER = "frankknebeljanssen@gmail.com"
TESTADRESSE = "frank.knebeljanssen@aiti.ai"
TZ = ZoneInfo("Europe/Berlin")
BETREFF_FEHLER = "KI News: Tagesmail NICHT gesendet"
AB, FEHLER_AB, BIS = 12, 14, 18  # frueheste Sendezeit, Fehlermail bei veralteten Daten, spaeteste Sendezeit

M_GESENDET, M_SENDET, M_FEHLER, M_VERPASST, M_ANSCHREIBEN = (
    ".tagesmail-gesendet", ".tagesmail-sendet", ".tagesmail-fehler", ".tagesmail-verpasst", ".tagesmail-anschreiben")
# Fehler, nach denen der Server die Mail sicher nicht angenommen hat
NICHT_ANGENOMMEN = (smtplib.SMTPRecipientsRefused, smtplib.SMTPSenderRefused, smtplib.SMTPDataError)


def log(text: str) -> None:
    print(text)
    BERICHTE.mkdir(parents=True, exist_ok=True)
    with (BERICHTE / "tagesmail-log.md").open("a", encoding="utf-8") as f:
        f.write(text + "\n")


def lies(name: str) -> str | None:
    try:
        return (BERICHTE / name).read_text(encoding="utf-8").strip() or None
    except FileNotFoundError:
        return None


def setze(name: str, wert: str) -> None:
    """Merker atomar schreiben."""
    BERICHTE.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f"{name}.", suffix=".tmp", dir=str(BERICHTE))
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(wert)
    os.replace(tmp, BERICHTE / name)


def entferne(name: str) -> None:
    try:
        (BERICHTE / name).unlink()
    except FileNotFoundError:
        pass


def password() -> str:
    return keychain.gmail_passwort()


def recipients() -> list:
    f = BERICHTE / "tagesmail-empfaenger.txt"
    if not f.exists():
        return []
    return [z.strip() for z in f.read_text(encoding="utf-8").splitlines() if z.strip() and not z.startswith("#")]


def send(msg: EmailMessage, pw: str, vor_daten=None) -> dict:
    """Sendet per Gmail-SMTP. vor_daten() wird nach der Anmeldung und direkt vor der Uebertragung aufgerufen.

    Liefert die vom Server abgelehnten Empfaenger (leer, wenn alle angenommen wurden)."""
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as s:
        s.login(ABSENDER, pw)
        if vor_daten:
            vor_daten()
        return s.send_message(msg)


def fehlermail(grund: str, pw: str, betreff: str = BETREFF_FEHLER, einleitung: str | None = None) -> bool:
    """Fehlermail an den Absender (auch von Pipeline und Pruefungen genutzt). Liefert True, wenn sie verschickt wurde."""
    if einleitung is None:
        einleitung = "Die Tagesmail wurde heute nicht verschickt." if betreff == BETREFF_FEHLER else "Automatische Meldung von KI News."
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = ABSENDER, TESTADRESSE, betreff
    msg.set_content(f"{einleitung}\n\nGrund: {grund}\n\nSiehe ~/Library/Logs/ai-news-hub.log und ~/Library/Logs/ai-news-mail.log")
    try:
        send(msg, pw)
        return True
    except Exception as exc:  # noqa: BLE001
        log(f"FEHLER {dt.datetime.now(TZ):%Y-%m-%d %H:%M}: Fehlermail nicht sendbar: {exc}")
        return False


def fehler_einmal(grund: str, pw: str, now: dt.datetime, **kw) -> None:
    """Fehlermail hoechstens einmal pro Tag."""
    heute = now.strftime("%Y-%m-%d")
    if lies(M_FEHLER) == heute:
        print(f"FEHLER {now:%Y-%m-%d %H:%M}: {grund} (Fehlermail heute schon verschickt)")
        return
    if fehlermail(grund, pw, **kw):
        setze(M_FEHLER, heute)
    log(f"FEHLER {now:%Y-%m-%d %H:%M}: {grund}")


def letzter_erfolg() -> dt.datetime | None:
    """Zeitpunkt des letzten erfolgreichen Pipeline-Laufs (Start), None wenn unbekannt."""
    try:
        state = json.loads(STATE.read_text(encoding="utf-8"))
        ls = state.get("last_success")
        return dt.datetime.fromisoformat(ls).astimezone(TZ) if ls else None
    except (OSError, ValueError, TypeError, AttributeError):
        return None


def aktuell(now: dt.datetime, last: dt.datetime | None) -> bool:
    return last is not None and last.date() == now.date() and last.hour >= AB


def vorheriger_mailtag(d: dt.date) -> dt.date:
    """Letzter Tag vor d, an dem eine Tagesmail faellig war (samstags gibt es keine)."""
    x = d - dt.timedelta(days=1)
    while x.weekday() == 5:
        x -= dt.timedelta(days=1)
    return x


def pruefe_verpasst(now: dt.datetime, pw: str) -> None:
    """Hinweis, wenn am letzten faelligen Tag keine Tagesmail rausging und es dazu auch keine Fehlermail gab (z. B. Mac aus)."""
    gesendet = lies(M_GESENDET)
    if not gesendet:
        return  # noch nie gesendet: nichts zu vergleichen
    soll = vorheriger_mailtag(now.date()).isoformat()
    if gesendet >= soll or lies(M_FEHLER) == soll or lies(M_VERPASST) == soll:
        return
    grund = (f"Am {soll} ging keine Tagesmail raus (zuletzt gesendet am {gesendet}). "
             "Vermutlich war der Mac aus oder im Ruhezustand. Bei Bedarf manuell nachsenden.")
    if fehlermail(grund, pw, betreff="KI News: Tagesmail verpasst", einleitung="Eine Tagesmail wurde nicht verschickt."):
        setze(M_VERPASST, soll)
    log(f"FEHLER {now:%Y-%m-%d %H:%M}: {grund}")


def anschreiben_schon_gesendet() -> bool:
    if lies(M_ANSCHREIBEN):
        return True
    # Umstellung: frueher stand das nur im Log
    lg = BERICHTE / "tagesmail-log.md"
    if lg.exists() and "gesendet" in lg.read_text(encoding="utf-8"):
        setze(M_ANSCHREIBEN, "vor Umstellung")
        return True
    return False


def baue(now: dt.datetime, out: Path, mit_anschreiben: bool, wochenende: bool) -> tuple[dict, str, str] | str:
    """Erzeugt die Mail mit make_digest. Liefert (Kopfdaten, HTML, Text) oder eine Fehlerbeschreibung."""
    cmd = [sys.executable, str(ROOT / "tools" / "make_digest.py"), "--out", str(out), "--date", now.strftime("%Y-%m-%d")]
    cmd += ([] if mit_anschreiben else ["--ohne-anschreiben"]) + (["--wochenende"] if wochenende else [])
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT, timeout=300)
    except subprocess.TimeoutExpired:
        return "Die Mail konnte nicht erzeugt werden: Zeitlimit"
    if r.returncode != 0:
        return "Die Mail konnte nicht erzeugt werden: " + r.stderr.strip()[-300:]
    kopf = json.loads(next(out.glob("digest-*.json")).read_text(encoding="utf-8"))
    html = next(out.glob("digest-*.html")).read_text(encoding="utf-8")
    txt = next(out.glob("digest-*.txt")).read_text(encoding="utf-8")
    if len(html.encode("utf-8")) > 140000:  # Gmail kuerzt grosse Mails: gekuerzte Fassung
        try:
            r2 = subprocess.run(cmd + ["--probe"], capture_output=True, text=True, cwd=ROOT, timeout=300)
            ok = r2.returncode == 0
        except subprocess.TimeoutExpired:
            ok = False
        if ok:
            html = next(out.glob("digest-*.html")).read_text(encoding="utf-8")
        else:
            log(f"WARNUNG {now:%Y-%m-%d %H:%M}: gekuerzte Fassung nicht erzeugbar, sende die volle Fassung")
    return kopf, html, txt


def main(argv: list[str] | None = None, now: dt.datetime | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--test", action="store_true", help="nur an den Absender senden")
    ap.add_argument("--force", action="store_true", help="auch am Samstag, ausserhalb der Sendezeit und ohne Aktualitaetspruefung")
    ap.add_argument("--wochenende", action="store_true", help="Wochenendausgabe erzwingen (Test)")
    args = ap.parse_args(argv)
    now = now or dt.datetime.now(TZ)
    heute = now.strftime("%Y-%m-%d")
    pw = password()
    if not pw:
        print("Kein App-Passwort im Schluesselbund", file=sys.stderr)
        return 2
    echt = not args.test
    if echt:
        pruefe_verpasst(now, pw)
    if not args.force and now.weekday() == 5:  # Samstag keine Mail, Sonntag bringt Samstag und Sonntag zusammen
        return 0
    if echt and not args.force and lies(M_GESENDET) == heute:
        return 0
    if echt and not args.force and lies(M_SENDET) == heute:
        fehler_einmal("Beim letzten Versuch brach die Verbindung waehrend der Uebertragung ab. Ob die Tagesmail angekommen ist, "
                      "ist unklar, deshalb wird nicht automatisch erneut gesendet. Erneut senden: tools/send_tagesmail.py --force", pw, now)
        return 1
    if not args.force and now.hour < AB:
        return 0
    if not args.force:
        last = letzter_erfolg()
        if now.hour >= BIS and echt:
            fehler_einmal(f"Bis {BIS} Uhr lagen keine aktuellen Daten vor oder das Senden gelang nicht "
                          f"(letzter Erfolg der Kuratierung {last:%d.%m. %H:%M})." if last else
                          f"Bis {BIS} Uhr lagen keine aktuellen Daten vor (letzter Erfolg unbekannt).", pw, now)
            return 1
        if not aktuell(now, last):
            if now.hour >= FEHLER_AB:  # Mittagslauf hatte Zeit: melden, bis 18 Uhr wird trotzdem weiter versucht
                stand = f"{last:%d.%m. %H:%M}" if last else "unbekannt"
                fehler_einmal(f"Die Kuratierung ist nicht aktuell (letzter Erfolg {stand}). Vermutlich ist die Claude-Anmeldung abgelaufen "
                              f"oder der Mac schlief. Werden die Daten bis {BIS} Uhr aktuell, geht die Tagesmail noch raus.", pw, now)
            return 1
    to = [TESTADRESSE] if args.test else recipients()
    if not to:
        fehler_einmal("Empfaengerliste leer oder fehlt", pw, now)
        return 1
    mit_anschreiben = not anschreiben_schon_gesendet()
    with tempfile.TemporaryDirectory(prefix="kinews-digest-") as tmp:
        res = baue(now, Path(tmp), mit_anschreiben, now.weekday() == 6 or args.wochenende)
    if isinstance(res, str):
        fehler_einmal(res, pw, now)
        return 1
    kopf, html, txt = res
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = ABSENDER, ", ".join(to), kopf["subject"]  # Empfaenger bewusst sichtbar (Entscheidung des Betreibers)
    msg.set_content("\n".join(txt.splitlines()[:15]))
    msg.add_alternative(html, subtype="html")
    phase = {"daten": False}

    def vor_daten():
        phase["daten"] = True
        if echt:
            setze(M_SENDET, heute)

    try:
        abgelehnt = send(msg, pw, vor_daten)
    except Exception as exc:  # noqa: BLE001
        if not phase["daten"] or isinstance(exc, NICHT_ANGENOMMEN):
            if echt:
                entferne(M_SENDET)  # sicher nicht verschickt: der naechste Lauf darf es erneut versuchen
            fehler_einmal(f"Senden fehlgeschlagen: {exc}", pw, now)
        else:
            fehler_einmal(f"Verbindung brach waehrend der Uebertragung ab ({exc}). Ob die Tagesmail angekommen ist, ist unklar, "
                          "deshalb wird nicht automatisch erneut gesendet. Erneut senden: tools/send_tagesmail.py --force", pw, now)
        return 1
    if echt:
        setze(M_GESENDET, heute)
        entferne(M_SENDET)
        if mit_anschreiben:
            setze(M_ANSCHREIBEN, heute)
        hinweis = f", abgelehnt: {', '.join(abgelehnt)}" if abgelehnt else ""
        log(f"gesendet {now:%Y-%m-%d %H:%M} an {len(to)} Empfaenger, Betreff {kopf['subject']}, Meldungen {kopf['count']} (Mac-Dienst){hinweis}")
    else:
        print(f"Testmail gesendet an {TESTADRESSE}: {kopf['subject']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
