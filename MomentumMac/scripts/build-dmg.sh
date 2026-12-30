#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Momentum"
APP_VERSION="${APP_VERSION:-1.0.0}"
ARCH="${TARGET_ARCH:-$(uname -m)}"
BUILD_DIR="$ROOT_DIR/build"
APP_BUNDLE="$BUILD_DIR/${APP_NAME}.app"
DMG_NAME="${APP_NAME}-v${APP_VERSION}-macOS-${ARCH}.dmg"
ZIP_NAME="${APP_NAME}-v${APP_VERSION}-macOS-${ARCH}.zip"
DMG_PATH="$BUILD_DIR/$DMG_NAME"
ZIP_PATH="$BUILD_DIR/$ZIP_NAME"

# Build app bundle if not already built
if [[ ! -d "$APP_BUNDLE" ]] || [[ "${REBUILD_APP:-1}" == "1" ]]; then
  APP_VERSION="$APP_VERSION" TARGET_ARCH="$ARCH" bash "$ROOT_DIR/scripts/build-app.sh"
fi

# Create standard drag-to-Applications DMG staging directory
STAGING="$(mktemp -d)"
trap 'rm -rf "$STAGING"' EXIT
cp -R "$APP_BUNDLE" "$STAGING/"
ln -s /Applications "$STAGING/Applications"

rm -f "$DMG_PATH" "$ZIP_PATH"

echo "Creating macOS installer DMG: $DMG_NAME..."
hdiutil create \
  -volname "${APP_NAME} ${APP_VERSION}" \
  -srcfolder "$STAGING" \
  -ov \
  -format UDZO \
  "$DMG_PATH" >/dev/null

echo "Creating macOS archive ZIP: $ZIP_NAME..."
ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$ZIP_PATH"

echo "Artifacts ready:"
ls -lh "$DMG_PATH" "$ZIP_PATH"
