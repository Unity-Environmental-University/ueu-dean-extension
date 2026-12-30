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
npm run dev       # watch mode, real Canvas and Salesforce hosts
npm run build:local  # Chrome preview → dist-local/chrome/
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

### Running production and local Canvas side by side

Use separate folders. The version numbers can match. Check the name, icon and loaded path in `chrome://extensions` before reloading.

| Purpose | Command | Folder to load | How to identify it |
| --- | --- | --- | --- |
| Production | `npm run build` | `dist/chrome/` | **UEU Dean Tools** · Unity Canvas and Salesforce |
| Local Canvas | `npm run build:local` | `dist-local/chrome/` | **Dean Tools — Local Dev** · amber flask icon and **LOCAL DEV** popup |

1. For daily work, keep the [released Chrome extension](https://github.com/Unity-Environmental-University/ueu-dean-extension/releases/latest) in its own permanent folder. A production build from a feature branch can contain unreleased changes. Use a reviewed release tag if building for production.
2. Run the local command from this checkout. In Chrome, enable Developer mode and use **Load unpacked** to select `dist-local/chrome/` separately. Leave the production folder in place. Avoid copying builds over each other or using the old `dean-local` scratch folder.
3. Pin both extensions and hover over each icon to check its name. The preview popup links to [local Canvas](http://127.0.0.1:8900) and searches the development account (ID 1). Use this exact address and synthetic courses only. The preview has no Salesforce overlay. Its Settings action can change local test data.
4. After a rebuild, reload only the matching extension card and refresh the relevant tabs. For a read-only check, open a local course’s Settings page and look for **Extend grading access**. On a Salesforce Lightning record, look for the production floating **U** in the lower right. No grade or enrollment change is needed.

**Missing production coverage?** Check that the standard **UEU Dean Tools** card is enabled and points to the production folder. If missing, load the unpacked release separately. Check Chrome site access for your Salesforce Lightning host and `https://unity.instructure.com`, then refresh those tabs. Granting Salesforce access to the local preview cannot add the floating U. Once both paths are confirmed, retire any old ambiguous preview.

The local manifest allows HTTP loopback only. The course URL filter, runtime origin checks and extension connection policy restrict use to port 8900. The preview does not register the production shortcuts, Salesforce bridge or native messaging. The normal Chrome and Firefox release jobs use only `dist/chrome/` and `dist/firefox/`. Keep `dist-local/` out of release archives.

Both commands check generated artifacts. To repeat the checks without rebuilding, run `node build/verify.mjs local` or `node build/verify.mjs production` (both production browsers required).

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
