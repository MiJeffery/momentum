#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/momentum-sync.XXXXXXXX")"
trap 'rm -rf "$scratch"' EXIT

# The release job may cross-compile the app. Always run these tests natively.
xcrun swiftc -parse-as-library -swift-version 6 \
  -target "$(uname -m)-apple-macosx14.0" -sdk "$(xcrun --show-sdk-path)" \
  -lsqlite3 -framework SwiftUI -framework AppKit \
  "$root"/Sources/MomentumMac/{Models,Localization,Database,SyncClient,AppStore}.swift \
  "$root/Tests/SyncRegression.swift" -o "$scratch/sync-tests"

"$scratch/sync-tests" "$scratch"
