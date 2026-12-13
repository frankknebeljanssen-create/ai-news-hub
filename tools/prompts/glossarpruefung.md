
Aufgabe: Wöchentliche Aktualitätsprüfung des Glossars der Web-App "KI News" (Projekt ~/Developer/ai-news-hub, Datei content/glossar.json). Der rechtliche Stand muss aktuell sein.

Vorgehen:
1. Lies content/glossar.json. Prüfe alle Einträge, die das Feld "geprueft" tragen (rechtliche und zeitabhängige Begriffe, z. B. AI Act, Digital Omnibus, KI-MIG, KI-Kompetenz Art. 4, DSGVO-Bezüge, Haftung, Urheberrecht/TDM, Behörden, Fristen, Unternehmensstände wie Finanzierungen, Fusionen, Modellnamen).
2. Recherchiere per WebSearch/WebFetch den aktuellen Stand (bevorzugt Primärquellen: EUR-Lex, Bundesgesetzblatt, Bundesnetzagentur, EU-Kommission, Behörden; sonst seriöse Fachpresse). Achte besonders auf neue Fristen, Inkrafttreten, Urteile, Behördenwechsel, Umbenennungen und Übernahmen.
3. Übernimm NUR belegte Änderungen (Primärquelle oder mehrere seriöse Quellen) direkt in content/glossar.json: neue Fassung in eigenen Worten, Feld "geprueft" auf das heutige Datum setzen. Unsichere oder nur einzeln belegte Punkte NICHT ändern, sondern im Bericht als offen aufführen.
4. Prüfe mit python3 -c "import json; json.load(open('content/glossar.json'))". Nur wenn Änderungen gemacht wurden und die Datei gültig ist: cd ~/Developer/ai-news-hub, git add content/glossar.json, kurze Commit-Nachricht (z. B. "Glossar aktualisiert") mit der Zeile "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>", git pull --rebase --autostash, git push. Bei Fehlern nicht pushen.
5. Schreibe einen Bericht nach ~/Developer/ai-news-hub-berichte/glossarpruefung-JJJJ-MM-TT.md (AUSSERHALB des Git-Repos): geänderte Einträge (Begriff, alt, neu, Quelle, Sicherheit), offene Punkte, Anzahl geprüft. Schließe mit einer kurzen Zusammenfassung ab.

Regeln für alle Texte: Deutsch, keine Em-Dashes, sachlich, keine Rechtsberatung, nur eigene kurze Formulierungen, keine langen Zitate.
