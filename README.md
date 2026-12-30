# Dean Tools

A browser extension that lives between Stratus and Canvas and makes the next step shorter.

When you're on a case, the student's Canvas grades are three tabs away. This gets it to one button.

**[Documentation](https://unity-environmental-university.github.io/ueu-dean-extension/)** · **[Releases](https://github.com/Unity-Environmental-University/ueu-dean-extension/releases)** · **[Install](https://unity-environmental-university.github.io/ueu-dean-extension/install.html)** · **[Update](https://unity-environmental-university.github.io/ueu-dean-extension/update.html)**

---

## For staff

Download `ueu-dean-tools-chrome.zip` from the [latest release](https://github.com/Unity-Environmental-University/ueu-dean-extension/releases/latest), unzip it, and follow the [install guide](https://unity-environmental-university.github.io/ueu-dean-extension/install.html) to load it into Chrome.

Firefox artifacts now ship as beta (temporary-load only, until a signed AMO build exists) — see the Firefox section of the [install guide](https://unity-environmental-university.github.io/ueu-dean-extension/install.html#firefox).

## For developers

```bash
npm install
npm run dev       # development build with watch
npm run build     # production builds → dist/chrome/ and dist/firefox/
```

### Building from a fresh clone

This repo depends on `@ueu/canvas-alkahest` and `alkahest-ts` via `file:../` paths in package.json. Before `npm install`, clone both as siblings of this repo:

```
some-dir/
├── ueu-dean-extension/    (this repo)
├── ueu-canvas-alkahest/
└── alkahest-ts/
```

Without the siblings present, `npm run build` fails with a Rollup "failed to resolve import" error.

Load the `dist/chrome/` folder as an unpacked extension in `chrome://extensions` with Developer mode on.

### Publishing a release

Update the version in `manifest.json`, the changelog, and any version labels in the guides. Run `npm test`, merge the release PR, and start from a clean, up-to-date `main`.

```bash
git switch main
git pull --ff-only
tag="v$(node -p "require('./manifest.json').version")"
git tag -a "$tag" -m "Release $tag"
git push origin "refs/tags/$tag"
```

The [Build & Release workflow](https://github.com/Unity-Environmental-University/ueu-dean-extension/actions/workflows/release.yml) runs on tags matching `v*`. It builds both browsers and creates a GitHub Release with generated notes, `ueu-dean-tools-chrome.zip`, and `ueu-dean-tools-firefox.zip`. Verify both downloads and their manifest versions.

For a build without publishing, run `gh workflow run release.yml --ref main` and download the `extension-builds` artifact from the run.
