# Nemotron Streaming (local)

The plugin can use NVIDIA's **Nemotron 3.5 ASR Streaming 0.6B** locally through
[`transcribe.cpp`](https://github.com/handy-computer/transcribe.cpp). It is a
cache-aware FastConformer-RNNT model with native punctuation, capitalization,
language ID and low-latency streaming.

Audio never leaves the computer. The model is downloaded once and then runs
offline.

## Models

| Model | Size | Notes |
|---|---:|---|
| `Q8_0` | 751 MB | Highest accuracy |
| `Q5_K_M` | 560 MB | Balanced default |
| `Q4_K_M` | 496 MB | Smallest and fastest |

The model transcribes 32 language-locales out of the box, including Spanish
(`es-ES`), English (`en-US`), Portuguese (`pt-BR`), Russian (`ru-RU`), Chinese
(`zh-CN`) and French (`fr-FR`). Automatic language detection omits the language
hint; the runtime rejects the literal string `auto`. The plugin asks the loaded
model for its exact language list, so the selector only shows supported locales.

Indonesian is not one of the 32 locales. For Indonesian dictation, use
whisper.cpp or WhisperX.

> Custom vocabulary is not used by Nemotron yet. The glossary is applied to
> whisper.cpp and WhisperX only.

## Requirements

- **OpenCode Desktop** with GUI contract 1.22 (tested with 2.6.6).
- **ffmpeg**. The plugin can install it with `winget` on Windows,
  `pkexec`/`apt-get` on Linux, or Homebrew on macOS.
- **Windows**: Microsoft Visual C++ 2015–2022 Redistributable (x64), version
  14.40 or newer.
- **Optional GPU**: the npm build uses the **Vulkan** backend on Windows/Linux
  and **Metal** on Apple Silicon. If neither is available it falls back to CPU.
- **macOS**: microphone permission in **System Settings → Privacy & Security →
  Microphone → OpenCode**. Install ffmpeg with `brew install ffmpeg`.
- **Internet the first time** to download the GGUF from Hugging Face.

## Install from Settings

1. Open **Settings → Voice dictation**.
2. Choose **Nemotron Streaming (local)** as the dictation engine.
3. Choose the model (`Q8_0`, `Q5_K_M` or `Q4_K_M`).
4. Press **Download engine**. The row shows real progress and can be cancelled.
   The GGUF is verified against the Hugging Face SHA-256 metadata.
5. Press **Check Nemotron**.
6. Start dictating.

The model is stored in:

```text
Windows: %LOCALAPPDATA%\opencode-voice-dictation\nemotron\
Linux:   ~/.local/share/opencode-voice-dictation/nemotron/
macOS:   ~/Library/Application Support/opencode-voice-dictation/nemotron/
```

## Desktop: live previews and batch mode

On macOS and Linux, **Live transcription** starts ffmpeg on the local server.
Nemotron processes 240 ms chunks by default. On macOS the plugin uses
Whisper large-v3-turbo when the [optional local files](../FORK.md) are available.
Press **Send** to finish the recording and send the text, or **Keep text** to edit it.

On Windows, or with live transcription off, Desktop records a 16 kHz mono WAV
through its `Audio` service. It calls `nemotronTranscribe` once when you stop.

## TUI

The TUI uses Nemotron in **batch** mode: `/dictado` records a WAV, transcribes it
when you stop, and inserts the text. Live partial text in the TUI is a future
improvement.

> The TUI is currently Windows/Linux-only. macOS support is Desktop-only for now.

Open `/ajustes-voz` → **Motor de dictado** → `Nemotron Streaming (local)` and
install the model there if needed.

## Configuration

Initial values in `opencode.jsonc`:

```jsonc
"plugins": [
  {
    "package": "opencode-voice-dictation",
    "options": {
      "dictation": "nemotron",
      "nemotronModel": "q5_k_m",
      "chunkMs": 240,
      "language": "auto"
    }
  }
]
```

## Troubleshooting

| Symptom | Cause / solution |
|---|---|
| “Nemotron is not installed” | Settings → Voice dictation → **Download engine**. |
| “runtime unavailable” | The native `transcribe-cpp` package did not load. Reinstall the plugin and check the OpenCode server log. **For a local checkout, run `npm install` in the plugin folder.** On Windows, install the VC++ 2015–2022 Redistributable. |
| It uses CPU instead of the GPU | The Vulkan driver/loader is missing. Update the GPU driver. CPU still works. |
| The first transcription is slow | The model is loading. Later runs are faster. |
| No text appears | Check the microphone level and `ffmpeg`. In the TUI, run `/ajustes-voz` → **Comprobar Nemotron**. |
| Out of memory | Use `Q4_K_M` or `Q5_K_M` instead of `Q8_0`. |
| Windows blocks the native library | Allow the OpenCode plugin folder in antivirus/SmartScreen if you trust the package. |

## Privacy and license

- Audio is processed locally by `transcribe.cpp`.
- The model comes from Hugging Face; after the first download it works offline.
- The model is licensed under **OpenMDW-1.1**. The runtime is MIT.
- The plugin does not send audio to NVIDIA, Microsoft or any cloud service.
