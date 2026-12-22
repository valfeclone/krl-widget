#!/bin/bash
# Creates the shared debug keystore so every build -- yours and CI's -- is
# signed with the same key and updates install over the top cleanly.
# Run once, then commit keystore/debug.keystore.
set -e
cd "$(dirname "$0")/.."
mkdir -p keystore
if [ -f keystore/debug.keystore ]; then
  echo "keystore/debug.keystore already exists; nothing to do."
  exit 0
fi
if ! command -v keytool >/dev/null; then
  echo "keytool not found. Install a JDK first (Android Studio ships one), then re-run."
  exit 1
fi
keytool -genkeypair -v \
  -keystore keystore/debug.keystore \
  -storepass android -keypass android \
  -alias androiddebugkey \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Android Debug,O=Android,C=US"
echo
echo "Created keystore/debug.keystore - commit it."
