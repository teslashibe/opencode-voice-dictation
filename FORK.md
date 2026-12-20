# Fork additions (teslashibe)

Branch `live-streaming-dictation` adds three things on top of upstream 0.25.1:

## 1. Live streaming dictation (macOS / Linux, Nemotron)

Words appear in the composer as you speak instead of after you stop.

- The host `Audio.StartCaptureAsync` only returns bytes on stop, so live capture
  goes through ffmpeg spawned with the host `Process` service
  (`avfoundation` on macOS, `pulse` on Linux), 16 kHz mono Float32 LE
- Chunks are fed to the server's existing `nemotronStart` / `nemotronFeed` /
  `nemotronStop` streaming RPCs; committed text is written to the composer and
  tentative words show as ghost text (`Composer.SetGhostText`)
- Toggle: Settings → Voice dictation → **Live transcription**
  (`nemotron.streaming`, default on). Off = the original batch flow
- Microphone device follows the existing microphone picker; on macOS the
  avfoundation device index is resolved by name from `ffmpeg -list_devices`

## 2. Send stops recording and sends the transcription

Like Claude's voice mode: press **Enter** or the pill's **Send** row while
recording and the capture stops, the stream finalizes, and the full text goes
out as one prompt (`POST /api/session/{id}/prompt`).

- The Enter keybind is a command enabled only while recording, so normal
  composer behavior is untouched when idle
- `Composer.Submitted` is a safety net: if a prompt goes out while recording,
  the capture stops and any finalized tail is placed back in the composer
  with a toast, so no words are lost
- Pill rows while streaming: **Send** / **Keep text** / **Cancel**

## 3. Read-aloud fallback

`Audio.PlayBytesAsync` can fail silently on some hosts (observed on macOS
2.6.3: pill shows Speaking, no sound, no error). The speaker now falls back to
the OS voice (`Audio.SpeakAsync`) when byte playback fails, and shows an error
toast when both paths fail instead of stopping silently.

## Development

```sh
npm install
npm run typecheck   # server + GUI types
npm test            # 92 tests incl. 6 new GUI tests for the above
```

Run locally: point `plugins` in `~/.config/opencode/opencode.json` at this
folder, then reload the plugin in the desktop app (approval is tied to the
file hash, so changed files ask again).

Note: `@opencode/plugin` is pinned to 2.6.1 in the lockfile; 2.6.6's stricter
base tsconfig flags pre-existing implicit-any in upstream GUI files.
