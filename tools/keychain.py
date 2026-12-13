"""Zugangsdaten aus dem macOS-Schluesselbund (eine Stelle fuer alle Mac-Dienste).

Im Repository liegen keine Geheimnisse. Das Gmail-App-Passwort steht im Schluesselbund unter dem Dienst
kinews-gmail-app-password und wird von Tagesmail, Fehlermails und Newsletter-Abruf genutzt.
"""
import subprocess

GMAIL_DIENST = "kinews-gmail-app-password"


def passwort(dienst: str) -> str:
    """Liest ein Passwort aus dem Schluesselbund, leerer Text, wenn es fehlt oder der Zugriff scheitert."""
    try:
        r = subprocess.run(["/usr/bin/security", "find-generic-password", "-s", dienst, "-w"],
                           capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return r.stdout.strip() if r.returncode == 0 else ""


def gmail_passwort() -> str:
    return passwort(GMAIL_DIENST)
