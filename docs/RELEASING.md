# Releasing Nexcode

One version number covers the CLI (`nexcode` on npm) and the desktop app (`@nexcode/desktop`) —
they are a Changesets `fixed` group. A pushed `v*` tag builds every installer, uploads them with the
auto-update metadata (`latest*.yml`) to a GitHub Release, publishes the CLI to npm and refreshes the
website's download and changelog pages.

## 1. Describe changes

For every user-facing change, add a changeset in the PR:

```bash
pnpm changeset
```

## 2. Version

On every push to `main`, `.github/workflows/version.yml` (changesets/action) opens or updates a
**"chore: version packages"** PR that bumps versions and writes `CHANGELOG.md` files. Merge it when
you want to release. To do it locally instead:

```bash
pnpm version-packages
git commit -am "chore: version packages"
```

## 3. Tag and push

```bash
pnpm release:tag
```

```bash
git push origin v<version>
```

`release:tag` refuses to tag when the CLI and desktop versions differ. Pushing the tag starts
`.github/workflows/release.yml`:

| Job                               | What it does                                                                                                                                                                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `verify`                          | Checks the tag equals both package versions; creates a **draft** GitHub Release with notes from `apps/desktop/CHANGELOG.md`.                                                                                                                                                   |
| `desktop` (macOS, Windows, Linux) | `electron-vite build` + `electron-builder --publish always`: macOS dmg + zip (arm64, x64), Windows NSIS (x64), Linux AppImage + deb (x64, arm64), plus `latest-mac.yml`, `latest.yml`, `latest-linux*.yml`. Signs/notarizes when the secrets exist, otherwise builds unsigned. |
| `npm`                             | Tests and builds the CLI, then `pnpm publish` with provenance — skipped (with a notice) when `NPM_TOKEN` is missing.                                                                                                                                                           |
| `finalize`                        | Publishes the draft release as latest and POSTs to `<NEXT_PUBLIC_SITE_URL>/api/revalidate`.                                                                                                                                                                                    |

To rebuild an existing tag: **Actions → Release → Run workflow** with the tag name.

## Required configuration

Repository **secrets** (Settings → Secrets and variables → Actions):

| Secret                                                     | Needed for                                                                   |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `GITHUB_TOKEN`                                             | Provided automatically; uploads release assets.                              |
| `NPM_TOKEN`                                                | npm automation token with publish rights to `nexcode`.                       |
| `CSC_LINK`, `CSC_KEY_PASSWORD`                             | macOS Developer ID Application certificate (base64 `.p12`) and its password. |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS notarization.                                                          |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`                     | Windows Authenticode certificate (base64 `.pfx`) and password.               |
| `REVALIDATE_SECRET`                                        | Same value as the website's `REVALIDATE_SECRET` env var.                     |

Repository **variable**: `NEXT_PUBLIC_SITE_URL` (e.g. `https://nexcode.example`).

`NEXCODE_GITHUB_REPO` is set automatically to the repository running the workflow; it is baked into
the app as its auto-update feed and used as the `.deb` homepage when no site URL is set.

## Obtaining certificates

### Apple (macOS signing + notarization)

1. Join the Apple Developer Program (paid, yearly) with the account that will own releases.
2. In Xcode → Settings → Accounts, or developer.apple.com → Certificates, create a
   **Developer ID Application** certificate. Export it from Keychain Access as `.p12` with a password.
3. `base64 -i DeveloperID.p12 | pbcopy` → secret `CSC_LINK`; the password → `CSC_KEY_PASSWORD`.
4. At appleid.apple.com → Sign-In and Security → App-Specific Passwords, create one →
   `APPLE_APP_SPECIFIC_PASSWORD`; your Apple ID email → `APPLE_ID`; your 10-character Team ID
   (developer.apple.com → Membership) → `APPLE_TEAM_ID`.

electron-builder signs with the hardened runtime (`build/entitlements.mac.plist`) and notarizes
automatically when all three `APPLE_*` values are present.

### Windows (Authenticode)

1. Buy an OV or EV code-signing certificate from a CA (e.g. DigiCert, Sectigo, SSL.com). EV
   certificates build SmartScreen reputation immediately; OV certificates build it over time.
2. Export as `.pfx` with a password (EV certificates on hardware tokens or cloud HSMs need the CA's
   signing service instead — configure `win.signtoolOptions`/Azure Trusted Signing in
   `electron-builder.config.cjs`).
3. `base64 -i cert.pfx` → `WIN_CSC_LINK`; password → `WIN_CSC_KEY_PASSWORD`.

Without certificates, users see Gatekeeper / SmartScreen warnings; the website's install docs explain
how to open unsigned builds.

## Local builds

```bash
pnpm install
```

```bash
pnpm --filter @nexcode/desktop dist
```

Platform-specific (unsigned unless signing env vars are set):

```bash
cd apps/desktop && pnpm exec electron-vite build && pnpm exec electron-builder --config electron-builder.config.cjs --mac --arm64 --x64 --publish never
```

On macOS all targets can be built locally (macOS, Linux AppImage/deb, Windows NSIS). Set
`NEXCODE_GITHUB_REPO=owner/name` to also emit `latest*.yml` and the `.deb` packages. Artifacts land in
`apps/desktop/release/`.

## Validating the workflows

```bash
docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12
```
