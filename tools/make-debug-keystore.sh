#!/usr/bin/env bash
# Creates the shared debug keystore, so every build -- yours and CI's -- is
# signed with the same key and updates install over the top cleanly.
#
# Uses openssl rather than keytool, because a Mac has openssl out of the box
# but not necessarily a JDK. The result is a PKCS12 keystore, which Gradle
# reads happily; PKCS12 requires the key and store passwords to match, and
# both are "android", the standard Android debug values.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-android/keystore/debug.keystore}"
mkdir -p "$(dirname "$OUT")"

if [ -f "$OUT" ]; then
  echo "$OUT already exists; nothing to do."
  exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

openssl req -x509 -newkey rsa:2048 -sha256 -days 10950 -nodes \
  -keyout "$TMP/key.pem" -out "$TMP/cert.pem" \
  -subj "/CN=Android Debug/O=Android/C=US" 2>/dev/null

openssl pkcs12 -export \
  -inkey "$TMP/key.pem" -in "$TMP/cert.pem" \
  -name androiddebugkey \
  -passout pass:android \
  -out "$OUT"

echo "Created $OUT"
openssl pkcs12 -in "$OUT" -passin pass:android -nokeys -noout -info 2>&1 | head -3 || true
