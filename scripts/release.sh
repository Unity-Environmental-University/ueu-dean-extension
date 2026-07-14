#!/usr/bin/env bash
# Build release zips: a Chrome zip that extracts to a folder called "Dean Tools",
# and a Firefox zip (beta lane — see docs/install.html for what "supported" means
# today). Firefox is gated on web-ext lint passing; a lint failure blocks the release.
# Usage: npm run release

set -euo pipefail

VERSION=$(node -p "require('./manifest.json').version")
RELEASE_DIR="release"
FOLDER_NAME="Dean Tools"
CHROME_ZIP_NAME="dean-tools-v${VERSION}.zip"
FIREFOX_ZIP_NAME="dean-tools-firefox-v${VERSION}.zip"

echo ""
echo "  Linting Firefox build..."
# stdin redirected: web-ext's terminal-table output can crash (bus error)
# when run under npm/bash without a real tty attached to stdin.
npm run lint:firefox < /dev/null

rm -rf "$RELEASE_DIR"
mkdir -p "$RELEASE_DIR/$FOLDER_NAME"
cp -r dist/chrome/* "$RELEASE_DIR/$FOLDER_NAME/"

cd "$RELEASE_DIR"
zip -r "../$CHROME_ZIP_NAME" "$FOLDER_NAME"
cd ..
rm -rf "$RELEASE_DIR"

cd dist/firefox
zip -r "../../$FIREFOX_ZIP_NAME" .
cd ../..

echo ""
echo "  Created: $CHROME_ZIP_NAME"
echo "  Extracts to: $FOLDER_NAME/"
echo ""
echo "  Created: $FIREFOX_ZIP_NAME"
echo "  (Firefox beta lane — see docs/install.html)"
echo ""
