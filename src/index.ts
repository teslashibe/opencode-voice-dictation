import { Plugin } from "@opencode/plugin"
import { listEdgeVoices, synthesizeEdge } from "./edge.js"
import {
  baseLanguage,
  NEMOTRON_LANGUAGES,
  SPEECH_LANGUAGES,
  uiLocale,
} from "./languages.js"
import {
  cancelNemotronInstall,
  listNemotronModels,
  NemotronEngine,
  nemotronInstallProgress,
} from "./nemotron/server.js"
import { VoiceRpc } from "./rpc.js"
import type { SubmittedDraft } from "./nemotron/submission.js"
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
 * It registers the Edge TTS, WhisperX, whisper.cpp and Nemotron RPCs. Running
 * them here (instead of in the Electron main process) lets their dependencies
 * resolve from the plugin's own node_modules.
 */
export default Plugin.define({
  id: "voice-dictation",
  async setup(ctx) {
    const whisper = new WhisperEngine()
    const whisperCpp = new WhisperCppEngine()
    const nemotron = new NemotronEngine()
    void nemotron.warmup()
    await ctx.session.hook("prompt", ({ sessionID, prompt }) => nemotron.admitPrompt(sessionID, prompt))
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
      nemotronStatus: async (input) => nemotron.status((input as { model: string }).model),
      nemotronModels: async () => listNemotronModels(),
      nemotronDelete: async (input) => nemotron.delete((input as { model: string }).model),
      nemotronInstallProgress: async () => nemotronInstallProgress(),
      nemotronCancelInstall: async () => cancelNemotronInstall(),
      nemotronInstall: async (input) => nemotron.install((input as { model: string }).model),
      nemotronTranscribe: async (input) =>
        nemotron.transcribe(
          input as { audio: string; mime: string; language: string; model: string },
        ),
      nemotronStart: async (input) =>
        ({ id: await nemotron.start(input as { language: string; model: string }) }),
      nemotronFeed: async (input) =>
        nemotron.feed((input as { id: string; pcm: string }).id, (input as { id: string; pcm: string }).pcm),
      nemotronStop: async (input) => {
        const { id, submitted } = input as { id: string; submitted?: SubmittedDraft }
        return nemotron.stop(id, submitted)
      },
      nemotronCancel: async (input) => {
        nemotron.cancel((input as { id: string }).id)
        return { ok: true }
      },
      nemotronCaptureStart: async (input) => ({
        id: await nemotron.startCapture(
          input as { language: string; model: string; chunkMs?: number; device?: string; sessionID?: string },
        ),
      }),
      nemotronCapturePoll: async (input) =>
        nemotron.pollCapture((input as { id: string }).id),
      capabilities: async () => ({
        platform: process.platform === "darwin" ? "macos" : process.platform,
        engines:
          process.platform === "linux"
            ? ["whispercpp", "nemotron"]
            : process.platform === "win32"
              ? ["windows", "system", "whisper", "whispercpp", "nemotron"]
              : process.platform === "darwin"
                ? ["nemotron"]
                : [],
      }),
      speechLanguages: async (input) => {
        const { engine } = input as { engine: string }
        if (engine !== "nemotron") return SPEECH_LANGUAGES

        // The runtime knows the exact set shipped by the loaded GGUF. Until a
        // model is loaded, fall back to the documented production locales.
        const loaded = nemotron.loadedLanguages()
        if (loaded.length === 0) return NEMOTRON_LANGUAGES

        const bases = new Set(loaded.map((locale) => baseLanguage(locale)))
        return SPEECH_LANGUAGES.filter((language) => bases.has(language.code))
      },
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
      nemotron.dispose()
    }
  },
})

