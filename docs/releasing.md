# Releasing Pentecost

## How installers are built

GitHub Actions (`.github/workflows/build.yml`) builds:

| Platform | File | Notes |
|---|---|---|
| Mac (Apple silicon) | `Pentecost-<version>-arm64.dmg` | Intel Macs are not supported: the speech engine has no Intel build |
| Windows (64-bit) | `Pentecost Setup <version>.exe` | |
| Linux (64-bit) | `Pentecost-<version>.AppImage` | |

To release:

1. Set `version` in `apps/desktop/package.json`.
2. Tag and push: `git tag v0.4.0 && git push origin v0.4.0`.
3. The workflow tests, builds all three installers and creates a **draft** GitHub release with them attached.
4. Check the draft, write the notes, and publish.

To build a Mac installer on a Mac: `npm run dist:mac -w @pentecost/desktop`. The output goes to `apps/desktop/release/`.

### Self-test of an installed app

```sh
PENTECOST_SELFTEST_WAV=sample.wav /Applications/Pentecost.app/Contents/MacOS/Pentecost
```

This runs a 16 kHz mono WAV file through the installed speech engine and prints what it heard, without opening a window. It needs the speech model, which the app downloads on first use.

## Code signing

Unsigned installers work, but they show warnings that will put churches off:

- **Mac:** "Pentecost can't be opened because Apple cannot check it." Users must try to open it once, then click **Open Anyway** in System Settings > Privacy & Security. (Right-click > Open no longer works since macOS Sequoia.)
- **Windows:** SmartScreen shows "Windows protected your PC". Users must click More info, then Run anyway.

For the pilot, unsigned builds with written instructions are acceptable. Before a public release, sign both.

| Platform | What you need | Cost (December 2026, check current prices) |
|---|---|---|
| Mac | Apple Developer Program membership, a "Developer ID Application" certificate and notarisation | $99 a year |
| Windows | A code signing certificate. Microsoft's Azure Trusted Signing is the simplest; an OV certificate from a certificate authority also works | Trusted Signing about $10 a month; OV certificates about $200 to $400 a year |

### Adding Mac signing to the workflow

Add these repository secrets (Settings > Secrets and variables > Actions):

| Secret | Value |
|---|---|
| `MAC_CERT_P12` | The Developer ID Application certificate exported as .p12, base64 encoded |
| `MAC_CERT_PASSWORD` | The .p12 password |
| `APPLE_ID` | The Apple account email |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password from appleid.apple.com |
| `APPLE_TEAM_ID` | The 10-character team ID |

Then add `notarize: true` under `mac:` in `apps/desktop/electron-builder.yml`. The workflow signs and notarises automatically when the secrets are present.

### Windows signing

Azure Trusted Signing needs the `azureSignOptions` section in `electron-builder.yml` and Azure credentials as secrets. Set this up once a signing account exists.

## The relay for "The internet" mode

Churches using **Church Wi-Fi only** need nothing else: the app serves the phone page itself.

For **The internet** mode, host the relay somewhere public with HTTPS. The repository includes a Docker image:

```sh
docker build -f apps/relay/Dockerfile -t pentecost-relay .
docker run -p 8787:8787 pentecost-relay
```

Any container host works (Fly.io, Railway, Render, or a small VPS behind Caddy for HTTPS). One small instance can serve many churches, since each sends only text. Enter its address under **Phones connect through > The internet** in the app.
