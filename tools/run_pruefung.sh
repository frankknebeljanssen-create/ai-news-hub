#!/bin/bash
# Woechentliche Pruefung (modellpruefung oder glossarpruefung) ohne Claude-App, aus dem Mac-Dienst.
# Claude bekommt nur die noetigen Werkzeuge: Dateien im Projekt und im Berichtsordner, Websuche, git und Syntaxpruefungen.
NAME="$1"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
PROMPT="$DIR/tools/prompts/$NAME.md"
[ -f "$PROMPT" ] || { echo "Unbekannte Pruefung: $NAME"; exit 1; }
cd "$DIR" || exit 1
echo "=== $(date '+%Y-%m-%d %H:%M') $NAME Start"
claude -p "$(cat "$PROMPT")

Hinweis: Dies ist ein automatischer Lauf ohne Nutzer. Keine Rueckfragen, Entscheidungen selbst treffen und im Bericht festhalten." \
  --no-session-persistence \
  --add-dir "$HOME/Developer/ai-news-hub-berichte" \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Edit" "Write" "Glob" "Grep" "WebSearch" "WebFetch" \
    "Bash(git add:*)" "Bash(git commit:*)" "Bash(git pull:*)" "Bash(git push:*)" "Bash(git status:*)" "Bash(git diff:*)" \
    "Bash(cd:*)" "Bash(python3 -c:*)" "Bash(node --check:*)" "Bash(date:*)" \
  < /dev/null
RC=$?
echo "=== $(date '+%Y-%m-%d %H:%M') $NAME Ende (Exit $RC)"
if [ $RC -ne 0 ]; then
  .venv/bin/python -c "import sys; sys.path.insert(0,'tools'); import send_tagesmail as s; s.fehlermail('Die $NAME ist fehlgeschlagen (Exit $RC). Siehe ~/Library/Logs/ai-news-pruefung.log', s.password())"
fi
exit $RC
