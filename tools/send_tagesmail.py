#!/usr/bin/env python3
"""Verschickt die Tagesmail direkt per Gmail-SMTP (ohne Claude-App).

Aufruf aus dem Mac-Dienst (launchd) werktags nach dem Mittagslauf. Das Gmail-App-Passwort liegt im
macOS-Schluesselbund (Dienst kinews-gmail-app-password), die Empfaenger in ~/Developer/ai-news-hub-berichte.
Ist die Kuratierung nicht aktuell oder das Senden scheitert, geht stattdessen eine Fehlermail an den Absender.
"""
import argparse
import datetime as dt
import json
import smtplib
import subprocess
import sys
import tempfile
from email.message import EmailMessage
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
BERICHTE = Path.home() / "Developer" / "ai-news-hub-berichte"
ABSENDER = "frankknebeljanssen@gmail.com"
TESTADRESSE = "frank.knebeljanssen@aiti.ai"
KEYCHAIN = "kinews-gmail-app-password"
TZ = ZoneInfo("Europe/Berlin")


def log(text: str) -> None:
    BERICHTE.mkdir(parents=True, exist_ok=True)
    with (BERICHTE / "tagesmail-log.md").open("a", encoding="utf-8") as f:
        f.write(text + "\n")


def password() -> str:
    r = subprocess.run(["/usr/bin/security", "find-generic-password", "-s", KEYCHAIN, "-w"], capture_output=True, text=True)
    return r.stdout.strip()


def recipients() -> list:
    f = BERICHTE / "tagesmail-empfaenger.txt"
    if not f.exists():
        return []
    return [z.strip() for z in f.read_text(encoding="utf-8").splitlines() if z.strip() and not z.startswith("#")]


def send(msg: EmailMessage, pw: str) -> None:
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as s:
        s.login(ABSENDER, pw)
        s.send_message(msg)


def fehlermail(grund: str, pw: str, betreff: str = "KI News: Tagesmail NICHT gesendet") -> None:
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = ABSENDER, TESTADRESSE, betreff
    msg.set_content(f"Die Tagesmail wurde heute nicht verschickt.\n\nGrund: {grund}\n\nSiehe ~/Library/Logs/ai-news-hub.log")
    try:
        send(msg, pw)
    except Exception as exc:  # noqa: BLE001
        log(f"FEHLER {dt.datetime.now(TZ):%Y-%m-%d %H:%M}: Fehlermail nicht sendbar: {exc}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--test", action="store_true", help="nur an den Absender senden")
    ap.add_argument("--force", action="store_true", help="auch am Samstag / ohne Aktualitaetspruefung")
    ap.add_argument("--wochenende", action="store_true", help="Wochenendausgabe erzwingen (Test)")
    args = ap.parse_args()
    now = dt.datetime.now(TZ)
    pw = password()
    if not pw:
        print("Kein App-Passwort im Schluesselbund", file=sys.stderr)
        return 2
    if not args.force and now.weekday() == 5:  # Samstag keine Mail, Sonntag bringt Samstag und Sonntag zusammen
        return 0
    marker = BERICHTE / ".tagesmail-gesendet"
    if not args.force and not args.test and marker.exists() and marker.read_text().strip() == now.strftime("%Y-%m-%d"):
        return 0
    if not args.force and now.hour < 12:
        return 0
    state = json.loads((ROOT / "data" / "state.json").read_text(encoding="utf-8"))
    last = dt.datetime.fromisoformat(state.get("last_success", "2000-01-01T00:00:00+00:00")).astimezone(TZ)
    if not args.force and not (last.date() == now.date() and last.hour >= 12):
        if now.hour >= 14:  # Mittagslauf hatte Zeit, dann melden statt weiter warten
            fehlermail(f"Die Kuratierung ist nicht aktuell (letzter Erfolg {last:%d.%m. %H:%M}). Vermutlich ist die Claude-Anmeldung abgelaufen.", pw)
            log(f"FEHLER {now:%Y-%m-%d %H:%M}: Daten nicht aktuell, Fehlermail gesendet")
            marker.write_text(now.strftime("%Y-%m-%d"))
        return 1
    out = Path(tempfile.mkdtemp(prefix="kinews-digest-"))
    gesendet_vorher = "gesendet" in (BERICHTE / "tagesmail-log.md").read_text(encoding="utf-8") if (BERICHTE / "tagesmail-log.md").exists() else False
    cmd = [sys.executable, str(ROOT / "tools" / "make_digest.py"), "--out", str(out)] + (["--ohne-anschreiben"] if gesendet_vorher else []) + (["--wochenende", "--date", now.strftime("%Y-%m-%d")] if now.weekday() == 6 or args.wochenende else [])
    r = subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT)
    if r.returncode != 0:
        fehlermail("Die Mail konnte nicht erzeugt werden: " + r.stderr.strip()[-300:], pw)
        return 1
    datum = json.loads(next(out.glob("digest-*.json")).read_text(encoding="utf-8"))
    html = next(out.glob("digest-*.html")).read_text(encoding="utf-8")
    txt = next(out.glob("digest-*.txt")).read_text(encoding="utf-8")
    if len(html.encode("utf-8")) > 140000:
        r = subprocess.run(cmd + ["--probe"], capture_output=True, text=True, cwd=ROOT)
        html = next(out.glob("digest-*.html")).read_text(encoding="utf-8")
    to = [TESTADRESSE] if args.test else recipients()
    if not to:
        fehlermail("Empfaengerliste leer oder fehlt", pw)
        return 1
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = ABSENDER, ", ".join(to), datum["subject"]
    msg.set_content("\n".join(txt.splitlines()[:15]))
    msg.add_alternative(html, subtype="html")
    try:
        send(msg, pw)
    except Exception as exc:  # noqa: BLE001
        fehlermail(f"Senden fehlgeschlagen: {exc}", pw)
        log(f"FEHLER {now:%Y-%m-%d %H:%M}: Senden fehlgeschlagen: {exc}")
        return 1
    if not args.test:
        marker.write_text(now.strftime("%Y-%m-%d"))
        log(f"gesendet {now:%Y-%m-%d %H:%M} an {len(to)} Empfaenger, Betreff {datum['subject']}, Meldungen {datum['count']} (Mac-Dienst)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
