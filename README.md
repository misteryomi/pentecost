# Pentecost (working name)

Free, open-source live sermon translation for churches. The sound desk feeds a laptop, the laptop turns the sermon into text and translates it, and people follow on their own phones in their own language. They scan a QR code: no app and no account.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the plan and [docs/mocks/index.html](docs/mocks/index.html) (open it in a browser) for the UI mocks.

## Status: v0.1 (proves the plumbing)

What works:
- **Desktop app** (Electron): session settings, choice of languages, a QR code for phones to join, a live transcript, and listener counts per language.
- **Demo sermon**: stands in for the microphone. It "speaks" a short sermon word by word, with prepared translations into Arabic, Polish, Romanian, Portuguese and Spanish. Bible verses come from each language's own public-domain Bible.
- **Relay**: passes captions from the desktop to phones. It can run inside the desktop app ("Church Wi-Fi only") or on its own server ("The internet"). Phones that join late or lose signal catch up.
- **Phone page**: language picker, live text with the newest line largest, Bible verse cards, the English as it is spoken, right-to-left layout for Arabic and Farsi, adjustable text size, keeps the screen on, and reconnects on its own.

Since v0.2 (in progress):
- **AI translation with the church's own key**: Claude (Anthropic), OpenAI, Google Gemini, OpenRouter, or Ollama running on the laptop. Each sentence is translated into every offered language in **one** request, with the previous few sentences as context and a list of words to keep as they are (names of people, the church and ministries). Keys are checked with the provider before they are saved, and are kept encrypted in the operating system's keychain.

Not yet: microphone input and speech-to-text (rest of v0.2), and spoken audio (v0.3).

## Try it

Requires Node 20.19 or newer.

```sh
npm install
npm run demo
```

1. Click **Start session**, then **Play demo sermon**.
2. Scan the QR code with a phone on the **same Wi-Fi**, or click **Open phone page**.
3. Pick a language and watch the sermon arrive.

To use real AI translation, pick a provider under **Translation**, paste the church's API key and click **Save**. The demo sermon is then translated live into any of the offered languages. Claude uses `claude-opus-5-5` by default, with low effort for speed. A cheaper, faster model (such as `claude-haiku-5-5`) can be chosen in the **Model** list.

Tip: add `?lang=ar` (or `pl`, `ro`, …) to the link to skip the language picker. You can print one QR code per language.

## Run the relay on its own (internet mode)

```sh
npm run build -w @pentecost/listener   # the relay serves the phone page
PORT=8787 npm run start:relay
```

Put it behind HTTPS (for example Caddy or a cloud host), then choose **The internet** in the desktop app and enter its address.

## Develop

```sh
npm test            # relay and translation tests
npm run typecheck   # all packages
npm run dev:relay   # relay with reload, port 8787
npm run dev:listener  # phone page with hot reload on port 5173 (talks to dev:relay)
```

| Folder | What it is |
|---|---|
| `apps/desktop` | Electron operator app: pipeline, demo sermon, relay connection |
| `apps/relay` | WebSocket relay; also serves the phone page |
| `apps/listener` | Phone page (Svelte) |
| `packages/protocol` | Message types shared by all three |

## License

GPL-3.0-or-later.
