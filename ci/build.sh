#!/usr/bin/env bash
# The whole APK build lives here rather than in .github/workflows, so it can be
# changed with an ordinary push. Updating a workflow file needs a token with
# 'workflow' scope; this script needs only 'repo'.
set -euo pipefail

echo "::group::Locate the Android SDK"
: "${ANDROID_HOME:=${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
export ANDROID_HOME
export ANDROID_SDK_ROOT="$ANDROID_HOME"
echo "ANDROID_HOME=$ANDROID_HOME"
# The runner ships cmdline-tools under a version directory, not always "latest".
SDKMANAGER="$(find "$ANDROID_HOME/cmdline-tools" -name sdkmanager -type f 2>/dev/null | sort | tail -1 || true)"
if [ -z "$SDKMANAGER" ]; then
  echo "sdkmanager not found under $ANDROID_HOME/cmdline-tools" >&2
  ls -la "$ANDROID_HOME" 2>/dev/null || echo "(no SDK at that path)" >&2
  exit 1
fi
echo "sdkmanager=$SDKMANAGER"
echo "::endgroup::"

echo "::group::SDK packages"
yes 2>/dev/null | "$SDKMANAGER" --licenses >/dev/null 2>&1 || true
"$SDKMANAGER" --install "platforms;android-35" "build-tools;35.0.0"
echo "::endgroup::"

echo "::group::Gradle"
if command -v gradle >/dev/null 2>&1; then
  GRADLE="$(command -v gradle)"
else
  GRADLE_VERSION=8.9
  echo "no preinstalled gradle; fetching ${GRADLE_VERSION}"
  curl -sSLo /tmp/gradle.zip "https://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip"
  unzip -q /tmp/gradle.zip -d "$HOME/.gradle-dist"
  GRADLE="$HOME/.gradle-dist/gradle-${GRADLE_VERSION}/bin/gradle"
fi
"$GRADLE" --version | sed -n '1,10p'
echo "::endgroup::"

cd "$(dirname "$0")/../android"

echo "::group::Unit tests"
"$GRADLE" --no-daemon --stacktrace test
echo "::endgroup::"

echo "::group::Assemble debug APK"
"$GRADLE" --no-daemon --stacktrace assembleDebug
echo "::endgroup::"

echo "built:"
ls -la app/build/outputs/apk/debug/
