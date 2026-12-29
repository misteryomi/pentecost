# Pentecost (working name)

Free, open-source live sermon translation for churches. The sound desk feeds a laptop, the laptop turns the sermon into text and translates it, and people follow on their own phones in their own language. They scan a QR code: no app and no account.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the plan and [docs/mocks/index.html](docs/mocks/index.html) (open it in a browser) for the UI mocks.

## Status: v0.1 (proves the plumbing)

What works:
- **Desktop app** (Electron): session settings, choice of languages, a QR code for phones to join, a live transcript, and listener counts per language.
- **Demo sermon**: stands in for the microphone. It "speaks" a short sermon word by word, with prepared translations into Arabic, Polish, Romanian, Portuguese and Spanish. Bible verses come from each language's own public-domain Bible.
- **Relay**: passes captions from the desktop to phones. It can run inside the desktop app ("Church Wi-Fi only") or on its own server ("The internet"). Phones that join late or lose signal catch up.
- **Phone page**: language picker, live text with the newest line largest, Bible verse cards, the English as it is spoken, right-to-left layout for Arabic and Farsi, adjustable text size, keeps the screen on, and reconnects on its own.

Since v0.2:
- **Live speech**: choose the sound-desk input under **Sound in**, download the speech model once (about 680 MB), then click **Start listening**. Speech becomes text on the laptop itself, with NVIDIA's multilingual Nemotron streaming model through sherpa-onnx, in a separate process. No audio leaves the computer. Sentences are cut at sentence ends, at pauses, or at a comma when someone talks for a long time without stopping. On an Apple M4 Pro it runs about 19× faster than real time. The model choice and its pinned checksums come from FreeShow, which tested it on sermon recordings. It doesn't run on Intel Macs yet.
- **AI translation with the church's own key**: Claude (Anthropic), OpenAI, Google AI Studio (Gemini, or Gemma on the free tier), OpenRouter, Ollama Cloud, or Ollama running on the laptop. Local Ollama is detected automatically, and TranslateGemma (one language per request) is supported. Only languages someone is following are translated (just the first one while nobody is). Each sentence goes into all of them in **one** request, with the previous few sentences as context and a list of words to keep as they are (names of people, the church and ministries). Keys are checked with the provider before they are saved, and are kept encrypted in the operating system's keychain.

Not yet: spoken audio for listeners (v0.3), Bible verse lookup for live speech, and the per-language audio streams.

## Install

Installers for Mac (Apple silicon), Windows and Linux are built by GitHub Actions; see [docs/releasing.md](docs/releasing.md). They are unsigned during the pilot, so the operating system will ask for confirmation the first time.

## Try it from source

Requires Node 20.19 or newer.

```sh
npm install
npm run demo
```

1. Click **Start session**, then **Play demo sermon**, or **Start listening** to use the microphone or sound desk.
2. Scan the QR code with a phone on the **same Wi-Fi**, or click **Open phone page**.
3. Pick a language and watch the sermon arrive.

To use real AI translation, pick a provider under **Translation**. **It can be free:** a free Google AI Studio key with a Gemma model, or Ollama on the laptop (detected automatically, with one-click model downloads). See [docs/free-translation.md](docs/free-translation.md) for a guide written for church volunteers. Paid options cost about $0.10 an hour of sermon. For a key-based provider, paste the church's API key and click **Save**. The demo sermon is then translated live into any of the offered languages. Claude uses `claude-opus-5-5` by default, with low effort for speed. A cheaper, faster model (such as `claude-haiku-5-5`) can be chosen in the **Model** list.

Tip: add `?lang=ar` (or `pl`, `ro`, …) to the link to skip the language picker. You can print one QR code per language.

## Run the relay on its own (internet mode)

```sh
npm run build -w @pentecost/listener   # the relay serves the phone page
PORT=8787 npm run start:relay
```

Put it behind HTTPS (for example Caddy or a cloud host), then choose **The internet** in the desktop app and enter its address.

## Develop

```sh
npm test            # relay, translation, Ollama and sentence-splitting tests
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
