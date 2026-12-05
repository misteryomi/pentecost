# Launch checklist

Status as of 5 December 2026. Tick items off as they are done.

## Before the pilot

- [ ] Register the domain churchamplify.org
- [ ] Choose a sign-up form service (Formspree, Buttondown or similar) and set its URL as `data-endpoint` on the form in the website repository
- [ ] Deploy the website on Cloudflare Pages (steps in the `churchamplify-site` README)
- [ ] Install the Windows build on a real church laptop and run a test service
- [ ] Get a free Google AI Studio key and test live translation end to end
- [ ] Record 5 to 10 minutes of the pastor preaching, with permission, and measure accuracy with `npm run eval:speech`
- [ ] Ask native speakers to check the Arabic sample text on the website and the translations in the app
- [ ] Publish the pilot release: `git tag v0.4.0 && git push origin v0.4.0`, then publish the draft release on GitHub

## Before a public release

- [ ] Code signing: Apple Developer Program for Mac ($99 a year), Azure Trusted Signing for Windows (about $10 a month). See `docs/releasing.md`
- [ ] Make the Pentecost repository public, or move it to a `churchamplify` GitHub organisation
- [ ] A designed logo and app icon (the current ones are placeholders)
- [ ] Host the relay for "The internet" mode if churches need phones on mobile data (Docker image in `apps/relay`)

## Next development work

- [ ] Improve accuracy for accented English, starting from the pastor's recording
- [ ] Offline translation with no setup: `docs/zero-setup-plan.md`
- [ ] A small Yoruba translation model, checked by Yoruba speakers in the pilot church
- [ ] Spoken audio for listeners (v0.3 in `ARCHITECTURE.md`)
