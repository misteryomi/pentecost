# Pentecost: live sermon translation (working name)

Free, open-source live translation for churches. The mixer feeds a desktop app, which turns speech into text and translates it. People scan a QR code, pick a language, and **read or listen** on their own phone in the browser. No app install and no account.

UI mock: `docs/mocks/index.html` (open in a browser)
Status: v0.2 built (2026-12-05): live speech-to-text on the laptop and AI translation with the church's key. See README.md.

---

## 1. Goals

- **Free for small churches.** The church brings its own AI key, or runs fully on the laptop. Our running costs stay near zero.
- **Works on a typical church laptop and network.** Degrades gracefully, and never takes the service down.
- **Built for multinational congregations.** The first target is churches in the UK and Europe whose members come from many countries. The pilot is our own church: a UK African church whose members include Arabic speakers, Europeans, Nigerians and others.
  - Priority languages: Arabic, Polish, Romanian, Portuguese, Spanish, French, Ukrainian, Farsi and Yoruba. Choose them from a survey of the pilot congregation.
  - **Right-to-left languages** (Arabic, Farsi) work properly everywhere: the phone app, the console and the captions.
  - African-language churches are a later market.
- **Church-aware.** Quoted verses come from real Bibles, and names and church words stay as they are.
- **Works alongside FreeShow, ProPresenter and OBS**, with no need to replace them.

- **Privacy by default (UK GDPR).** No audio or transcripts are stored unless the church turns it on. Listeners have no accounts. Only connection counts per language are collected. The church is the data controller; document this for church admins.

Not goals for v1: recording or archiving services, listener accounts, or a native mobile app.

## 2. System overview

```
 Mixer / mic
     │ audio
     ▼
┌──────────────────────── Desktop app (Electron) ─────────────────────────┐
│ Capture ─► Speech-to-text ─► Sentence splitter ─► Translate (per lang) ─► Voice (opt.) │
│                                         │                │                   │
│                                  Verse detector ──► Bible lookup (per lang)  │
│                                                                              │
│ Operator UI · glossary · cost meter · caption overlay page (OBS/FreeShow)    │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ text events + audio streams (per language)
                 ┌──────────────┴───────────────┐
                 ▼                              ▼
         Internet relay (default)       Local server on the laptop
         (we host, or self-host)        ("Church Wi-Fi only" mode)
                 │                              │
                 └──────────────┬───────────────┘
                                ▼
                    Listener web app (phones, via QR)
                    pick language → read and/or listen
```

**Key rule: translate (and synthesize speech) once per language, not once per listener.** Cost grows with the number of languages offered, not the number of people listening.

## 3. Components

### 3.1 Desktop app
- **Stack:** Electron + TypeScript. This matches FreeShow, which shares contributors, makes code reuse possible, and keeps behavior the same on Windows and Mac.
- **Audio capture:** choose the input device (a USB interface from the mixer, or a laptop mic), with a level meter and a 30-second test.
- **Speech-to-text:**
  - Default: on the laptop, with a streaming model through sherpa-onnx (FreeShow already does this with Nemotron) or whisper.cpp.
  - Fallback for weak hardware: a cloud speech-to-text service using the church's own key.
  - Detect the hardware at setup and recommend a mode. FreeShow #4010 shows Celeron-class laptops lag by minutes.
- **Sentence splitter:** turns the stream into translatable units using punctuation from the model, pauses, and a maximum length (about 25 words) so translation never waits too long.
- **Translator:** a provider layer (OpenAI, Anthropic, Google, OpenRouter, and local models).
  - Each request contains the new sentence, the last 3–5 sentences for context, the glossary, the target language and tone.
  - Run one request per language in parallel, and return results in order.
- **Verse detector:** spots references ("John 3:16", or a verse read word for word). Each language then gets the text from **its own Bible** rather than a translation. Bibles are public domain, or licensed copies the church imports.
- **Voice (optional):** speech is generated once per language and encoded as an audio stream.
- **Caption overlay page:** a transparent web page for a FreeShow Website or Caption item, ProPresenter, or an OBS browser source.

### 3.2 Delivery (two modes, same protocol)
- **Internet relay (default):** a small stateless server with rooms. The desktop app pushes to it and phones subscribe. It works on mobile data and survives poor church Wi-Fi. Self-hostable with Docker, or we host a free instance.
- **Church Wi-Fi only:** the desktop app runs the same server on the local network, and the QR code points to the laptop's address. Free and private, but only as good as the venue's Wi-Fi. Without HTTPS, some browser features aren't available (see 3.3).

### 3.3 Listener web app (phones)
- A small single-page app (Svelte or Preact) that loads quickly on low-end Android and over 3G.
- Pick a language, which is remembered. Shows the current text in large type and the previous lines smaller, with adjustable text size.
- **Reading:** text events over a WebSocket. On reconnect it catches up from the last received sequence number.
- **Listening:** an `<audio>` element playing a **continuous per-language MP3/Opus HTTP stream**. This is chosen because iOS keeps a real audio stream playing when the screen locks, while having the phone read text aloud stops. FreeShow already ships an Icecast sender (`src/electron/audio/IcecastSender.ts`) we can learn from.
- Fallback when we don't generate voice: the phone's built-in voice, which only works with the screen on and only where the phone has a voice for that language.
- Keeps the screen awake while reading, if supported. No accounts and no tracking. We count connections per language and nothing else.

### 3.4 Protocol (`packages/protocol`)
```ts
// desktop → relay → phones (one channel per room + language)
type Caption = {
  seq: number            // monotonically increasing per room
  lang: string           // BCP-47, e.g. "yo", "fr", "en" (source)
  text: string
  final: boolean         // false = source text still being spoken
  verse?: { ref: string; bible: string }  // when text is Bible text
  ts: number
}
// audio: GET /r/:room/audio/:lang  → continuous audio/mpeg stream
```

## 4. Model and licensing notes (check before shipping)
| Need | Options | Watch out |
|---|---|---|
| Speech-to-text (local) | sherpa-onnx streaming models, whisper.cpp | Accuracy on African-accented English; speed on old CPUs |
| Translation (key) | Church's own key: OpenAI, Anthropic, Google, OpenRouter | Quality differs by language. Test with native speakers |
| Translation (local) | MADLAD-400 (Apache-2.0), NLLB-200 | **NLLB is CC-BY-NC (non-commercial).** Needs legal review even for a free app |
| Voice | Church's key (cloud speech), Piper, Meta MMS-TTS | Good for the main European languages and Arabic; patchier for Yoruba and Tigrinya. **MMS is CC-BY-NC** |
| Bibles | Public domain: KJV, WEB, BSB, Arabic Van Dyck (1865), Polish Biblia Gdańska, Romanian Cornilescu (1924), Portuguese Almeida (older edition), Louis Segond 1910, Reina-Valera 1909, Bibeli Mimọ (1880s) | Check each edition's status. Most modern translations are copyrighted, so import only |

## 5. Risks to test first (spikes, before building features)
1. **Audio on a locked iPhone:** does the per-language stream keep playing with the screen locked, on iOS Safari and Android Chrome?
2. **Delay from speech to phone:** target ≤ 3 s for text and ≤ 5 s for audio, on a mid-range laptop.
3. **Translation quality for the pilot's languages** (Arabic, Polish, Romanian, Portuguese, Yoruba): a blind comparison of the hosted AI models and MADLAD on 50 real sermon sentences, rated by native speakers from the congregation.
4. **Weak laptops:** how well local speech-to-text runs on a 4-core Celeron with 8 GB RAM.
5. **The preacher's accent and switching languages:** speech-to-text accuracy for African-accented English, including moments when the preacher switches into Yoruba or another language mid-sermon.

## 6. Plan
- **v0.1 (prove the pipeline):** a fake transcript → desktop → relay → phone shows text in 2 languages, joined by QR code.
- **v0.2 (real input):** mixer audio, local speech-to-text, translation with the church's key, the operator console, and the glossary.
- **v0.3 (listening):** per-language voice and audio streams (depending on spike 1 above).
- **v0.4:** Bible verse lookup per language, the "Church Wi-Fi only" mode, and the caption overlay for FreeShow and OBS.
- **v0.5:** fully local translation, and a hardware check at setup.

## 7. Repo layout (proposed)
```
apps/desktop      Electron app (operator)
apps/listener     phone SPA
apps/relay        room relay server (Node; Docker image)
packages/protocol shared types + message schema
packages/ai       provider layer: speech-to-text / translation / voice
packages/bibles   Bible import, reference parsing, verse lookup
```
License: **GPL-3.0**, to stay compatible with FreeShow and allow code to move between the projects. Consider AGPL-3.0 for `apps/relay`.
