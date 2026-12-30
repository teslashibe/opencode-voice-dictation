# Voice dictation for OpenCode Desktop

Version 0.27.0 builds on [upstream 0.25.1](https://github.com/evious/opencode-voice-dictation/releases/tag/v0.25.1). Use OpenCode Desktop 2.6.6 with GUI contract 1.22.

```sh
opencode plugin add 'github:teslashibe/opencode-voice-dictation#v0.27.0'
```

Enable only one copy of the plugin. If you already use a local checkout, update that checkout and reload it in Desktop.

## Dictate a message

Choose **Dictate** or press **Cmd+Shift+M** on macOS. Wait for **Listening** before speaking. Words appear in the composer as you talk. The recognizer can revise the preview as it hears more.

- **Send** beside the microphone or **Enter** in the composer stops recording and waits for the final transcript. In an existing session, the plugin submits the text once. It respects queue mode. In a new draft, the text stays in the composer.
- **Keep text** stops recording and leaves the transcript ready to edit.
- **Cancel** removes the plugin's preview. If you edit the dictated words yourself, the plugin stops updating them to preserve your changes.

Use Desktop's native Send arrow for messages with attachments. The plugin's own Send button submits text only. If the request fails, the plugin restores the transcript when the composer is still empty or shows the original preview. A newer draft takes priority.

On a local server, the `prompt` hook pairs Desktop's `Composer.Submitted` notification with the exact session and draft. When they match within 750 ms, the hook replaces the preview with the final transcript before OpenCode saves the message. If the match fails, the plugin leaves any extra words in the composer. Changes to capitalization or sentence punctuation alone leave it empty. If the recognizer rewrites earlier words, review the revised transcript before sending anything else.

## Live transcription on macOS and Linux

Select the `live` engine in **Settings → Voice dictation** and turn on **Live transcription**. Turning it off records a WAV with Desktop and transcribes it on stop.

The local OpenCode server runs ffmpeg at 16 kHz mono using AVFoundation on macOS or PulseAudio on Linux. The window polls for text every 180 ms. Switching sessions cancels capture. If the window stops polling, the server closes the microphone after 15 seconds.

### Install the engine on macOS

The `live` engine runs Whisper large-v3-turbo through whisper-server from whisper.cpp. Install it with Homebrew:

```sh
brew install whisper-cpp
```

The plugin looks for the binary at `/opt/homebrew/bin/whisper-server` and then `/usr/local/bin/whisper-server`, and for the model at `~/.local/share/whisper-cpp/ggml-large-v3-turbo-q5_0.bin`. Download the model once:

```sh
mkdir -p ~/.local/share/whisper-cpp && curl -L -o ~/.local/share/whisper-cpp/ggml-large-v3-turbo-q5_0.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
```

ffmpeg decodes the audio: `brew install ffmpeg`. The server listens on `127.0.0.1:18993`. It checks for new speech about every 700 ms and transcribes the recording so far, so longer recordings can take more time. The final pass includes audio still in the ffmpeg pipe when you press Send.

## Read aloud

**Read** plays the latest assistant reply. Edge sends the text to Microsoft. Select the system voice to keep playback local. If Edge audio playback fails, the plugin tries the system voice and reports an error if both fail.

## Development

```sh
npm ci
npm run typecheck
npm test
```

To run the fork, add its directory to `plugins` in `~/.config/opencode/opencode.json`. In Desktop, open **Settings → Extensions → Plugins → Voice dictation** and choose **Reload**. Desktop asks for approval when the GUI files change.

The lockfile uses `@opencode/plugin` 2.6.1. Version 2.6.6 enables stricter checks that flag implicit `any` types in the upstream GUI.
