#!/bin/bash
# Everything that can be verified on a Mac without a JDK or the Android SDK.
set -e
cd "$(dirname "$0")/.."
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc

echo "### building the single-file iOS widget"
./ios-scriptable/build.sh

echo
echo "### iOS core logic"
(cd test && "$JSC" core.test.js | tail -3)

echo
echo "### iOS widget end-to-end (iOS APIs stubbed, fixtures for network)"
(cd test && "$JSC" integration.test.js | grep -E "passed|FAIL")

echo
echo "### iOS self-updating loader"
(cd test && "$JSC" loader.test.js | grep -E "passed|FAIL")

echo
echo "### Android static checks"
python3 -I tools/check-android.py | tail -1

echo
echo "Kotlin unit tests (android/app/src/test) run with: ./gradlew test"
