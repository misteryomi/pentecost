# Plan: offline translation with no setup

**Goal:** a small church with an ordinary laptop clicks **Start**, and translation works without the internet and without installing anything else (no Ollama, no keys).

Status: plan, December 2026. Measured figures come from our own tests; the rest is from published sources, with what we could not verify marked.

## What we know

**Measured by us**
- TranslateGemma 4B (Google, made for translation) through Ollama on an Apple M4 Pro: **5 languages in 2.2 s** per sentence with the GPU. Processor only: **1.3–3.3 s per language**.
- A new sentence arrives about every **4 s**, so every language must finish in that time.
- TranslateGemma 4B **cannot do Yoruba**: it produced gibberish in other alphabets. The app now refuses to show text in the wrong script.

**From published research**
- **No small offline model has published evidence of good English→Yoruba translation under a license we can use.**
  - Meta's NLLB is the best published (chrF++ 25.5 for its 54B model), but it is **non-commercial** (CC-BY-NC).
  - Permissive small models are poor: M2M100 en→yo chrF 15.8; Opus-MT en→mul BLEU 8.8.
  - There is no Opus-MT English→Yoruba model.
- **Compressing models (quantization):** at 4 bits (Q4_K_M), quality mostly holds for widely spoken languages but **drops noticeably for low-resource languages like Yoruba**, and more so in smaller models. Going below 4 bits saves little space for a large quality loss.
- **Distillation works for Yoruba:** a 1.3B model fine-tuned on about 8,000 sentences translated by Claude matched a 54B model on Yoruba→English, for about **$46** of API cost ([Enis & Hopkins 2024](https://arxiv.org/abs/2404.13813)).

## Design

### Runtime: node-llama-cpp inside the app
- Runs GGUF models in-process: no Ollama, no separate install.
- It's the same engine family we already tested. It uses Metal on Macs, and **Vulkan on Windows laptops with Intel/AMD integrated graphics**, so most laptops get some GPU help without CUDA.
- Adds about 20 MB on Mac and about 110 MB on Windows (processor + Vulkan builds only).
- Maintained, MIT-licensed, and supports Electron with prebuilt binaries.

### Models: downloaded on first use, not bundled
| Tier | Model | Download | For |
|---|---|---|---|
| Standard (default) | TranslateGemma 4B, Q4_K_M | 2.5 GB | Most laptops with 12 GB+ memory |
| Light | Qwen 3.5 2B, Q4_K_M (Apache-2.0) | 1.3 GB | 8 GB laptops. **Benchmark against TranslateGemma first; quality unverified.** |

- Downloaded with progress, a checksum and resume. Each model's own license is shown, and nothing is bundled into the app's GPL code.
- Gemma 4 E2B looked attractive, but its file (3.1 GB) is bigger than TranslateGemma 4B's, so it doesn't help small laptops.

### Automatic hardware check
1. On first start, read the memory and graphics (node-llama-cpp reports GPU type and free video memory).
2. Pick a tier: under 10 GB of memory, Light; otherwise Standard.
3. **Calibrate for about 15 s:** translate three fixed sermon sentences and measure seconds per language.
4. Offer `floor(3 s ÷ seconds per language)` live languages, leaving 1 s spare in each 4 s window. Show it plainly: "This laptop can keep up with 3 languages live."
5. The operator orders the languages; the top ones are translated offline. Re-check if translations start falling behind.

### Yoruba
- **Now:** Yoruba goes through a cloud model only. It's opt-in, with a clear note that the text leaves the laptop. Without internet, Yoruba is shown as "unavailable offline", never as gibberish.
- **Next (worth doing):** build our own small English→Yoruba model by distillation.
  1. Collect 50,000–200,000 sermon-style English sentences.
  2. Translate them with the best cloud model. That's roughly $100–500 (our estimate) for all languages, much less for Yoruba alone.
  3. Fine-tune a small model: a ~75M-parameter Marian model (about 60 MB) or a 2B model with LoRA, for a few GPU-hours (under $50, estimated).
  4. **Yoruba speakers from the pilot church review it** before anyone else uses it. This review is the real bottleneck, and the church is our advantage.
  5. Check the licenses of any Yoruba training texts used.
- The same method can make small, fast models for the other languages, which would help the weakest laptops.

## Milestones
1. node-llama-cpp runtime + TranslateGemma 4B download + calibration. Replaces Ollama as the default offline option; Ollama stays available.
2. Benchmark Qwen 3.5 2B (and any newer small models) on our sermon sentences, with native speakers rating 20 sentences per language.
3. Yoruba: cloud-only routing and the "unavailable offline" label.
4. The distillation project for Yoruba, then for other languages if worthwhile.

## Not yet verified
- Speed of node-llama-cpp with Vulkan on a typical Windows laptop. This needs a test on a real church laptop.
- Qwen 3.5 2B translation quality.
- Published English→Yoruba scores for Gemma 4, Qwen 3.5 or TranslateGemma (none found).
- Our cost estimates for distillation.
