#!/bin/sh
set -eu
cd "$(dirname "$0")"
tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT
cxx=${CXX:-c++}
"$cxx" -std=c++17 -Wall -Werror -I stubs inhibited.cpp -o "$tmpdir/inhibited"
"$tmpdir/inhibited"
if "$cxx" -std=c++17 -DLUMENGRID_PHYSICAL=1 -include ../LumenGrid_Relay_Stage1/Config.h -x c++ /dev/null -fsyntax-only >"$tmpdir/negative.log" 2>&1; then
  echo 'FAIL: unconfirmed hardware unexpectedly accepted as LIVE' >&2
  exit 1
fi
grep -q 'LIVE needs a verified direct relay GPIO, polarity, inactive bias and bench approval' "$tmpdir/negative.log"
grep -q 'LIVE requires verified trigger polarity' "$tmpdir/negative.log"
grep -q 'LIVE needs a valid WROOM-32 output' "$tmpdir/negative.log"
echo 'PASS: physical build rejects missing bench approval, unknown relay polarity and unknown pin'
