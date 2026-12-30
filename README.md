# Dean Tools

A browser extension that lives between Stratus and Canvas and makes the next step shorter.

When you're on a case, the student's Canvas grades are three tabs away. This gets it to one button.

**[Documentation](https://unity-environmental-university.github.io/ueu-dean-extension/)** · **[Releases](https://github.com/Unity-Environmental-University/ueu-dean-extension/releases)** · **[Install](https://unity-environmental-university.github.io/ueu-dean-extension/install.html)** · **[Update](https://unity-environmental-university.github.io/ueu-dean-extension/update.html)**

---

## For staff

Download `ueu-dean-tools-chrome.zip` from the [latest release](https://github.com/Unity-Environmental-University/ueu-dean-extension/releases/latest), unzip it, and follow the [install guide](https://unity-environmental-university.github.io/ueu-dean-extension/install.html) to load it into Chrome.

Firefox artifacts now ship as beta (temporary-load only, until a signed AMO build exists) — see the Firefox section of the [install guide](https://unity-environmental-university.github.io/ueu-dean-extension/install.html#firefox).

### Reading lookup warnings

A Salesforce roster warning means Dean Tools could not verify the full participant list. Canvas rows can still appear. An empty Salesforce list, missing Canvas IDs, conflicting identities and a failed query have separate warnings. Student links require one matching Contact and a verified Person Account. If two enrollments could supply different scores, Dean Tools withholds the score until the offering identifies one enrollment.

On a Case, check the participant and course if student links are withheld. Dean Tools does not infer the student from a requester, name or email. Opening messages requests that Canvas preserve unread state. **Copy diagnostic** and **Report issue** include only the build, error flag and counts. Leave names, IDs and grades out of feedback.

In the popup, choose **Courses**, **Students** or **Instructors** before searching. Courses is the default. Typing a name, course code or email keeps your selection.

## For developers

On a fresh clone, build the sibling dependencies and install the extension dependencies as described below first.

```bash
npm run dev       # watch mode, real Canvas and Salesforce hosts
npm run build:local  # Chrome preview → dist-local/chrome/
npm run build     # production builds → dist/chrome/ and dist/firefox/
```

### Building from a fresh clone

This repo depends on `@ueu/canvas-alkahest` and `alkahest-ts` via `file:../` paths in package.json. Before `npm ci`, clone both as siblings of this repo:

```
some-dir/
├── ueu-dean-extension/    (this repo)
├── ueu-canvas-alkahest/
└── alkahest-ts/
```

Both packages export files from their generated `dist/` directories. From the extension root, build them in dependency order before running the extension checks. For release parity, use the sibling revisions in [the shared setup action](.github/actions/prepare/action.yml).

```bash
(cd ../alkahest-ts && npm ci && npm run build) &&
(cd ../ueu-canvas-alkahest && npm ci && npm run build) &&
npm ci
```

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

### Verifying lookup changes

Every pull request runs three read-only [checks](.github/workflows/checks.yml). Gitleaks scans the commits introduced by the PR. The build job runs the same checks as release packaging, with pinned sibling revisions and lockfiles. The Dean Tools TypeScript standards job checks the conventions below. Reviewers should confirm all three jobs passed on the latest commit and obtain human review before merging. These jobs do not publish a release.

With dependencies in place, run the checks locally from the repository root.

```bash
npm run check:standards
npm run typecheck && npm test && npm run build && npm run lint:firefox && npm run build:local
gitleaks git --redact --log-opts="origin/main..HEAD" .
```

The tracked [pre-commit hook](.githooks/pre-commit) checks staged changes with Gitleaks. If you already use a hook manager, have it invoke `.githooks/pre-commit` alongside your existing checks. Otherwise, with Gitleaks installed, opt in with `git config --local core.hooksPath .githooks`. Git does not activate repository hooks on clone.

The synthetic overlay tests exercise Salesforce metadata and pagination, Account destinations, delayed navigation, diagnostics and identity conflicts. Local Canvas preview has no Salesforce access.

The Course Offering grading button is available only on `unityenvironmentaluniversity.lightning.force.com` and `unityenvironmentaluniversity.my.salesforce.com` over HTTPS. Other Salesforce orgs and sandboxes cannot initiate an extension in Unity Canvas. The local preview rechecks its original Settings tab before each write.

Grading extensions require an existing unrestricted teacher and evidence that the original access expired. The dean needs Canvas permission to read the root account term and its teacher overrides. Missing dates, future offerings, active windows and manual conclusions require review in Canvas. A Case with a linked Account or Contact missing its Canvas ID withholds student actions and combined history.

#### Dean Tools TypeScript standards

Run `npm run check:standards` from the repository root. The [checker](build/standards.ts) uses the TypeScript parser. The focused tests also exercise the popup and case state.

- **Fails the job** if typing overrides the chosen search mode in the tested flows, if the case state module uses explicit `any`, non-null assertions or direct field-by-field patch copies, or if the bridge adds a wrapper that only calls `inject()`.
- **Leaves a review note** for nested conditional branches, one-line arrows over 100 characters, unclear single-letter names in longer functions, class declarations and leading block comments over three content lines. These annotations cover implementation TypeScript and TSX in `src/`, `build/` and the root Vite configs.
- **Human review** still covers whether interfaces express the caller’s needs, related types share a source, and comments explain decisions that code cannot. When moving the state or bridge module, update its path in the checker and tests.

For a local style review with the team’s existing code-standards checkout, run these advisory checks from the repository root.

```bash
standards="$HOME/repos/code-standards/lint"
node "$standards/style-lint.mjs" --root "$PWD" $(find src build -name '*.ts' -o -name '*.tsx' | grep -v '\.test\.') vite*.ts
node "$standards/comment-lint.mjs" --root "$PWD" --verbose
```

Before release, use an authorized sandbox with a dean role to confirm the offering and Contact references, Person Account field access and an unread test thread. Verify native grade editing on intended synthetic student rows separately from LTI passback. A section receipt verifies enrollment and dates only. Recheck after a parent-course date reset. Never use a real grade as a test.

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
