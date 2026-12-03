#!/bin/bash
# Builds the Mac app (Apple Silicon). WITH_DATA=1 includes the history loaded so far (for direct sharing only — never for GitHub).
set -e
cd "$(dirname "$0")"
VER=$(node -p "require('./package.json').version")
rm -rf dist && mkdir -p dist
IGNORE=(--ignore='^/dist' --ignore='^/build-mac.sh' --ignore='^/icon.png' --ignore='node_modules/electron($|/)' --ignore='node_modules/@electron' )
if [ "$WITH_DATA" != "1" ]; then IGNORE+=(--ignore='^/seed'); fi
npx @electron/packager . "Traffic Flow Dashboard" --platform=darwin --arch=arm64 --electron-version=39.8.10 \
  --icon=icon.icns --app-bundle-id=ro.aletech.trafficflow --app-version="$VER" --overwrite --out=dist --prune=true "${IGNORE[@]}"
cd dist/"Traffic Flow Dashboard-darwin-arm64"
/home/claude/tools/rcodesign sign "Traffic Flow Dashboard.app" >/tmp/sign.log 2>&1 && echo "signed (ad-hoc)"
SUFFIX=$([ "$WITH_DATA" = "1" ] && echo "-with-data" || echo "")
zip -qry --symlinks "../TrafficFlowDashboard-$VER-mac-arm64$SUFFIX.zip" "Traffic Flow Dashboard.app"
ls -la ../*.zip
