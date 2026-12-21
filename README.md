<p align="center">
  <img src="https://raw.githubusercontent.com/evious/opencode-voice-dictation/main/images/readme-icon.png" width="88" alt="OpenCode Voice Dictation">
</p>

<h1 align="center">Voice dictation for OpenCode</h1>

<p align="center">
  <strong>Dictate prompts and hear replies in the editor</strong><br>
  Windows · Linux · macOS · 99 dictation languages · local-first
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/opencode-voice-dictation"><img alt="npm version" src="https://img.shields.io/npm/v/opencode-voice-dictation?color=8b7cf6"></a>
  <a href="https://www.npmjs.com/package/opencode-voice-dictation"><img alt="npm downloads" src="https://img.shields.io/npm/dm/opencode-voice-dictation"></a>
  <a href="https://github.com/evious/opencode-voice-dictation/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/evious/opencode-voice-dictation/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/evious/opencode-voice-dictation/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/evious/opencode-voice-dictation"></a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/evious/opencode-voice-dictation/main/images/readme-hero.png" alt="Dictate and Read pills above the OpenCode composer" width="100%">
</p>

**[Fork v0.26.0](FORK.md)** adds live previews and Send while recording on macOS
and Linux Desktop. For attachments, use Desktop's native Send arrow. The npm
package and badges above refer to the [upstream project](https://github.com/evious/opencode-voice-dictation).

An [OpenCode](https://opencode.ai) V2 plugin that adds voice to the desktop app
and the TUI. Dictate with Win+H, `System.Speech`, whisper.cpp, WhisperX or
Nemotron; read the last response with Edge neural voices or the system voices.
Audio stays local except for the optional Edge voice.

> **Desktop:** This fork requires GUI contract 1.22 and was tested on OpenCode
> 2.6.6. See [Compatibility](#compatibility).

- **Dictation**: click the pill and Windows 11 voice typing (Win+H) opens,
  writing into the prompt with its neural engine. You can also use the offline
  `System.Speech` engine from Settings.
- **Read aloud**: press “Read” and the last response is spoken.
- **TUI**: `/dictado`, `/leer`, and `/pausar` in the terminal. On Windows it can
  use Win+H, whisper.cpp or Nemotron; on Linux it uses whisper.cpp or Nemotron.
  Also `<leader>d`, `<leader>v`, `<leader>p`, and `Ctrl+Space` or `F8` to start
  or stop dictation.
- **Offline engines**: `System.Speech`, whisper.cpp and Nemotron work without
  internet. whisper.cpp runs on the CPU on Windows and Linux without WSL or
  Python. See [the guide](https://github.com/evious/opencode-voice-dictation/blob/main/docs/whispercpp.md).
- **Nemotron Streaming (local)**: GPU/CPU local transcription. Downloads a GGUF
  model once; audio stays local. macOS and Linux Desktop show live text by
  default. Windows and the TUI transcribe on stop. See [the guide](docs/nemotron.md).
- **No clipboard on Desktop**: read-aloud uses `composer.insert()` at the cursor
  position, without stealing focus or simulating `Ctrl+V`. The Linux TUI can use
  the clipboard to insert dictation when there is no prompt API.
- **Natural speech**: Edge neural voices in every language Microsoft offers, with
  fallback to system voices when there is no internet.
- **Multilingual**: dictation with whisper.cpp and WhisperX covers 99 languages,
  Nemotron covers its 32 production locales, and Edge read-aloud covers the
  locales Microsoft offers. The default is Automatic, which follows OpenCode's
  language.
- **Local WhisperX (advanced)**: dictation with WhisperX in WSL and an NVIDIA
  GPU. See [the guide](https://github.com/evious/opencode-voice-dictation/blob/main/docs/whisperx.md).
- **Windows, Linux and macOS**: the app declares `os: ["windows", "linux",
  "macos"]`. macOS currently uses Nemotron Streaming locally; the TUI is still
  Windows/Linux-only.

> **First run:** after installing, approve the plugin when OpenCode asks to
> enable it (it lists its source and the `process`, `microphone` and
> `server-write` capabilities). If it is not listed, open
> **Settings → Extensions → Plugins** and press **Reload**. Then open
> **Settings → Voice dictation** to choose the engine and download
> whisper.cpp/ffmpeg if needed. On Windows, Win+H works without downloading
> anything. In the TUI, use `/ajustes-voz`.

## See it in action

| Dictation states | Six interface languages |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/evious/opencode-voice-dictation/main/images/readme-states.png" width="420" alt="Dictate, recording and transcribing states"> | <img src="https://raw.githubusercontent.com/evious/opencode-voice-dictation/main/images/readme-ui-languages.png" width="420" alt="Interface language selector with six languages"> |

| 99 dictation languages | TUI settings |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/evious/opencode-voice-dictation/main/images/readme-dictation-languages.png" width="420" alt="Dictation language selector"> | <img src="https://raw.githubusercontent.com/evious/opencode-voice-dictation/main/images/readme-tui.png" width="420" alt="TUI settings menu"> |

## Languages

- **Interface**: Español, English, Português, Русский, 中文 (simplified) and
  Français. Automatic follows OpenCode.
- **Dictation**: whisper.cpp and WhisperX accept Whisper's 99 languages;
  Nemotron accepts its 32 production locales; System.Speech lists the
  recognizers installed in Windows; Win+H follows the Windows language.
- **Read aloud**: every voice Edge offers, filtered by the reading language.
  System voices depend on what the OS has installed.
- The language of reading and the language of dictation are separate settings,
  so you can read in one language and dictate in another.
- **Custom vocabulary** (global and per project) is available for whisper.cpp
  and WhisperX. Edit it from the **Terms** pill on Desktop, or from
  `/ajustes-voz` (`/voice-settings`) in the TUI. Nemotron is tuned for local
  GPU/CPU transcription and does not
  use the glossary yet.

- **The 99 languages apply to dictation.** Read-aloud is a separate catalog:
  Edge neural voices cover the locales Microsoft offers, and system voices
  depend on what the OS has installed. A language can be available for dictation
  without a matching Edge voice.
- For mixed-language dictation (for example Indonesian with English technical
  terms), prefer `small-q5_1` or larger and add the phrases to the project
  glossary. Nemotron's 32 locales do not include Indonesian; use whisper.cpp or
  WhisperX for Indonesian.

## Quick install

Install this fork from GitHub. If you already have a local checkout configured,
update it in place so Desktop loads only one copy.

```bash
opencode plugin add 'github:teslashibe/opencode-voice-dictation#v0.26.0'
```

Approve the plugin in OpenCode Desktop (or **Settings → Extensions → Plugins →
Reload**) and open the TUI again. The plugin is registered in the global
`opencode.json(c)` of the environment where you run the command.

For live previews, select **Nemotron Streaming (local)** and enable **Live
transcription**. See [the fork guide](FORK.md) for optional Whisper acceleration.

### After installing: first run

You do not need to edit `opencode.json` or install whisper.cpp by hand. The
plugin can download the engine, model, and ffmpeg from its own settings.

| Environment | First steps |
|---|---|
| **Windows Desktop** | Win+H works out of the box. For local/offline dictation: **Settings → Voice dictation → Dictation engine → `whisper.cpp` → Install ffmpeg → Download engine → Check**. |
| **Linux Desktop** | `whisper.cpp` is the default engine. Open **Settings → Voice dictation**, press **Install ffmpeg** if needed, choose a model, press **Download engine**, then **Check**. |
| **Windows TUI** | Open `/ajustes-voz` → **Motor de dictado** → `whisper.cpp`. Install ffmpeg, choose the microphone, and press **Install whisper.cpp**. Win+H remains the zero-setup option. |
| **Linux TUI** | Open `/ajustes-voz` and check/install whisper.cpp and ffmpeg. The first `/dictado` also offers to download what is missing. |
| **Nemotron (Desktop/TUI)** | Settings → Voice dictation → `Nemotron Streaming (local)` → **Download engine**. Use **Live transcription** on macOS or Linux Desktop for previews. |
| **macOS Desktop** | Install `ffmpeg` with `brew install ffmpeg`, grant microphone access, choose `Nemotron Streaming (local)`, and download the model. Apple Silicon uses Metal; Intel uses CPU. |

**Desktop downloads only when you press the button.** The TUI offers a download
dialog when you dictate without the engine installed.

The first download needs internet. Binaries come from the official
`ggml-org/whisper.cpp` releases and models from Hugging Face. Audio stays local.

## TUI (terminal)

The package exports a TUI part for Windows and Linux. Dictate and listen to the
last response without leaving the terminal:

<p align="center">
  <img src="https://raw.githubusercontent.com/evious/opencode-voice-dictation/main/images/readme-tui.png" alt="TUI settings menu" width="70%">
</p>

| Command | Shortcut | Action |
| --- | --- | --- |
| `/dictado` (`/dictate`) | `<leader>d` (`Ctrl+X`, then `D`), `Ctrl+Space` or `F8` | Windows: Win+H, whisper.cpp or Nemotron. Linux: whisper.cpp or Nemotron. |
| `/leer` (`/read`) | `<leader>v` (`Ctrl+X`, then `v`) | Reads the last response. If it is already reading, stops it. |
| `/pausar` (`/pause`, `/pausa`) | `<leader>p` (`Ctrl+X`, then `p`) | Pauses or resumes reading. |
| `/ajustes-voz` (`/voice-settings`) | — | TUI settings menu: model, language, insertion, voice, rate, etc. |

**Direct shortcut:** `Ctrl+Space` and `F8` both start and stop dictation, so on
Linux/WSL you can use whichever your terminal delivers. `<leader>d` (`Ctrl+X`,
then `D`) always works. Remap `voice-dictation.tui.dictate-direct` in `cli.json`
if you prefer another key.

A clickable row appears above the composer:

```
🎤 Dictate │ 🔊 Read │ ⏸ Pause
```

- `Dictate` records/transcribes on Linux or opens Win+H on Windows.
- `Read` reads the last response; if it is reading, stops it.
- `Pause` appears while reading and pauses/resumes.
- If the terminal does not send mouse events, use the commands and shortcuts.

The button labels follow the interface language selected in Settings. With the
Spanish interface they are `🎤 Dictar │ 🔊 Leer │ ⏸ Pausar`.

**Windows**: read-aloud uses Edge and falls back to System.Speech (SAPI) if it
fails. `/pausar` works with Edge; SAPI has no real pause. Dictation can use Win+H
or native `whisper.cpp`, selected in `/ajustes-voz`.

**Linux**: the TUI records with `ffmpeg` (PulseAudio/ALSA) or `arecord`,
transcribes with whisper.cpp over RPC, and inserts the text into the prompt.
Read-aloud uses Edge and `ffplay`/`mpv`; if Edge fails, it uses `spd-say` or
`espeak-ng`. The OpenCode server must run on Linux for these Linux paths.

Linux requirements:

```bash
sudo apt install -y ffmpeg xdotool xclip
# optional, for the fallback voice:
sudo apt install -y speech-dispatcher espeak-ng
```

- `ffmpeg`: required for recording and for whisper.cpp.
- `xdotool` + `xclip`: automatic insertion on X11. On Wayland: `wtype` +
  `wl-clipboard`.
- `spd-say` or `espeak-ng`: fallback read-aloud without Edge.
- A downloaded whisper.cpp model; if it is missing, the TUI offers to download
  it.

**WSL**: works for recording (WSLg/PulseAudio), transcription, and playback.
Because Windows Terminal is not an X11 window, insertion uses the Windows
clipboard + `SendKeys`, not `xdotool`.

Options in `opencode.jsonc`:

```jsonc
"plugins": [
  {
    "package": "opencode-voice-dictation",
    "options": {
      "model": "base-q5_1",
      "language": "auto",
      "maxSeconds": 60,
      "insert": "auto",
      "engine": "edge",
      "locale": "auto",
      "readLanguage": "auto",
      "terms": "",
      "dictation": "winh",
      "micDevice": "",
      "threads": 0,
      "nemotronModel": "q5_k_m",
      "chunkMs": 240
    }
  }
]
```

- `insert`: `auto` (appendPrompt → xdotool/clipboard), `type`, `clipboard`, or
  `append`.
- `engine`: `edge` or `system` (forces the local voice).
- `maxSeconds`: recording limit (5–300).
- `voice`, `rate`, `skipCode`: same as in the GUI.
- `locale`: initial interface language (`auto`, `es`, `en`, `pt`, `ru`, `zh`,
  `fr`). The value chosen in `/ajustes-voz` or in Desktop is shared and takes
  precedence.
- `language`: dictation language. `auto` follows the interface language in the
  TUI. Accepts any base code the selected engine supports (`es`, `en`, `ru`,
  `zh`, `fr`, …).
- `readLanguage`: language used to choose the reading voice. `auto` follows the
  interface language in the TUI.
- `terms`: global vocabulary for whisper.cpp, comma-separated. Project terms are
  stored per workspace in the TUI store. It biases recognition; it is not a
  guarantee. Nemotron does not use it.
- `dictation`: Windows: `winh`, `whispercpp` or `nemotron`; Linux: `whispercpp` or
  `nemotron`.
- `micDevice`: Windows only. DirectShow microphone name; empty selects the first
  available device.
- `threads`: whisper.cpp threads. `0` uses about 80 % of the available CPUs
  (max 16). Set `2`, `4`, `8`, `12`, `16`, etc. to override it.
- `nemotronModel`: `q8_0`, `q5_k_m` or `q4_k_m`.
- `chunkMs`: Nemotron streaming chunk in milliseconds (`240`, `480`, `1120`).

You can also change these options without editing JSON from `/ajustes-voz`. The
menu saves to the TUI's durable store; `opencode.jsonc` only seeds the values
the first time. “Reset” applies the current `opencode.jsonc` options again. TUI
dictation and read-aloud settings are independent from OpenCode Desktop; the
**interface language** is not: choose it in `/ajustes-voz` → **Interface
language**, and it is the same as Desktop → Settings → Voice dictation.

### Long dictations

If the TUI shows `[Pasted ~N lines]` or “pasted N lines,” it is compacting the
paste. To see the full text and correct it before sending, edit the **TUI's
`cli.json`** (not `opencode.jsonc`):

- Linux: `~/.config/opencode/cli.json`
- Windows: `C:\Users\<user>\.config\opencode\cli.json`
- If you use `XDG_CONFIG_HOME`: `$XDG_CONFIG_HOME/opencode/cli.json`

```json
{
  "prompt": {
    "paste": "full"
  }
}
```

It reloads live, without restarting the TUI. If the file does not exist, create
it with that content. You can also see the path from `/ajustes-voz` → **Show
full dictation text**. The plugin does not modify that file.

Full guide: [`docs/tui.md`](https://github.com/evious/opencode-voice-dictation/blob/main/docs/tui.md).

## Compatibility

The Desktop GUI is a Psychoscript plugin (`gui/plugin.toml`, contract `1.22`,
CommonJS source loaded directly by OpenCode Desktop; no `.cjs` bundle). It was
tested with OpenCode **2.6.6**. The GUI plugin API is experimental
(`gui-experimental`) and may change between OpenCode versions.

| Plugin version | OpenCode version | Desktop GUI format |
|---|---|---|
| `0.26.0` (this fork) | **2.6.6** tested | Psychoscript contract `1.22` |
| `0.25.x` (upstream) | **2.6.1+** | Psychoscript `gui/plugin.toml` + CommonJS `.js` |
| `0.24.x` (legacy) | 2.5.x or older | Electron bundle `dist/gui-experimental.cjs` |

Prefer keeping OpenCode on its current version and updating the plugin. If you
must stay on an older OpenCode (2.5.x or earlier), install the previous plugin
line instead:

```bash
opencode plugin add opencode-voice-dictation@0.24.5
```

The server RPC part and the TUI part keep the same API; only the Desktop GUI
entry changed (`./gui-experimental` now resolves to `gui/plugin.toml`).

## How it works

```
┌─ Window half (gui/init.js) ───────────────────┐
│ ComposerPill 🎤  →  toggle()                  │
│         ↑                                     │
│    "final" event  →  Composer.InsertText      │
└───────────────┬───────────────────────────────┘
                │ host Process service
┌───────────────▼───────────────────────────────┐
│ powershell.exe -EncodedCommand <script>       │
│   System.Speech + DictationGrammar            │
│   one JSON line per recognized phrase         │
└───────────────────────────────────────────────┘
```

The GUI host has no DOM or Node APIs, so the window half uses OpenCode's
`Process` service to supervise `powershell.exe`, `Audio` for capture and
playback, `Server.RpcAsync` for the server RPCs, and `Store` for settings.

With the default engine (`Windows Voice Typing`) the flow is shorter: the pill
focuses the composer, the host `Process` service sends `Win+H` with
`keybd_event`, and Windows writes directly into the field. The plugin does not
transcribe or touch the text.

On Linux and macOS, live mode runs ffmpeg on the local OpenCode server.
The window polls for previews. Batch mode uses the host `Audio` service to
capture a 16 kHz WAV and sends it to the selected engine on stop.

## Requirements

**Windows**

- OpenCode Desktop **2.6.1+** on **Windows 10/11**.
- Node.js 22 or newer to build (development only).
- A **speech recognition language pack** installed:
  Settings → Time & language → Language & region → (language) → Options →
  Speech recognition. The display language pack alone is not enough.
- A default microphone configured.
- Optional native `whisper.cpp`: download the engine and model from Settings.
  It requires `ffmpeg`; the plugin can install it with `winget`.

**Linux (Ubuntu)**

- OpenCode Desktop **2.6.1+**.
- **ffmpeg required**: it converts the WebM recording to WAV. The plugin detects
  it and offers **Install ffmpeg** in Settings; if it cannot, it shows the
  command. Manual install:
  ```bash
  sudo apt install -y ffmpeg
  ```
- `glibc` compatible with the official `whisper.cpp` binary (Ubuntu 22.04+).
- A microphone the app can access. The first dictation downloads the binary
  (~10 MB) and the model (`base-q5_1`, 57 MB) from Settings.

**macOS**

- OpenCode Desktop **2.6.1+** on macOS.
- **ffmpeg**:
  ```bash
  brew install ffmpeg
  ```
- `Nemotron Streaming (local)` with the model downloaded from Settings.
- Microphone permission: **System Settings → Privacy & Security → Microphone →
  OpenCode**.
- Apple Silicon uses the Metal backend; Intel uses CPU.

Quick check in PowerShell:

```powershell
Add-Type -AssemblyName System.Speech
[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() |
  ForEach-Object { $_.Culture.Name }
```

## Build

There is no GUI bundle to build: OpenCode Desktop loads `gui/plugin.toml` and
the CommonJS `.js` files under `gui/` directly. To develop:

```bash
npm install
npm run typecheck
npm test
```

Run OpenCode Desktop with `--plugin-hot` to reload the GUI files on save, or
press **Reload** in **Settings → Extensions → Plugins**.

## Manual install (development)

1. Copy the plugin folder with `package.json`, `src/` and `gui/` (including
   `gui/plugin.toml`, `gui/init.js`, `gui/*.js` and `gui/icons/*.svg`). Run
   `npm install` there if you use the local server engines (Edge TTS,
   whisper.cpp, Nemotron).

2. Add the folder to the desktop app's **global** `opencode.json(c)`
   (`C:\Users\<user>\.config\opencode\opencode.jsonc`):

   ```jsonc
   {
     "plugins": ["C:\\Users\\<user>\\opencode-plugins\\voice-dictation"]
   }
   ```

   The desktop app only reads GUI plugins from the global `opencode.json(c)`,
   not from `cli.json`.

3. Open **Settings → Extensions → Plugins** and press **Reload** if needed.
   Check that `voice-dictation` appears and accept the enable prompt listing its
   capabilities (`process`, `microphone`, `server-write`). If it does not appear,
   check the path and the app logs. Restart OpenCode Desktop if it cached the
   old `package.json` exports.

> If you build in WSL, copy the folder to a Windows path. The app cannot load
> the GUI part from a Linux path.

## Usage

| Action | How |
|---|---|
| Start / stop dictation | Click the 🎤 pill above the composer |
| Dictation shortcut | `Ctrl+Shift+M`, `Ctrl+Shift+D` or `Ctrl+Space` (configurable in Settings → Keybinds) |
| TUI dictation shortcut | `<leader>d` (default `Ctrl+X`, then `D`), `Ctrl+Space` or `F8` |
| Dictation command | `/dictado` in the prompt |
| Custom vocabulary | Desktop: **Terms** pill next to Dictate/Read, or Settings → Voice dictation → Global/Project vocabulary. TUI: `/ajustes-voz` (`/voice-settings`) → **Global terms** / **Project terms**. Whisper engines only. |
| Read the last message | Click the “Read” pill, or press `Ctrl+Shift+L` |
| Read command | `/leer` in the prompt |
| Settings | Settings → Voice dictation, or the palette: “Voice dictation settings” |

The microphone pill shows the state: `Dictate`, `Starting…`, `Listening…`
(System.Speech), `Dictating…` (Win+H), and `Retry dictation` if something fails.
The labels follow the selected interface language.

The “Read” pill changes to `Reading…`. While reading, pressing it opens a menu
with **Pause / Resume**, **Read again**, and **Stop**. Pause continues exactly
where it left off. Dictating stops read-aloud and reading stops dictation, so
the microphone does not capture the speaker's voice.

Text is inserted at the cursor position. If there is already text and it does
not end with a space, a separating space is added (configurable).

## Dictation engines

| Engine | Requirements | Status |
|---|---|---|
| Windows Voice Typing (Win+H) | Windows 11, internet | Default on Windows |
| System.Speech | Windows, offline | Available |
| Local WhisperX (WSL) | WSL2 + Python + CUDA + NVIDIA | Advanced · [guide](https://github.com/evious/opencode-voice-dictation/blob/main/docs/whisperx.md) |
| Native `whisper.cpp` | Windows/Linux, CPU, one-time download | Default on Linux; optional on Windows · [guide](https://github.com/evious/opencode-voice-dictation/blob/main/docs/whispercpp.md) |
| Nemotron Streaming (local) | Windows/Linux/macOS, CPU/Vulkan/Metal, 496–751 MB model | Optional · [guide](https://github.com/evious/opencode-voice-dictation/blob/main/docs/nemotron.md) |
| Google Cloud Speech-to-Text | API key, internet | Roadmap |
| OpenAI (`gpt-4o-transcribe`) | API key, internet | Roadmap |
| Deepgram / AssemblyAI | API key, internet | Roadmap |

Choose the engine in **Settings → Voice dictation → Dictation engine**. On Linux
`whisper.cpp` and `Nemotron Streaming (local)` appear; on Windows you get Win+H,
System.Speech, WhisperX, whisper.cpp and Nemotron.

WhisperX, whisper.cpp and Nemotron are the only engines that require
installation: WhisperX needs WSL2, a Python venv with CUDA, and an NVIDIA GPU;
whisper.cpp and Nemotron are downloaded from Settings itself. The cloud engines
on the roadmap will only require an API key.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Interface language | Automatic | Español, English, Português, Русский, 中文, or Français. The same language in Desktop and TUI. Automatic follows OpenCode's language in Desktop; in the TUI it uses `locale` (Spanish by default). |
| Microphone | Automatic | Input device used for dictation. Refresh after connecting a new microphone. |
| Microphone level | — | Tests the selected microphone and shows its input level. |
| Dictation engine | Platform default | On Windows: Win+H, `System.Speech`, `Local WhisperX (WSL)`, native `whisper.cpp`, or `Nemotron Streaming (local)`. On Linux: `whisper.cpp` or Nemotron. On macOS: Nemotron. |
| Test Win+H | — | Windows only. Sends the shortcut and checks that Windows opens its dictation bar. |
| Language | Automatic | `System.Speech` only. Automatic prefers the OpenCode language and falls back to any installed recognizer. Manual picks a recognizer installed in Windows. |
| Minimum confidence | 0.4 | `System.Speech` only. Discards results with lower confidence. |
| Space before text | Yes | `System.Speech` only. Separates the dictation from what is already written. |
| Focus the prompt when done | Yes | `System.Speech` only. Moves the cursor to the prompt after each phrase. |
| Global vocabulary | — | Whisper engines. Comma-separated function names, flags, paths and product names. It biases recognition; it is not a guarantee. |
| Project vocabulary | — | Whisper engines. Stored per workspace directory, so each project can have its own terms. |
| Terms pill | — | Next to Dictate/Read. Opens the global and project vocabulary editors. Hidden for Nemotron. |
| Test microphone | — | `System.Speech` only. Lists installed languages and checks the microphone. |
| Environment Python | WhisperX venv path | WhisperX only. Python from the venv that has `whisperx`. |
| Model (WhisperX) | `large-v3-turbo` | WhisperX only. `large-v3` or `medium` if you need something else. |
| Language (WhisperX) | Automatic | WhisperX only. Auto-detect or any of Whisper's 99 languages (`es`, `en`, `ru`, `zh`, `fr`, …). |
| Check WhisperX | — | Starts the worker and validates the GPU/model. |
| Model (whisper.cpp) | `base-q5_1` | Windows/Linux. `base-q5_1` (57 MB), `small-q5_1` (180 MB), `medium-q5_0` (514 MB), or `large-v3-turbo-q5_0` (547 MB). Larger models are more accurate but slower on CPU. |
| Language (whisper.cpp) | Automatic | Windows/Linux. Auto-detect or any of Whisper's 99 languages (`es`, `en`, `ru`, `zh`, `fr`, …). |
| Mixed-language dictation | — | whisper.cpp. For Indonesian with English technical terms, prefer `small-q5_1` or larger; `base-q5_1` is the fastest but weakest for those terms. |
| Threads (whisper.cpp) | Automatic | Windows/Linux. Automatic uses about 80% of the available CPUs (max 16). Override with 2, 4, 8, 12, 16, etc. More threads are not always faster. |
| ffmpeg | — | Windows/Linux/macOS. Shows whether it is installed and offers **Install ffmpeg** (winget, system password, or Homebrew). |
| Download engine | — | Windows/Linux. Downloads the official binary and the model to the plugin's local data folder. |
| Check whisper.cpp | — | Windows/Linux. Shows whether the server and model are installed. |
| Nemotron model | `Q5_K_M` | `Q8_0` (751 MB), `Q5_K_M` (560 MB) or `Q4_K_M` (496 MB). |
| Nemotron language | Automatic | The 32 locales Nemotron 3.5 supports out of the box, including `ru-RU`, `zh-CN` and `fr-FR`. Automatic detects the language. Indonesian is not included; use whisper.cpp or WhisperX for Indonesian. |
| Nemotron streaming chunk | 240 ms | 240, 480 or 1120 ms. Smaller is faster; larger can be more accurate. |
| Download Nemotron | — | Downloads the GGUF model to the plugin's local data folder. |
| Check Nemotron | — | Checks the local runtime and model. |

Installed whisper.cpp and Nemotron models appear as rows with their file size and
a **Delete** button. The model selector marks the recommended default. Downloads
show a real percentage and can be cancelled; Hugging Face model downloads are
verified against the published SHA-256 checksum.

### Read aloud

| Setting | Default | What it does |
|---|---|---|
| Voice engine | Edge neural (online) | Edge neural voices, much more natural. `System` uses the installed SAPI voices, offline. |
| Reading language | Automatic | Language used to choose the voice. Automatic follows OpenCode in Desktop and the system locale (`LANG`/`LC_ALL`) in the TUI. Edge lists every voice installed for that language. |
| Voice | Automatic | Edge voices in every language Microsoft offers. The list follows the reading language and selects a matching voice automatically. |
| Rate | 1× | 0.8×, 1×, 1.2×, or 1.5×. |
| Skip code blocks | Yes | Reads only prose; skips code, paths, and commands. |
| Test voice | — | Reads a short sentence with the current configuration. |

Edge neural uses Microsoft Edge's read-aloud API: it is free and needs no key,
but **it requires internet** and sends the text to Microsoft. If it fails, the
plugin automatically uses the system voice.

The Edge/system voice catalog is separate from the 99 dictation languages. A
language may be available for dictation without a matching Edge voice; in that
case the system voices are the fallback.

Read-aloud cleans Markdown before speaking: it removes fences, backticks, bold
markers, headings, and bullets, and turns `[text](url)` into `text`. It splits
the text into sentences so it can stop quickly. The Edge voice list follows the
reading language: Русский shows Russian voices, 中文 shows Chinese voices,
Français shows French voices, and so on.

Pause uses `speechSynthesis.pause()` / `resume()`. With the PowerShell fallback
engine (SAPI) there is no real pause: the menu only shows **Read again** and
**Stop**.

## Permissions

The plugin works locally except for what you choose and what uses the network:

- **WhisperX**: writes the audio to `%TEMP%\opencode-voice-dictation`, passes it
  to WSL, and runs the worker with your venv. The audio never leaves the
  computer.
- **whisper.cpp**: writes the audio to `%TEMP%`, converts it with `ffmpeg`, and
  sends it to a local server on `127.0.0.1`. The audio never leaves the
  computer. The first time it downloads the binary and model from GitHub/Hugging
  Face.
- **Edge**: sends the text to Microsoft to synthesize the voice (online).
- **Future cloud engines**: will send the audio to the provider you configure.

On **Windows**, for dictation/read-aloud:

- The window half asks the host `Process` service (declared `process`
  capability) to run `powershell.exe` with an encoded script
  (`-EncodedCommand`); no `.ps1` file is written to disk by this version.
- The script opens the microphone (`System.Speech`); read-aloud uses the host
  `Audio` service.
- The first time, OpenCode asks to enable the plugin and lists its source and
  capabilities (`process`, `microphone`, `server-write`).

That is why Windows and antivirus tools such as Kaspersky may ask for permission
the first time: this is expected. Choose **Allow now** and check **Remember my
choice**. If you block the microphone, you will see the “No microphone is
available” message.

On **Linux** and **macOS**, the app captures the microphone through the host
`Audio` service (declared `microphone` capability); the OS may ask for
permission the first time. The server only runs `ffmpeg` and the downloaded
binary. If `ffmpeg` is missing and you press **Install ffmpeg**, it runs
`pkexec`/`apt-get` with the system password dialog; the plugin never stores
that password.

## Troubleshooting

| Symptom | Cause / solution |
|---|---|
| The Windows bar does not appear when I press “Dictate” | Open Settings → Voice dictation → **Test Win+H**. If it still does not appear, check Settings → Accessibility → Voice typing, and make sure Kaspersky is not blocking the synthetic shortcut. |
| Win+H opens but does not type into the prompt | Click the text box before dictating; the plugin focuses the composer, but another window may have stolen focus. |
| I want dictation without Win+H | Change **Dictation engine** to `System.Speech (offline)` or native `whisper.cpp`. |
| “The speech recognition language es-ES is not installed” | Affects `System.Speech` only. Install the **speech recognition** language pack, not just the display pack. |
| “Windows has no speech recognizer installed” | Same case: there is no speech language installed. |
| “No microphone is available” | Check Settings → System → Sound → Input and the default microphone. |
| The engine stops unexpectedly | Another process may be using the microphone in exclusive mode. Run the microphone test in Settings. |
| The pills and Settings → Voice dictation disappeared after updating OpenCode | OpenCode 2.6+ no longer loads legacy Electron `.cjs` GUI bundles (`legacy Electron .cjs GUI bundle is no longer supported; migrate to Psychoscript plugin.toml` in `~/.local/share/opencode/log/opencode.log`). Update the plugin to 0.25+ and use OpenCode 2.6.1+; on OpenCode 2.5.x or older keep plugin `0.24.5`. |
| The plugin does not appear in Settings → Extensions → Plugins | Check the global `opencode.json(c)` path and press **Reload**; restart OpenCode Desktop if it cached the old `package.json` export. |
| The plugin is listed but did nothing | Accept the one-time enable prompt listing its capabilities (`process`, `microphone`, `server-write`), or turn its switch on in Settings → Extensions → Plugins. |
| Nemotron shows no preview | On macOS or Linux Desktop, check **Live transcription**, ffmpeg and microphone permissions. Windows and the TUI transcribe on stop. |
| My old Desktop settings/terms reset after updating | The GUI store backend changed from the Electron bridge to the Psychoscript host store; choose engine, microphone and terms again in Settings → Voice dictation. |
| Nothing is transcribed | Raise the microphone input level and, with `System.Speech`, lower the minimum confidence to 0.2. |
| “The system has no voices installed for read-aloud” | Install a system voice, or use Edge (online). The plugin tries Chromium voices and falls back to SAPI on Windows. |
| Read-aloud cuts off or has no sound | Try “Test voice” in Settings; if it plays there, the problem is the app's output device. |
| “Open a conversation to read its last message” | On Home or in a new chat with no messages there is no response to read. |
| WhisperX stays on “Transcribing…” | The worker did not start. Check the toast: Python path, CUDA, or Hugging Face token. Guide: <https://github.com/evious/opencode-voice-dictation/blob/main/docs/whisperx.md>. |
| whisper.cpp says “not installed” | Go to Settings → Voice dictation → **Download engine**. It requires internet the first time. |
| I installed the plugin but dictation asks for whisper.cpp | The engine and model are separate downloads. Open Settings → Voice dictation → **Download engine**, or use `/ajustes-voz` in the TUI. |
| whisper.cpp fails to download on Windows | Check internet access to GitHub and Hugging Face. The download is `whisper-bin-x64.zip` plus the model. |
| Windows warns about `whisper-server.exe` | SmartScreen or antivirus may flag the downloaded binary. Allow it only if you trust the official `ggml-org/whisper.cpp` release. |
| ffmpeg is missing on Windows | Press **Install ffmpeg** in whisper.cpp settings. It uses `winget install --id Gyan.FFmpeg`. If `winget` is unavailable, install it manually or restart OpenCode after installing. |
| ffmpeg is missing or audio conversion fails | Settings → Voice dictation → whisper.cpp → **Install ffmpeg**, or run `sudo apt install -y ffmpeg`. The engine cannot transcribe without ffmpeg. |
| whisper.cpp fails to start | Check that `ffmpeg` is on `PATH` (`ffmpeg -version`) and that the binary is compatible with your `glibc` (Ubuntu 22.04+). |
| whisper.cpp is very slow | Use `base-q5_1` or `small-q5_1`; `medium-q5_0` and `large-v3-turbo-q5_0` need more CPU. The first transcription loads the model. |
| Nemotron says “not installed” | Settings → Voice dictation → **Download engine**, or `/ajustes-voz` → **Instalar Nemotron**. |
| Nemotron runtime does not load | Reinstall the plugin so the native `transcribe-cpp` package resolves. **For a local checkout, run `npm install` in the plugin folder and reload OpenCode.** On Windows install the VC++ 2015–2022 Redistributable. |
| Nemotron uses CPU instead of the GPU | The Vulkan driver/loader is not available. Update the GPU driver; CPU still works. |
| Dictation appears as “pasted N lines” or `[Pasted ~N lines]` | This is the TUI's paste summary. Set `"prompt": { "paste": "full" }` in `~/.config/opencode/cli.json` (Windows: `C:\Users\<user>\.config\opencode\cli.json`). It reloads live. |
| The RPC returns 400 or Edge voices do not load | The server plugin did not load: Settings → Extensions → Plugins → **Reload**, or restart OpenCode. |
| WhisperX asks for a Hugging Face token | Run `huggingface-cli login` and accept the terms of the `pyannote` VAD model. |

Plugin errors are logged in the OpenCode Desktop log; the app's toasts show the
most important ones.

## Limitations

- The GUI plugin API is **experimental** (`gui-experimental`) and may change
  between OpenCode versions. Version 0.25+ targets the Psychoscript
  `plugin.toml` contract (OpenCode 2.6.1+); older OpenCode (≤ 2.5.x) needs the
  `0.24.x` plugin line.
- Desktop's host `Audio` service returns a recording on stop. Live previews
  require the local ffmpeg capture path described in [the fork guide](FORK.md).
- `System.Speech` does not add punctuation or capitalization automatically, and
  its accuracy is lower than Whisper or Windows 11 native dictation.
- **Local WhisperX** requires WSL2, Python, CUDA, and an NVIDIA GPU. It is not
  portable: it is an advanced engine for machines that are already set up.
- The first dictation with WhisperX takes 10–30 s because it loads the model
  into the GPU; later ones are fast.
- **whisper.cpp** uses the CPU. On a very modest laptop `base-q5_1` runs in real
  time or slightly slower; `small-q5_1` improves accuracy at the cost of CPU and
  memory. `medium-q5_0` and `large-v3-turbo-q5_0` are more accurate but noticeably
  slower on CPU. There is no GPU support in the native download yet.
- whisper.cpp threads default to Automatic: about 80% of the available CPUs,
  capped at 16. Using every logical core can be slower; override the value in
  Settings if needed.
- The official `whisper.cpp` binary is for Ubuntu (recent glibc) and Windows x64.
  On older Linux distros or unusual architectures you would have to compile it
  by hand. Windows ARM64 runs the x64 build through emulation.
- The first use downloads ~10 MB of binary and 57–547 MB of model. After that it
  works without internet.
- Win+H mode sends the shortcut with `keybd_event`. Kaspersky or Windows UIPI
  protection may block it; in that case use `System.Speech`.
- With Win+H, Windows writes the text into the focused field: the plugin cannot
  discard it if you change sessions or clean it up.
- There are no partial results with `System.Speech` or whisper.cpp: the text
  appears when recording finishes.
- Read-aloud uses the system voices; if Electron does not expose them, on
  Windows the PowerShell fallback uses SAPI voices, with a startup latency of
  ~0.5 s. On Linux, if there are no system voices, it uses Edge (online).
- Read-aloud starts with the message as it is at that moment: if the agent is
  still writing, it reads the partial version.
- One dictation at a time (there is one microphone). If you start in another
  window, the previous one stops.
- If you change sessions during dictation, the text is discarded with a warning
  so it is not written into the wrong session.

Dictation lives in `gui/dictation.js` (Win+H and System.Speech) and in the
server (`src/whisper` for WhisperX, `src/whispercpp` for Linux, and
`src/edge.ts` for read-aloud). To add a new engine, see the next section.

## Adding a new dictation engine

The GUI already captures audio through the host `Audio.StartCaptureAsync`
(16 kHz WAV) and sends it over RPC to the server. That is reusable for any
engine: local or cloud.

1. **RPC contract** (`src/rpc.ts`): add a
   `transcribe({ audio, mime, language, ... })` method, or one per engine.
2. **Server** (`src/index.ts`): implement the method. For the cloud, call the
   provider from the server, never from the window.
3. **Capabilities** (`src/index.ts`): add the engine to the list returned by
   `capabilities` so the window only offers it where it exists.
4. **Settings** (`gui/settings.js`): add the engine to the selector and its
   fields (API key, language, model).
5. **Window** (`gui/init.js`): route the engine mode to recording and the RPC;
   insert with `Composer.InsertText()`.

Planned providers:

- **Google Cloud Speech-to-Text**: service account or API key,
  `@google-cloud/speech`, `WEBM_OPUS` or 16 kHz `LINEAR16` audio.
- **OpenAI**: `gpt-4o-transcribe` or `whisper-1`,
  `POST /v1/audio/transcriptions`, API key.
- **Deepgram / AssemblyAI**: `POST /v1/listen`, API key.

`whisper.cpp` is already implemented in `src/whispercpp/server.ts` as a reference
for a local engine: download, persistent process, audio conversion, and RPC.

API keys must not travel to the renderer. Store them in the plugin's store or,
better, in server environment variables.

## Development

```
images/
├── readme-*.png             README screenshots
├── source/                  Original screenshots and gallery assets
└── build_readme.py          Rebuilds the README screenshots

src/
├── index.ts                 Server part: registers RPCs and capabilities
├── rpc.ts                   Shared RPC contract (voices, synthesis, dictation)
├── edge.ts                  Edge voices and synthesis (server)
├── speech-text.ts           Shared Markdown cleanup and chunking
├── sapi-speech.ts           SAPI voice and voice listing (Windows)
├── speak-script.ts          PowerShell script for SAPI
├── win-h.ts                 Win+H shortcut and script
├── whisper/
│   ├── server.ts            Persistent worker, WSL/Node spawn, timeouts
│   └── worker.py            WhisperX on the GPU; JSON protocol over stdin/stdout
├── whispercpp/
│   └── server.ts            Windows/Linux: download, persistent whisper-server, ffmpeg
├── nemotron/
│   └── server.ts            Nemotron GGUF download, batch and streaming sessions
├── tui.ts                   ./tui entry: commands and platform dispatch
├── languages.ts             Shared speech catalog and interface locales
├── tui/
│   ├── i18n.ts              TUI catalog: Spanish, English, Portuguese, Russian, Chinese, French
│   ├── locales.ts           Russian, Chinese and French TUI copy
│   ├── player.ts            WinRT playback (Windows)
│   ├── insert.ts            Insertion: appendPrompt/clipboard/xdotool/SendKeys
│   ├── status.tsx           Dictate/Read/Pause buttons above the composer
│   ├── linux/
│   │   ├── dictation.ts     ffmpeg/arecord recording and WAV
│   │   └── playback.ts      ffplay/mpv and spd-say/espeak fallback
│   └── windows/
│       └── dictation.ts     ffmpeg/DirectShow recording and microphone list
└── gui/                     Psychoscript Desktop GUI (0.25+, OpenCode 2.6.1+)
    ├── plugin.toml          manifest: id, contract, capabilities, stores
    ├── init.js              window half: pills, commands, settings page, dictation
    ├── settings.js          declarative ui.* settings page
    ├── speaker.js           read-aloud over the host Audio service
    ├── dictation.js         Win+H / System.Speech via host Process service
    ├── i18n.js              plugin catalog translator
    ├── catalogs.js          es/en/pt/ru/zh/fr copy
    ├── languages.js         speech/UI language catalogs
    ├── terms.js             Whisper glossary helpers
    ├── speech-text.js       Markdown cleanup and speech chunking
    ├── voice-language.js    voice/language matching
    ├── errors.js            RPC error message extraction
    ├── base64.js            base64 + PowerShell UTF-16LE encoding
    └── icons/               plugin SVG icons (mic, speaker, terms, ...)
```

Guides:

- TUI (Windows, Linux, and WSL): [`docs/tui.md`](docs/tui.md).
- WhisperX (Windows + WSL): [`docs/whisperx.md`](docs/whisperx.md).
- whisper.cpp (native Windows and Linux): [`docs/whispercpp.md`](docs/whispercpp.md).
- Nemotron Streaming (local): [`docs/nemotron.md`](docs/nemotron.md).

## Feedback

Testing feedback, language pairs and feature ideas are welcome in
[the pinned beta thread](https://github.com/evious/opencode-voice-dictation/issues/3).
For reproducible bugs, use the **Bug report** template; for ideas, use the
**Feature request** template.

`npm run typecheck` validates the TypeScript server/TUI types, and `npm test`
runs the text, Windows TUI, Linux TUI, Nemotron, and GUI tests
(`test/gui.cjs`): the GUI test loads `gui/init.js` against a fake Psychoscript
host (`plugin.defineWindow`, `ui.*`, stores, `Process`, `Audio`, `Server.RpcAsync`,
`Toast`, `Dialog`) and checks pills, commands, the settings page, Win+H,
System.Speech, whisper.cpp/whisper.cpp WAV capture, Nemotron batch, Edge/system
read-aloud, platform engine switching, and errors. CI runs on Ubuntu, Windows,
and macOS Intel; a manual `macOS ARM64` workflow validates Metal when a runner is
available.

## Publishing

Maintainers:

```bash
npm login
npm version patch   # or minor / major
npm publish
git push --tags
```

The release workflow creates the GitHub release when a `v*` tag is pushed. It
checks that the tag matches `package.json`, publishes to npm when `NPM_TOKEN` is
configured and the version is not already published, and skips both steps
cleanly otherwise.
