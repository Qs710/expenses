#!/bin/sh
# يبني سجل-الديون.apk. المتطلبات: JDK، و ANDROID_BT (build-tools) و ANDROID_JAR (platform 35).
# مفتاح التوقيع خارج الريبو: KEYSTORE و KEYSTORE_PASS. احتفظ به، فبدونه لا يمكن تحديث التطبيق.
# الاستعمال: VERSION_CODE=2 sh build-apk.sh out.apk  (VERSION_CODE إلزامي ويزيد مع كل تحديث)
# يُرفض الناتج إن لم تبدأ بصمة شهادته SHA-256 بـ CERT_SHA256 (غيّرها إن كنت توقّع بمفتاحك).
set -eu
: "${VERSION_CODE:?set VERSION_CODE (higher than the installed version)}"
case $VERSION_CODE in *[!0-9]*|0*) echo "VERSION_CODE must be a positive integer" >&2; exit 1 ;; esac
cert=$(printf %s "${CERT_SHA256:-512ce73c8a38b1f0}" | tr -d ': ' | tr 'A-F' 'a-f')
case $cert in ''|*[!0-9a-f]*) echo "CERT_SHA256 must be hex" >&2; exit 1 ;; esac
here=$(cd "$(dirname "$0")" && pwd)
out=$(realpath -m "$1")
w=$(mktemp -d)
trap 'rm -rf "$w"' EXIT
grep -q "\"code\":$VERSION_CODE," "$here/../version.json" || { echo "VERSION_CODE must match version.json" >&2; exit 1; }
node "$here/../build.js"
mkdir -p "$w/assets" "$w/classes" "$w/gen"
cp "$here/../index.html" "$w/assets/"
"$ANDROID_BT/aapt2" compile --dir "$here/res" -o "$w/res.zip"
"$ANDROID_BT/aapt2" link -o "$w/base.apk" -I "$ANDROID_JAR" --manifest "$here/AndroidManifest.xml" \
  --min-sdk-version 26 --target-sdk-version 35 --version-code "$VERSION_CODE" --version-name "1.$VERSION_CODE" \
  -A "$w/assets" --java "$w/gen" "$w/res.zip"
javac -encoding utf-8 -source 8 -target 8 -nowarn -classpath "$ANDROID_JAR" -d "$w/classes" "$here"/java/*.java $(find "$w/gen" -name R.java)
"$ANDROID_BT/d8" --min-api 26 --lib "$ANDROID_JAR" --output "$w" $(find "$w/classes" -name '*.class')
(cd "$w" && zip -q base.apk classes.dex)
"$ANDROID_BT/zipalign" -f 4 "$w/base.apk" "$w/aligned.apk"
"$ANDROID_BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "env:KEYSTORE_PASS" --out "$w/signed.apk" "$w/aligned.apk"
"$ANDROID_BT/apksigner" verify --print-certs "$w/signed.apk" > "$w/certs.txt"
got=$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$w/certs.txt")
case $got in
  "$cert"*) ;;
  *) echo "wrong signing key: certificate SHA-256 is '$got', expected $cert... (set CERT_SHA256 for your own key)" >&2; exit 1 ;;
esac
mv "$w/signed.apk" "$out"
