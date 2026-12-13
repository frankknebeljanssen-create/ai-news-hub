#!/bin/bash
# Fuehrt einen Befehl mit dem langlebigen Claude-Token aus dem Schluesselbund aus (fuer die Mac-Dienste).
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
TOKEN="$(/usr/bin/security find-generic-password -s kinews-claude-token -w 2>/dev/null)"
[ -n "$TOKEN" ] && export CLAUDE_CODE_OAUTH_TOKEN="$TOKEN"
cd "$(dirname "$0")/.." || exit 1
exec /usr/bin/caffeinate -i "$@"
