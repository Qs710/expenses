#!/bin/sh
# يبني سجل-الديون.apk. المتطلبات: JDK، و ANDROID_BT (build-tools) و ANDROID_JAR (platform 35).
# مفتاح التوقيع خارج الريبو: KEYSTORE و KEYSTORE_PASS. احتفظ به، فبدونه لا يمكن تحديث التطبيق.
# الاستعمال: sh build-apk.sh out.apk  (VERSION_CODE يزيد مع كل تحديث)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=$(realpath -m "$1")
w=$(mktemp -d)
trap 'rm -rf "$w"' EXIT
node "$here/../build.js"
mkdir -p "$w/assets" "$w/classes" "$w/gen"
cp "$here/../index.html" "$w/assets/"
"$ANDROID_BT/aapt2" compile --dir "$here/res" -o "$w/res.zip"
"$ANDROID_BT/aapt2" link -o "$w/base.apk" -I "$ANDROID_JAR" --manifest "$here/AndroidManifest.xml" \
  --min-sdk-version 26 --target-sdk-version 35 --version-code "${VERSION_CODE:-1}" --version-name "1.${VERSION_CODE:-1}" \
  -A "$w/assets" --java "$w/gen" "$w/res.zip"
javac -encoding utf-8 -source 8 -target 8 -nowarn -classpath "$ANDROID_JAR" -d "$w/classes" "$here"/java/*.java
"$ANDROID_BT/d8" --min-api 26 --lib "$ANDROID_JAR" --output "$w" $(find "$w/classes" -name '*.class')
(cd "$w" && zip -q base.apk classes.dex)
"$ANDROID_BT/zipalign" -f 4 "$w/base.apk" "$w/aligned.apk"
"$ANDROID_BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "env:KEYSTORE_PASS" --out "$out" "$w/aligned.apk"
rm -f "$out.idsig"
