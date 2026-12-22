#!/usr/bin/env bash
# Publishes the APK on a tag, so there is a page with a direct link you can
# tap on the phone. Workflow artifacts are zips and need a GitHub login.
set -euo pipefail
APK="android/app/build/outputs/apk/debug/app-debug.apk"
[ -f "$APK" ] || { echo "no APK at $APK" >&2; exit 1; }
gh release create "$GITHUB_REF_NAME" "$APK" \
  --title "KRL Widget $GITHUB_REF_NAME" \
  --notes "Open this page in Chrome on the phone and tap app-debug.apk to install.

Debug-signed, so Android will ask you to allow installs from Chrome the first time."
