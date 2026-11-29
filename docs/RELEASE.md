# Release process

OpenNote releases are produced only by GitHub Actions. Pushing a tag such as `v0.7.0` builds the desktop
installers (`.dmg`, `.exe`, `.deb`) and the signed Android APK, then publishes all of them in the same GitHub
Release. A tag release is never published unless both the desktop matrix and the Android job succeed.

## Android signing secrets

The Android job in `.github/workflows/desktop.yml` reads four repository secrets. None of them is stored in the
repository or in `gradle.properties`, and the workflow does not print their values.

| Secret | Purpose |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64 encoding of the release keystore file |
| `ANDROID_KEYSTORE_PASSWORD` | Password of the keystore |
| `ANDROID_KEY_ALIAS` | Alias of the signing key inside the keystore |
| `ANDROID_KEY_PASSWORD` | Password of that key |

The workflow checks that all four are present, decodes the keystore into `$RUNNER_TEMP`, validates the store
password and alias with `keytool -list` (output discarded), and removes the decoded file with `if: always()`.

## Create and keep the keystore

Generate the release key once, on a trusted machine, and keep the `.jks` **outside the repository**:

```sh
keytool -genkeypair -v -keystore opennote-release.jks -alias opennote \
  -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 < opennote-release.jks > opennote-release.jks.b64
gh secret set ANDROID_KEYSTORE_BASE64 < opennote-release.jks.b64
rm -f opennote-release.jks.b64
```

`base64 -w0` is the Linux/GNU coreutils form that keeps the secret on one line. Delete any temporary `.b64`
file immediately after `gh secret set`; do not leave it next to the keystore or inside the repository.

Then:

1. Add the other three values as repository secrets in **Settings → Secrets and variables → Actions**.
2. Keep the `.jks` file and both passwords offline in a password manager and in a backup you control.
3. Do not commit the keystore, its base64 encoding, or either password.

**Losing the key means losing the ability to publish updates for the installed app.** Android only accepts an
update whose signature matches the existing installation; a new key requires a new package identity or an
uninstall, so the key must be preserved for the lifetime of the app.

## Validate with `workflow_dispatch` before tagging

Run the **Desktop** workflow manually from `main` before creating the tag:

1. **Actions → Desktop → Run workflow**, selecting the `main` branch. A dispatch from any other ref does not
   run the Android job.
2. The validation build uses version `0.0.1` (`versionCode 1`), never the release version, and does **not**
   publish a release. It still requires the four secrets.
3. The job verifies with `apksigner --verbose --print-certs` that the APK has a valid v2 signature and is not
   signed with the Android debug certificate. The certificate DN and fingerprints are public; no private key
   material is printed.
4. `aapt`/`aapt2` is required: if the runner cannot find it, the job fails instead of publishing an APK whose
   `versionName`/`versionCode` were not checked. The expected values are `0.0.1` → `versionCode 1` for a
   dispatch and, for a tag, the tag version (`0.7.0` → `versionCode 700`).
5. Download the validation artifact `OpenNote-Android-validation` (retained for one day) and install it if you
   want a final manual check. Tag builds keep the `OpenNote-Android` artifact name.

Only tag a commit that has passed this validation. If the release was prepared on a branch, merge it to `main`
first, run the dispatch validation there, and tag that validated commit. Use strict SemVer without prefixes
other than the leading `v`, and without pre-release or build suffixes:

```sh
git tag v0.7.0
git push origin v0.7.0
```

Tags such as `v0.7.0-rc1` or `v0.7.0+build` are rejected by the version check.

The tag run takes the version from the tag, signs the APK with the release key, builds the desktop installers, and
publishes the GitHub Release. The release job needs both `build` and `android`, so a failed or unsigned Android
build blocks the whole release. The Android artifact is a universal APK, not an app bundle, and no ABI splits are
produced.

Local and pull-request builds on `mobile.yml` run `assembleRelease` for R8 validation without secrets; those APKs
are debug-signed and are never uploaded or published.
