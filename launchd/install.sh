#!/bin/bash
# Installiert (oder aktualisiert) alle launchd-Jobs von KI News aus den Vorlagen in diesem Ordner.
#   launchd/install.sh                 alle Jobs
#   launchd/install.sh mail newsletter nur diese Jobs (hub, mail, newsletter, modellpruefung, glossarpruefung)
#   launchd/install.sh --uninstall     alle Jobs entfernen (auch mit Namen kombinierbar)
set -e
REPO="$(cd "$(dirname "$0")/.." && pwd)"
DOMAIN="gui/$(id -u)"
ALLE="hub mail newsletter modellpruefung glossarpruefung"

UNINSTALL=0
JOBS=""
for a in "$@"; do
  case "$a" in
    --uninstall) UNINSTALL=1 ;;
    hub|mail|newsletter|modellpruefung|glossarpruefung) JOBS="$JOBS $a" ;;
    *) echo "Unbekannt: $a"; exit 1 ;;
  esac
done
[ -n "$JOBS" ] || JOBS="$ALLE"

for JOB in $JOBS; do
  LABEL="com.frank.ai-news-$JOB"
  DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  if [ "$UNINSTALL" = 1 ]; then
    rm -f "$DEST"
    echo "Entfernt: $LABEL"
    continue
  fi
  sed -e "s#__REPO__#$REPO#g" -e "s#__HOME__#$HOME#g" "$REPO/launchd/$LABEL.plist.template" > "$DEST"
  plutil -lint "$DEST" >/dev/null
  launchctl bootstrap "$DOMAIN" "$DEST"
  echo "Installiert: $DEST"
  launchctl print "$DOMAIN/$LABEL" | grep -E 'state|run interval|runs' | head -3
done
