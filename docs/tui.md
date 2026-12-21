# TUI: dictation and read-aloud in the terminal

Guide to the plugin's TUI part (`./tui`). It works on Windows and Linux. On
Windows dictation can use Win+H or native whisper.cpp; on Linux it uses
whisper.cpp. **macOS TUI is not supported yet; use OpenCode Desktop with
Nemotron Streaming on macOS.**

## Commands

| Command | Shortcut | Action |
|---|---|---|
| `/dictado` (`/dictate`) | `<leader>d` (`Ctrl+X`, then `D`), `Ctrl+Space` or `F8` | Windows: Win+H, whisper.cpp or Nemotron. Linux: whisper.cpp or Nemotron. |
| `/leer` (`/read`) | `<leader>v` (`Ctrl+X`, then `v`) | Reads the last response. If it is already reading, stops it. |
| `/pausar` (`/pause`, `/pausa`) | `<leader>p` (`Ctrl+X`, then `p`) | Pauses or resumes reading. |
| `/ajustes-voz` (`/voice-settings`) | — | TUI settings menu. |

They also appear in the command palette (`Ctrl+P`) and in the keyboard-shortcut
help. `Ctrl+Space` and `F8` both start and stop dictation. On Linux/WSL, if the
terminal or input method captures `Ctrl+Space`, use `F8` or `<leader>d`. Change
the binding in `cli.json` with the command id
`voice-dictation.tui.dictate-direct`:

```json
{
  "keybinds": {
    "voice-dictation.tui.dictate-direct": "f8"
  }
}
```

## TUI buttons

A clickable row is added above the composer:

```
🎤 Dictate │ 🔊 Read │ ⏸ Pause
```

| State | What is shown |
|---|---|
| Idle | `🎤 Dictate` · `🔊 Read` |
| Recording | `⏺ Stop` · `🔊 Read` |
| Transcribing | `⏳ Transcribing…` |
| Reading | `🎤 Dictate` · `⏹ Stop` · `⏸ Pause` |
| Paused | `🎤 Dictate` · `⏹ Stop` · `▶ Resume` |

The labels follow the interface language; with the Spanish interface they are
`🎤 Dictar`, `🔊 Leer`, `⏸ Pausar`, and so on.

The buttons call the same actions as `/dictado`, `/leer`, and `/pausar`. Clicks
depend on the terminal sending mouse events; if it does not, use the commands or
shortcuts. On Windows, `Dictate` uses Win+H, whisper.cpp or Nemotron depending
on the dictation engine; pause works with Edge (SAPI has no real pause).

## TUI settings

`/ajustes-voz` opens a menu with the options the TUI uses:

- **Interface language** (`es`, `en`, `pt`, `ru`, `zh`, `fr`), shared with Desktop
- **Dictation engine** (Windows: `winh`, `whispercpp`, `nemotron`; Linux: `whispercpp`, `nemotron`)
- **Microphone** (Windows local engines)
- **Model** (`base-q5_1`, `small-q5_1`, `medium-q5_0`, `large-v3-turbo-q5_0`)
- **Nemotron model** (`q8_0`, `q4_k_m`)
- **Language** (Automatic or any language the selected engine supports: whisper.cpp has 99, Nemotron has 32)
- **Global terms** and **Project terms** (whisper.cpp only)
- **Threads** (Automatic or 2–16)
- **Streaming chunk** (240/480/1120 ms)
- **Maximum duration** (30/60/120/300 s)
- **Insertion** (`auto`, `type`, `clipboard`, `append`)
- **Read-aloud engine** (`edge`, `system`)
- **Reading language** (Automatic or any base code)
- **Voice** (Edge voice list for the reading language)
- **Rate** (0.8×, 1×, 1.2×, 1.5×)
- **Skip code** (yes/no)
- **Check** whisper.cpp/Nemotron/ffmpeg
- **Install** whisper.cpp, Nemotron or ffmpeg
- **Reset** to the `opencode.jsonc` values

The 99 languages are **dictation** languages. Read-aloud uses the Edge or system
voice catalog, which is separate and may not cover every dictation language.

On Windows, choosing `whisper.cpp` or `Nemotron Streaming (local)` shows the
local model, language, duration, insertion, microphone, and engine installation
options. With Win+H those local options are hidden.

The Edge voice list follows the reading language and selects a matching voice
automatically. Automatic uses the system locale (`LANG`/`LC_ALL`) and falls back
to the interface language when none is available.

Values are saved in the TUI's durable storage. The first time they come from
`opencode.jsonc`; after that the menu selection wins. “Reset” applies the
current JSON options again. TUI dictation and read-aloud settings are
independent from OpenCode Desktop.

The **interface language** is the exception: it is stored on the server and
shared by Desktop and TUI. If you switch to English, Português, Русский, 中文 or
Français in **Settings → Voice dictation → Interface language** in Desktop, the
TUI uses it the next time you open `/ajustes-voz` (and vice versa). The
`🎤 Dictate │ 🔊 Read │ ⏸ Pause` buttons are translated too. The Edge voice list
follows the separate **reading language**.

## Custom vocabulary

Custom vocabulary is a Whisper feature; Nemotron does not use it yet.

1. Open `/ajustes-voz` (`/voice-settings`).
2. Choose **Global terms** or **Project terms**.
3. Paste a comma-separated list: function names, flags, paths and product names.

- **Global terms** apply everywhere.
- **Project terms** are stored for the current workspace directory and are added
  after the global terms.
- The TUI sends the combined list to whisper.cpp as its initial prompt.
- Keep it short: the plugin caps it at 60 terms / 900 characters. It is a hint,
  not a guarantee, so review the transcript before sending.

The entries only appear when the dictation engine is whisper.cpp; with Nemotron
they are hidden.

## First run

You do not need to edit JSON or install whisper.cpp by hand. The TUI can download
the engine, model, and ffmpeg from `/ajustes-voz`.

### Windows

- **Win+H**: works without downloads. `/dictado` opens Windows Voice Typing.
- **whisper.cpp**: open `/ajustes-voz` → **Motor de dictado** →
  `whisper.cpp (local)`. Then:
  1. Open **Instalar ffmpeg** if it is missing.
  2. Choose the microphone in **Micrófono**.
  3. Open **Instalar whisper.cpp** and wait for the download.
  4. Press **Comprobar whisper.cpp**.

`base-q5_1` and `small-q5_1` are fastest; `medium-q5_0` and
`large-v3-turbo-q5_0` improve accuracy but need more CPU and memory. Threads
default to Automatic: about 80% of the available CPUs, capped at 16.

The first `/dictado` also offers to download the engine when it is missing.

### Linux

- `whisper.cpp` is the local engine.
- Open `/ajustes-voz` and use **Instalar whisper.cpp** and **Instalar ffmpeg** if
  they are missing.
- The first `/dictado` offers to download what is missing.

The first download needs internet. Binaries come from the official
`ggml-org/whisper.cpp` releases and models from Hugging Face. Audio stays local.

### Nemotron Streaming

- Open `/ajustes-voz` → **Motor de dictado** → `Nemotron Streaming (local)`.
- Choose **Modelo Nemotron** (`q8_0`, `q4_k_m`).
- Use **Instalar Nemotron** to download the GGUF model.
- Install ffmpeg if it is missing.
- The TUI transcribes in batch: records, stops, then inserts the text.

Desktop uses the same model with live partial text while you speak.

## Long dictations and review

If the dictation has several lines, the TUI may show it as
`[Pasted ~N lines]` or “pasted N lines.” This is the host's paste summary, not a
whisper.cpp error.

To see every line and correct it before sending, edit the TUI's `cli.json` (not
`opencode.jsonc`):

- Linux: `~/.config/opencode/cli.json`
- Windows: `C:\Users\<user>\.config\opencode\cli.json`
- With `XDG_CONFIG_HOME`: `$XDG_CONFIG_HOME/opencode/cli.json`

```json
{
  "prompt": {
    "paste": "full"
  }
}
```

If the file does not exist, create it with that content. It reloads live,
without restarting the TUI.

You can also open `/ajustes-voz` → **Show full dictation text** to see the path
and example. The plugin does not edit `cli.json`; it only shows the guide.

After the first multi-line dictation, the plugin shows a reminder.

## Requirements

### Windows

- OpenCode TUI on Windows.
- Win+H available (Windows 11) for the default dictation mode.
- Optional `whisper.cpp`: download it from `/ajustes-voz` or Desktop Settings.
  It requires `ffmpeg`; the TUI offers to install it with `winget`.
- A microphone the app can access.
- For read-aloud, Edge (online) or System.Speech (SAPI).
- `/pausar` and `/pausa` work with Edge; SAPI has no real pause.

### Linux

- OpenCode TUI and the **OpenCode server on Linux**. whisper.cpp runs natively on
  Linux and Windows; if the TUI connects to a server without it, `/dictado`
  cannot use the local engine.
- `ffmpeg` required:
  ```bash
  sudo apt install -y ffmpeg
  ```
- A whisper.cpp model. The TUI can download it the first time you dictate, or
  from OpenCode Desktop Settings.
- Text insertion:
  - X11 (Xubuntu): `sudo apt install -y xdotool xclip`.
  - Wayland: `wtype` and `wl-clipboard`.
  - WSL: uses the Windows clipboard through `powershell.exe`.
- Read-aloud:
  - `ffplay` (comes with `ffmpeg`) or `mpv`.
  - Fallback without Edge: `spd-say` (`speech-dispatcher`) or `espeak-ng`.
    ```bash
    sudo apt install -y speech-dispatcher espeak-ng
    ```

## How local dictation works

### Windows with whisper.cpp

1. Select `whisper.cpp (local)` in **Motor de dictado**.
2. `/dictado` checks `whisperCppStatus`: engine, model, and `ffmpeg`.
   - If something is missing, it offers to download/install it.
3. It lists DirectShow microphones with `ffmpeg` and uses the one selected in
   **Micrófono**, or the first available one.
4. It records mono 16 kHz WAV with `ffmpeg -f dshow`, limited by `maxSeconds`.
5. A second press of `/dictado` stops recording and calls
   `whisperCppTranscribe`.
6. The text is inserted into the prompt:
   - It first tries `client.tui.appendPrompt`.
   - Otherwise it copies to the Windows clipboard and tries `Ctrl+Shift+V` with
     `SendKeys`; if that fails, the text stays copied.

With **Windows Voice Typing (Win+H)**, `/dictado` only opens Win+H and Windows
writes directly into the focused prompt.

### Linux

1. `/dictado` checks `whisperCppStatus`: engine, model, and `ffmpeg`.
   - If something is missing, it offers to download/install it with a dialog.
2. It tries to record with `ffmpeg` and PulseAudio, then ALSA, then `arecord`.
   - Records mono 16 kHz WAV in `/tmp`.
   - `maxSeconds` limits the duration (60 by default).
3. A second press of `/dictado` stops recording and calls
   `whisperCppTranscribe`.
4. The text is inserted into the prompt:
   - It first tries `client.tui.appendPrompt` if the runtime exposes it.
   - Otherwise, on X11 it uses `xdotool` (ASCII text) or clipboard +
     `Ctrl+Shift+V` (accents/Unicode).
   - On Wayland it uses `wtype`/`wl-copy`.
   - On WSL it copies to the Windows clipboard and tries `Ctrl+Shift+V` with
     `SendKeys`; if that fails, it leaves the text copied.

Keep the terminal focused during recording and insertion.

## How local read-aloud works

1. It finds the last assistant message with text.
2. It cleans Markdown with `cleanForSpeech` and splits it into chunks.
3. It requests the MP3 from Edge (`edgeSpeak`) and plays it with `ffplay`/`mpv`.
4. If Edge fails, it uses `spd-say` or `espeak-ng`.
5. `/leer` while speaking stops it; `/pausar` pauses/resumes.

`engine: "system"` skips Edge and uses the local voice directly.

## Options

Initial values are configured in `opencode.jsonc`; after that you can change
them with `/ajustes-voz`:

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
      "voice": "es-ES-XimenaNeural",
      "rate": 1,
      "skipCode": true,
      "locale": "auto",
      "dictation": "winh",
      "micDevice": "",
      "threads": 0,
      "nemotronModel": "q8_0",
      "chunkMs": 240
    }
  }
]
```

| Option | Default | What it does |
|---|---|---|
| `model` | `base-q5_1` | whisper.cpp model (`base-q5_1`, `small-q5_1`, `medium-q5_0`, or `large-v3-turbo-q5_0`). Larger models are more accurate but slower on CPU. |
| `language` | `auto` | Transcription language. Any base code the engine supports (`es`, `en`, `ru`, `zh`, `fr`, …); `auto` follows the interface language. |
| `terms` | empty | Global vocabulary for whisper.cpp. Comma-separated function names, flags, paths and product names. Project terms are stored per workspace in the TUI store. |
| `maxSeconds` | 60 | Recording limit (5–300). |
| `insert` | `auto` | `auto`, `type`, `clipboard`, or `append`. |
| `engine` | `edge` | `edge` or `system` for read-aloud. |
| `voice` | empty | Edge voice. Empty picks a voice for `readLanguage`. |
| `rate` | 1 | Read-aloud rate. |
| `skipCode` | true | Skips code blocks when reading. |
| `locale` | `auto` | Interface language (`auto`, `es`, `en`, `pt`, `ru`, `zh`, `fr`). The value chosen in `/ajustes-voz` is shared with Desktop and takes precedence. |
| `readLanguage` | `auto` | Language used to choose the reading voice. `auto` follows the interface language in the TUI. |
| `dictation` | `winh` | Windows: `winh`, `whispercpp` or `nemotron`; Linux: `whispercpp` or `nemotron`. |
| `micDevice` | empty | Windows only. DirectShow microphone name; empty uses the first device. |
| `threads` | 0 | whisper.cpp threads. `0` uses about 80% of the available CPUs (max 16); override with 2–16. |
| `nemotronModel` | `q8_0` | Nemotron GGUF model (`q8_0`, `q4_k_m`). |
| `chunkMs` | 240 | Nemotron streaming chunk (`240`, `480`, `1120` ms). |

## WSL

You can try the Linux TUI in WSL:

- WSLg provides audio output and input through PulseAudio
  (`PULSE_SERVER=/mnt/wslg/PulseServer`).
- `ffplay` plays through WSLg.
- Recording uses `ffmpeg -f pulse -i default`.
- `xdotool` cannot type into Windows Terminal; insertion uses `powershell.exe`
  + clipboard + `SendKeys`.
- The clipboard is passed as base64 and decoded as UTF-8 in PowerShell to
  preserve accents and characters such as `¿`, `ñ`, or `á`.
- The TUI must run **inside WSL**, not from Windows, so that
  `process.platform === "linux"`.
- The OpenCode server must run in WSL/Linux for whisper.cpp.

Check the audio:

```bash
sudo apt install -y pulseaudio-utils
pactl info
pactl list short sources
ffmpeg -f pulse -i default -t 3 -ar 16000 -ac 1 /tmp/test.wav
ffplay /tmp/test.wav
```

If there is no source, WSLg is not receiving the microphone; use an existing WAV
to test transcription.

## Troubleshooting

| Symptom | Cause / solution |
|---|---|
| “Could not open the microphone” | Install `ffmpeg`/`alsa-utils` and check the input device. In WSL, check `pactl`. On Windows, check Privacy → Microphone and the DirectShow device. |
| “No speech was recognized” | Silent or too-short microphone input; move closer to the microphone and try again. |
| It does not insert the text | X11: install `xdotool` and `xclip`. Wayland: `wtype` and `wl-clipboard`. Windows/WSL: check the clipboard and paste with `Ctrl+Shift+V`. |
| The text is copied but not pasted | Paste with `Ctrl+Shift+V` (or `Ctrl+V`, depending on the terminal). Use `insert: "clipboard"` to skip automatic pasting. |
| `/dictado` says whisper.cpp is not available | The TUI is connected to a server that is not Windows/Linux. |
| “whisper.cpp is not ready” | Download the engine/model from the TUI or from Desktop Settings. |
| I installed the plugin and `/dictado` asks for whisper.cpp | The engine is a separate download. Open `/ajustes-voz` → **Instalar whisper.cpp** and **Instalar ffmpeg**. |
| ffmpeg is missing on Windows | The TUI offers `winget install --id Gyan.FFmpeg`. Restart OpenCode if it was just installed. |
| ffmpeg is missing on Linux | The TUI offers to install it; manually: `sudo apt install -y ffmpeg`. |
| No microphone appears on Windows | Check that ffmpeg is installed, the microphone is enabled, and the app has permission in Windows Settings → Privacy → Microphone. |
| `/leer` has no sound | Check `ffplay`/`mpv` and the output device. In WSL, check WSLg. |
| The fallback voice fails | Install `speech-dispatcher` or `espeak-ng`. |
| `/pausar` says it cannot pause | The player does not expose pause (for example, the Windows WinRT player). |

## Privacy

- On Windows and Linux the audio is recorded locally and sent to the OpenCode
  server; if the server is local, it never leaves the computer.
- Edge sends the text to Microsoft to synthesize the voice. Use
  `"engine": "system"` to avoid it.
- The clipboard is used to insert the text when there is no prompt API; it may
  replace the previous contents.
