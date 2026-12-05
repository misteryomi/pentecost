# Translating for free (or almost free)

Pentecost turns the sermon into text on your own computer, which is always free. Translating that text needs an AI model. You don't need a subscription. Pick one of these options under **Translation › Translated by**.

| Option | Cost | Internet? | Good for |
|---|---|---|---|
| **Google AI Studio (free tier)** with a Gemma model | Free | Yes | Most churches: start here |
| **Ollama on this computer** | Free | No | Churches with a recent Mac, or that need to work offline |
| **Ollama Cloud**, Claude, OpenAI, OpenRouter | Pay per use, from about **$0.10 an hour** | Yes | Churches that want the best quality, or more than the free limits |

An hour of sermon into five languages is about 700 short requests. At around $0.10 an hour, a weekly two-hour service costs roughly $10 to $15 a year.

These figures come from the providers' price lists and published limits as of December 2026. Free limits can change, so check your provider's page.

---

## Option 1: Google AI Studio (free)

1. Go to **https://aistudio.google.com/apikey** and sign in with a Google account. A church account is better than a personal one.
2. Click **Create API key** and copy it.
3. In Pentecost, choose **Google AI Studio (free tier)**, paste the key and click **Save**.
4. Pentecost picks a **Gemma** model for you. Gemma models have much higher free limits than Gemini models.

Good to know:
- **Limits:** the free tier allows a limited number of requests per minute and per day. For Gemma models that is reported as about 30 a minute and 14,400 a day, more than a Sunday needs. Google no longer publishes the exact numbers, so if translations start failing with "rate limit", switch to a paid option for that service.
- **Privacy:** for users in the **UK, the EU and Switzerland**, Google applies its paid-service data terms to the free tier, so the sermon text isn't used to train Google's models. Elsewhere, free-tier text may be used for training and seen by reviewers.
- **One key per church.** Don't share keys between churches.

## Option 2: Ollama on this computer (free, offline)

Ollama is a free app that runs AI models on your own computer. Nothing leaves the building.

1. Download Ollama from **https://ollama.com/download** and install it. Use this official download. A Homebrew-installed Ollama (`brew install ollama`) could not load TranslateGemma in our test (version 0.40.21).
   - **Windows:** run `OllamaSetup.exe`. Needs Windows 10 (22H2) or newer.
   - **Mac:** open the download, drag Ollama to Applications, and open it. Needs macOS 14 or newer.
2. Open Ollama. It runs quietly in the background, with an icon in the menu bar or system tray.
3. In Pentecost, choose **Ollama on this computer**. Pentecost finds it automatically. If it says Ollama isn't running, open Ollama and click **Check again**.
4. Click **Download** next to a model:
   - **translategemma:4b** (3.3 GB): recommended. Made by Google for translation, and fine on most laptops.
   - **translategemma:12b** (8.1 GB): better translations. Needs 16 GB of memory; best on a Mac with Apple silicon (M1 or later).
   - **gemma4:e4b** (about 7 GB): a general model that translates all languages in one go. Needs 12 GB of memory.

**Be realistic about speed.** Live translation must keep up with the preacher. With Pentecost's sentence splitting, a new sentence arrives about every 4 seconds, and every language has to be done before the next one.

What we measured with `translategemma:4b` on real sermon sentences (December 2026):

| Computer | Time per sentence | Keeps up with |
|---|---|---|
| Mac with Apple M4 Pro | 0.4 s for 1 language, 2.2 s for 5 | 5 languages, with room to spare |
| Same Mac, processor only (no graphics) | 1.3 to 3.3 s per language | 1 language, maybe 2 |

A typical church Windows laptop without a graphics card is slower than that Mac's processor, so plan on **one language**. If translations fall behind, offer fewer languages, or use Option 1 for the service. Test on your own computer before a Sunday: start a session, play the demo sermon, and watch the transcript.

## Option 3: Pay per use

If you want the best quality, or need more than the free limits:
- **Ollama Cloud** (https://ollama.com/settings/keys): Gemma 4 for about $0.10 an hour. Ollama says it keeps no copy of the text. Servers are mainly in the US, sometimes Europe.
- **Claude** (Anthropic), **OpenAI**, **OpenRouter**: choose a small, fast model in the **Model** list (for example `claude-haiku-5-5` or a `nano`/`mini` model) for about $0.10 an hour. Larger models translate better, but cost more and are slower.

Every provider bills per use, so you only pay for the services you translate. Most let you set a monthly spending limit; set one.

---

## Languages: what to expect

- Arabic, Farsi, Polish, Romanian, Portuguese, Spanish, French, Ukrainian, Italian and Chinese are all handled well by the recommended models.
- **Yoruba:** `translategemma:4b` **cannot** translate into Yoruba. In our test it produced gibberish in other alphabets. Pentecost spots this and shows nothing rather than nonsense. For Yoruba, use a cloud option and ask a Yoruba speaker to check it before you rely on it.
- Small models also take liberties. In our test, `translategemma:4b` sometimes added a phrase that wasn't said, wrote "Isus" (Jesus) where "Hristos" (Christ) was meant, or kept a word like "Grace" untranslated as if it were a name. It translates each sentence on its own, without the surrounding sentences or your list of words to keep.
- Whatever you choose, **ask native speakers to read along for the first few services** and tell you what sounds wrong. Add names and church words to **Keep these words as they are**.

## Models to avoid

Some free models have licenses that don't allow use in an app like this, or exclude the UK:
- **Aya** and **Tiny Aya** (Cohere), and **NLLB** (Meta): non-commercial licenses.
- **Hunyuan-MT / HY-MT** (Tencent): the license excludes the UK and the EU.
