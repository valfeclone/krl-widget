#!/bin/bash
# Concatenate the tested core with the Scriptable layer into the single file
# that gets installed on the phone.
set -e
cd "$(dirname "$0")"
cat src/krl-core.js src/krl-widget.js > KRL.js
echo "built KRL.js ($(wc -l < KRL.js) lines, $(wc -c < KRL.js) bytes)"
