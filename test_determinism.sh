#!/bin/sh
# Determinism check for the BTC Scalp Race entry: grade the bot twice on
# the frozen dev window with the kit's local grader and require the two
# action logs to be byte-identical (same action_log_sha256).
#
# The kit lives next to this repo in the build workspace; pass its path as
# KIT=... if it is elsewhere.
set -e
cd "$(dirname "$0")"

KIT="${KIT:-../btc-race-4h-20261129-1500-kit}"
if [ ! -f "$KIT/cli/makefun.mjs" ]; then
  echo "kit not found at $KIT (set KIT=... to the kit directory)" >&2
  exit 1
fi

grade_once() {
  out="$1"
  rm -rf "$out"
  node "$KIT/cli/makefun.mjs" grade-local --kit "$KIT" --bot "$PWD" \
    --driver process --save "$out" --json 2>/dev/null | \
    python3 -c "import json,sys; d=json.load(sys.stdin); m=d['result']['performance']['metrics']; print('net \$', round(int(m['net_pnl_quote_units'])/1e6,4), 'trades', m['trades'], 'dd', round(float(m['max_drawdown']),4)); print(d['result']['action_log_sha256'])"
}

echo "== grade run 1 =="
SHA_A="$(grade_once /tmp/btc-race-det-a)"
echo "$SHA_A"
echo "== grade run 2 =="
SHA_B="$(grade_once /tmp/btc-race-det-b)"
echo "$SHA_B"

LOG_A="$(printf '%s' "$SHA_A" | tail -n 1)"
LOG_B="$(printf '%s' "$SHA_B" | tail -n 1)"
if [ "$LOG_A" != "$LOG_B" ]; then
  echo "MISMATCH: $LOG_A != $LOG_B" >&2
  exit 1
fi
echo "action logs are byte-identical: $LOG_A"
echo "ALL CHECKS PASSED"
