#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Momentum"
APP_BUNDLE="$ROOT_DIR/build/${APP_NAME}.app"
SDK_PATH="$(xcrun --show-sdk-path)"
ARCH="$(uname -m)"

cd "$ROOT_DIR"
echo "Compiling ${APP_NAME} (${ARCH}, Swift 6, release)..."

rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

swiftc \
  -O \
  -parse-as-library \
  -swift-version 6 \
  -target "${ARCH}-apple-macosx14.0" \
  -sdk "$SDK_PATH" \
  -lsqlite3 \
  -framework SwiftUI \
  -framework AppKit \
  Sources/MomentumMac/*.swift \
  -o "$APP_BUNDLE/Contents/MacOS/${APP_NAME}"

chmod +x "$APP_BUNDLE/Contents/MacOS/${APP_NAME}"

cat > "$APP_BUNDLE/Contents/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleExecutable</key>
  <string>Momentum</string>
  <key>CFBundleIdentifier</key>
  <string>com.momentum.mac</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Momentum</string>
  <key>CFBundleDisplayName</key>
  <string>Momentum</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>com.momentum.mac.auth</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>momentum</string>
      </array>
    </dict>
  </array>
</dict>
</plist>
EOF

codesign --force --deep --sign - "$APP_BUNDLE"

echo "Built app bundle at: $APP_BUNDLE"
