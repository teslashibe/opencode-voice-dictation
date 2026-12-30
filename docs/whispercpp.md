# Dictation with native whisper.cpp (Windows and Linux)

Guide to configuring the plugin's **whisper.cpp** engine on Windows and Linux.
It transcribes **audio to text** on the CPU, without WSL, Python, or a GPU.

> It is the default engine on Linux. On Windows it is optional: you can keep
> `Windows Voice Typing (Win+H)` or `System.Speech`, or download whisper.cpp
> from Settings.

> **First run:** you do not need to edit JSON or install whisper.cpp by hand.
> In Desktop, open **Settings → Voice dictation**, choose `whisper.cpp`, install
> ffmpeg, and press **Download engine**. In the TUI, open `/ajustes-voz` or start
> `/dictado`; it offers to download the missing engine. Desktop downloads only
> when you press the button.

## Requirements

### Windows

- **OpenCode Desktop** on Windows 10/11.
- **ffmpeg required**. The plugin detects it and offers **Install ffmpeg**,
  which uses `winget install --id Gyan.FFmpeg`.
- A microphone the app can access.
- **Internet the first time**: ~10 MB of binary and 57–180 MB of model.
- Windows x64. The official x64 binary also runs on Windows ARM64 through
  emulation.

### Linux

- **OpenCode Desktop** on Linux (the GUI plugin does not load in the
  console/TUI).
- **ffmpeg required**:
  ```bash
  sudo apt update && sudo apt install -y ffmpeg
  ffmpeg -version
  ```
- **glibc** compatible with the official binary: Ubuntu 22.04 or newer. On very
  old distros you would have to compile `whisper.cpp` by hand.
- **Internet the first time**: ~10 MB of binary and 57–180 MB of model.
- A microphone the app can access.

No Python, `cmake`, or GPU is needed.

## ffmpeg (required)

`whisper-server` only understands mono 16 kHz WAV. The window records WebM/Opus,
so the plugin uses `ffmpeg` to convert the audio before transcribing.

- **Check**: in Settings → Voice dictation → whisper.cpp you will see an
  **ffmpeg** row with the detected version or a warning that it is missing.
- **Windows**: press **Install ffmpeg**. The plugin runs:
  ```powershell
  winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
  ```
  If `winget` is unavailable or fails, it shows the command. If the install
  succeeds but ffmpeg is not detected yet, restart OpenCode so the process picks
  up the new `PATH`.
- **Linux**: press **Install ffmpeg**. It uses `pkexec` to show the system
  password dialog (the password is not stored). If `pkexec` is not available, it
  tries `sudo -n`; if that also fails, it shows the manual command:
  ```bash
  sudo apt update && sudo apt install -y ffmpeg
  ```
- **Other distros**: `sudo dnf install -y ffmpeg`,
  `sudo pacman -S --noconfirm ffmpeg`, or `sudo zypper install -y ffmpeg`.

## Install from the plugin

1. Install the plugin (`opencode plugin add opencode-voice-dictation`) and
   restart OpenCode Desktop.
2. Open **Settings → Voice dictation**.
   - On Windows choose `whisper.cpp (local, native)`.
   - On Linux it is the engine shown by default.
3. Check the **ffmpeg** row. If it is missing, press **Install ffmpeg**.
4. Choose the model:
   - `base-q5_1` (57 MB): the lightest; recommended for modest laptops.
   - `small-q5_1` (~180 MB): more accurate, uses more CPU and memory.
   - `medium-q5_0` (~514 MB): more accurate than small; needs a fast CPU.
   - `large-v3-turbo-q5_0` (~547 MB): the most accurate CPU option in the
     plugin; noticeably slower than small/medium.
5. Press **Download engine**. The official binary and the model are downloaded.
6. Press **Check** to verify that they are installed.
7. Click the microphone pill, speak, and click it again: the text is inserted
   into the prompt.

The download is stored in:

**Windows**

```text
%LOCALAPPDATA%\opencode-voice-dictation\whisper.cpp\
├── windows-x64\
│   └── Release\
│       ├── whisper-server.exe
│       └── *.dll
├── ggml-base-q5_1.bin
├── ggml-small-q5_1.bin            # if you downloaded it
├── ggml-medium-q5_0.bin           # optional
└── ggml-large-v3-turbo-q5_0.bin   # optional
```

**Linux**

```text
~/.local/share/opencode-voice-dictation/whisper.cpp/
├── whisper-bin-ubuntu-x64/        # or arm64
│   ├── whisper-server
│   └── lib*.so
├── ggml-base-q5_1.bin
├── ggml-small-q5_1.bin            # if you downloaded it
├── ggml-medium-q5_0.bin           # optional
└── ggml-large-v3-turbo-q5_0.bin   # optional
```

## Manual install (optional)

### Linux

```bash
mkdir -p ~/.local/share/opencode-voice-dictation/whisper.cpp
cd ~/.local/share/opencode-voice-dictation/whisper.cpp

curl -L -o whisper-bin.tar.gz \
  https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-ubuntu-x64.tar.gz
tar xzf whisper-bin.tar.gz
rm whisper-bin.tar.gz

curl -L -O \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin
```

### Windows

In PowerShell:

```powershell
$root = "$env:LOCALAPPDATA\opencode-voice-dictation\whisper.cpp"
New-Item -ItemType Directory -Force -Path "$root\windows-x64" | Out-Null

Invoke-WebRequest `
  -Uri "https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip" `
  -OutFile "$root\whisper-bin.zip"
Expand-Archive -LiteralPath "$root\whisper-bin.zip" -DestinationPath "$root\windows-x64" -Force
Remove-Item "$root\whisper-bin.zip"

Invoke-WebRequest `
  -Uri "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin" `
  -OutFile "$root\ggml-base-q5_1.bin"
```

For another model, replace the last file with
`ggml-small-q5_1.bin`, `ggml-medium-q5_0.bin`, or
`ggml-large-v3-turbo-q5_0.bin`.

The plugin detects the binary and model at those paths; you do not need to
configure anything else.

## How it works

```text
Window (OpenCode Desktop)
  getUserMedia + MediaRecorder  →  WebM/Opus base64
        │ RPC whisperCppTranscribe
        ▼
Plugin server
  writes the audio to %TEMP% or /tmp
  ffmpeg → 16 kHz mono WAV
  POST http://127.0.0.1:<port>/inference
        ▼
whisper-server (persistent process)
  model loaded once; responds {"text": "..."}
```

- `whisper-server` starts the first time and stays alive. Loading the model is
  the slow part; later phrases are fast.
- On Windows it runs from `windows-x64\Release` so it finds its DLLs.
- If you change the model or language, the server restarts to apply the change.
- The port is chosen at random between 18081 and 18580 and only listens on
  `127.0.0.1`.
- Temporary audio is deleted after each transcription.
- On Windows the process is stopped with `taskkill /PID <pid> /T /F`.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Dictation engine | `whisper.cpp` on Linux; optional on Windows | Native CPU engine. |
| Model | `base-q5_1` | `base-q5_1` (57 MB), `small-q5_1` (~180 MB), `medium-q5_0` (~514 MB), or `large-v3-turbo-q5_0` (~547 MB). |
| Language | Automatic | Auto-detect or any of Whisper's 99 languages (`es`, `en`, `ru`, `zh`, `fr`, …). |
| Threads | Automatic | About 80% of the available CPUs, capped at 16. Override with 2–16 if needed. More threads are not always faster. |
| ffmpeg | — | Checks whether it is installed and offers **Install ffmpeg**. It is required. |
| Download engine | — | Downloads the binary and the selected model. |
| Check whisper.cpp | — | Shows whether the server, model, and ffmpeg are ready. |

## Custom vocabulary

Use the **Terms** pill next to Dictate/Read, or **Settings → Voice dictation →
Global vocabulary / Project vocabulary**, to paste a comma-separated list of
function names, flags, paths and product names.

- Global terms apply to every project.
- Project terms are stored per workspace directory and are added after the
  global terms.
- The plugin sends the list as whisper.cpp's `prompt` with
  `carry_initial_prompt=true`, so the decoder is biased toward those terms.
- Keep the list short: the plugin caps it at 60 terms / 900 characters. It is a
  hint, not a guarantee, so review the transcript before sending.

## Mixed-language dictation

When you mix a local language with English technical terms — for example
Indonesian sentences with `merge pull request`, `environment variable` or
`src/index.ts` — the lightweight `base-q5_1` model is the weakest choice.

- Prefer `small-q5_1` or larger. In an external Indonesian/English test, the
  glossary took 15→28 preserved terms with `base-q5_1`, and `small-q5_1` took
  that to 37.
- Add multi-word phrases, not only single words: `merge pull request`,
  `database migration`, `environment variable`, `CI pipeline`.
- Add flags, paths and tool names exactly as you want them written:
  `--max-tokens`, `src/index.ts`, MCP/tool names.
- Terms that follow a local-language word (for example Indonesian “ke”) and
  multi-word English noun phrases are the first to collapse.
- The glossary is a hint. Whisper can still normalize a code identifier; review
  the transcript before sending.

## Approximate performance

It depends on the CPU. With the default Automatic thread count:

| Machine | One 5–10 s phrase with `base-q5_1` |
|---|---|
| Modern laptop (4–8 cores) | ~1–3 s |
| Modest laptop (2 cores) | ~4–10 s |

`small-q5_1` improves accuracy and multiplies the time by ~2–3. `medium-q5_0`
and `large-v3-turbo-q5_0` are more accurate but require a fast CPU; on a modest
laptop they can take much longer than real time. If the machine is tight on
resources, stay on `base-q5_1` or `small-q5_1`.

Automatic threads use about 80% of the available CPUs, capped at 16. Using every
logical core can be slower because of oversubscription. For example, on an
i7-12700KF, 16 threads were faster than 20 with `small-q5_1`; the 20-thread run
was several times slower.

You can override the value in Settings or `/ajustes-voz` with 2, 4, 6, 8, 10,
12, or 16 threads.

## Troubleshooting

| Symptom | Cause / solution |
|---|---|
| “Whisper.cpp is not installed” | Press **Download engine** in Settings. |
| I installed the plugin but dictation still asks for whisper.cpp | The plugin and the engine are separate downloads. Open Settings → Voice dictation → **Download engine**, or `/ajustes-voz` in the TUI. |
| The download fails | Check internet, proxy, or firewall access to GitHub and Hugging Face. |
| `ffmpeg` not found on Windows | Press **Install ffmpeg** in Settings or run `winget install --id Gyan.FFmpeg -e`. Restart OpenCode if it was just installed. |
| `ffmpeg` not found on Linux | Press **Install ffmpeg** in Settings or run `sudo apt update && sudo apt install -y ffmpeg`. Check with `ffmpeg -version`. |
| “ffmpeg is missing” when dictating | It is required: without it the WebM is not converted to WAV. Install it from Settings. |
| Windows warns about `whisper-server.exe` | SmartScreen or antivirus may flag the downloaded binary. Allow it only if you trust the official `ggml-org/whisper.cpp` release. |
| The binary does not start on Linux | Old `glibc` or a different architecture; compile `whisper.cpp` for your system or use Ubuntu 22.04+. |
| The binary does not start on Windows | Make sure the whole ZIP was extracted, including the DLLs next to `whisper-server.exe`. |
| It stays on “Transcribing…” | Check the toast and the OpenCode server log; it is usually `ffmpeg` or the binary. |
| The RPC returns 400 | The server plugin did not load: Settings → Extensions → Plugins → **Reload**. |
| It is very slow | Use `base-q5_1` or `small-q5_1`; `medium-q5_0` and `large-v3-turbo-q5_0` need more CPU. The first dictation loads the model. |
| There is no pill | The GUI API only exists in OpenCode Desktop; in the TUI use `/dictado` and `/leer`. |

## TUI on Windows and Linux

The TUI part supports whisper.cpp on both systems:

### Windows

- Select **Motor de dictado** → `whisper.cpp (local)` in `/ajustes-voz`.
- Choose the microphone in `/ajustes-voz` → **Micrófono**.
- `/dictado` records with `ffmpeg` and DirectShow and transcribes with
  whisper.cpp.
- It inserts the text with `appendPrompt` if available, or copies it to the
  clipboard and tries `Ctrl+Shift+V` with `SendKeys`.
- `/leer` uses Edge and SAPI.
- Win+H remains available as the default dictation mode.

### Linux

- `/dictado` records with `ffmpeg` (PulseAudio/ALSA) or `arecord` and transcribes
  with whisper.cpp.
- It inserts the text with `appendPrompt` if the runtime exposes it, or with
  `xdotool`/`xclip` on X11, `wtype`/`wl-clipboard` on Wayland, or the Windows
  clipboard in WSL.
- `/leer` uses Edge + `ffplay`/`mpv`; if that fails, `spd-say` or `espeak-ng`.
- `/pausar` pauses or resumes read-aloud.
- `/ajustes-voz` opens the TUI settings menu: model, language, duration,
  insertion, voice, rate, and checking/installing whisper.cpp and ffmpeg.

Linux requirements:

```bash
sudo apt install -y ffmpeg xdotool xclip
# optional, for the fallback voice
sudo apt install -y speech-dispatcher espeak-ng
```

The OpenCode server must run on Windows or Linux for whisper.cpp to be
available. Full guide: [`docs/tui.md`](tui.md).

## Privacy

The audio is written to `%TEMP%` or `/tmp`, converted locally, and transcribed
on the server's CPU. If the server is local, it is not sent to any service. Only
the first download uses the network (GitHub for the binary and Hugging Face for
the model). In the TUI, Edge sends the text to Microsoft to synthesize the
voice; use `"engine": "system"` for the local voice.

## Desktop and TUI

- **OpenCode Desktop**: loads `./gui-experimental`, so it has the pill,
  `Ctrl+Shift+M` shortcut, `/dictado`, and settings. whisper.cpp works fully on
  Windows and Linux.
- **TUI on Windows**: `/dictado` uses Win+H or whisper.cpp, depending on
  `/ajustes-voz`; `/leer` uses Edge and SAPI.
- **TUI on Linux**: `/dictado` records and transcribes with whisper.cpp;
  `/leer` uses Edge and the system player. It requires `./tui` (included) and a
  Linux server.
