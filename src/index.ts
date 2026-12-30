import { Plugin } from "@opencode/plugin"
import { listEdgeVoices, synthesizeEdge } from "./edge.js"
import { SPEECH_LANGUAGES, uiLocale } from "./languages.js"
import { LiveEngine } from "./live/server.js"
import type { SubmittedDraft } from "./live/submission.js"
import { VoiceRpc } from "./rpc.js"
import { WhisperEngine } from "./whisper/server.js"
import {
  cancelWhisperCppInstall,
  deleteWhisperCppModel,
  installWhisperCpp,
  listWhisperCppModels,
  WhisperCppEngine,
  installFfmpeg,
  whisperCppInstallProgress,
} from "./whispercpp/server.js"

/**
 * Server part of the plugin.
 *
 * It registers the Edge TTS, WhisperX, whisper.cpp and live dictation RPCs.
 * Running them here (instead of in the Electron main process) lets their
 * dependencies resolve from the plugin's own node_modules.
 */
export default Plugin.define({
  id: "voice-dictation",
  async setup(ctx) {
    const whisper = new WhisperEngine()
    const whisperCpp = new WhisperCppEngine()
    const live = new LiveEngine()
    void live.warmup()
    await ctx.session.hook("prompt", ({ sessionID, prompt }) => live.admitPrompt(sessionID, prompt))
    const uiLocaleKey = "ui-locale"

    const readUiLocale = async () => {
      const value = await ctx.storage.get(uiLocaleKey)
      return typeof value === "string" ? uiLocale(value) : "auto"
    }

    const writeUiLocale = async (locale: string) => {
      const next = uiLocale(locale)
      await ctx.storage.set(uiLocaleKey, next)
      return { locale: next }
    }

    await ctx.rpc.register(VoiceRpc, {
      uiSettings: async () => ({ locale: await readUiLocale() }),
      setUiLocale: async (input) => writeUiLocale((input as { locale: string }).locale),
      liveStatus: async () => live.status(),
      liveTranscribe: async (input) =>
        live.transcribe(input as { audio: string; mime: string; language: string }),
      liveCaptureStart: async (input) => ({
        id: await live.startCapture(input as { language: string; device?: string; sessionID?: string }),
      }),
      liveCapturePoll: async (input) => live.pollCapture((input as { id: string }).id),
      liveStop: async (input) => {
        const { id, submitted } = input as { id: string; submitted?: SubmittedDraft }
        return live.stop(id, submitted)
      },
      liveCancel: async (input) => {
        live.cancel((input as { id: string }).id)
        return { ok: true }
      },
      capabilities: async () => ({
        platform: process.platform === "darwin" ? "macos" : process.platform,
        engines:
          process.platform === "linux"
            ? ["whispercpp"]
            : process.platform === "win32"
              ? ["windows", "system", "whisper", "whispercpp"]
              : process.platform === "darwin"
                ? ["live"]
                : [],
      }),
      speechLanguages: async () => SPEECH_LANGUAGES,
      edgeVoices: async () => listEdgeVoices(),
      edgeSpeak: async (input) => {
        const { text, voice, rate } = input as { text: string; voice: string; rate: number }
        return synthesizeEdge({ text, voice, rate })
      },
      whisperTranscribe: async (input) => {
        return whisper.transcribe(input as {
          audio: string
          mime: string
          language: string
          python: string
          model: string
        })
      },
      whisperStatus: async (input) => {
        const { python, model } = input as { python: string; model: string }
        try {
          return await whisper.warm(python, model)
        } catch (cause) {
          return {
            ...whisper.statusOf(),
            ready: false,
            error: cause instanceof Error ? cause.message : String(cause),
          }
        }
      },
      whisperCppInstall: async (input) => {
        const { model } = input as { model: string }
        return installWhisperCpp(model)
      },
      whisperCppStatus: async (input) => {
        const { model } = input as { model: string }
        return whisperCpp.status(model)
      },
      whisperCppModels: async () => listWhisperCppModels(),
      whisperCppInstallProgress: async () => whisperCppInstallProgress(),
      whisperCppCancelInstall: async () => cancelWhisperCppInstall(),
      whisperCppDelete: async (input) => {
        whisperCpp.stop()
        return deleteWhisperCppModel((input as { model: string }).model)
      },
      whisperCppInstallFfmpeg: async () => installFfmpeg(),
      whisperCppTranscribe: async (input) => {
        return whisperCpp.transcribe(input as {
          audio: string
          mime: string
          language: string
          model: string
        })
      },
    })

    return () => {
      whisper.stop()
      whisperCpp.stop()
      live.dispose()
    }
  },
})

