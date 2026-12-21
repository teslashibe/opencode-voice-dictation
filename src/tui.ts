import { Plugin } from "@opencode/plugin/tui"
import { homedir } from "node:os"
import { join } from "node:path"
import { VoiceRpc } from "./rpc.js"
import { chunkForSpeech, cleanForSpeech } from "./speech-text.js"
import { speakSapi } from "./sapi-speech.js"
import { playMp3Base64 as playMp3Windows } from "./tui/player.js"
import { insertIntoPrompt } from "./tui/insert.js"
import { startLinuxRecording, type LinuxRecording } from "./tui/linux/dictation.js"
import { listWindowsMicrophones, startWindowsRecording, type WindowsRecording } from "./tui/windows/dictation.js"
import { playMp3Base64 as playMp3Linux, speakLinux } from "./tui/linux/playback.js"
import { createStatusController, type StatusController } from "./tui/status.js"
import { tuiTranslate } from "./tui/i18n.js"
import { firstVoiceForLanguage, resolveVoiceLanguage, voicesForLanguage } from "./voice-language.js"
import {
  languageLabel,
  NEMOTRON_LANGUAGES,
  SPEECH_LANGUAGES,
  uiLocale,
  UI_LOCALES,
} from "./languages.js"
import { buildWhisperPrompt, mergeTerms, termCount } from "./terms.js"
import { systemLocale } from "./system-locale.js"
import { sendVoiceTypingShortcut } from "./win-h.js"

const DEFAULT_VOICE = ""
const DEFAULT_RATE = 1
const DEFAULT_MODEL = "base-q5_1"
const DEFAULT_LANGUAGE = "auto"
const DEFAULT_MAX_SECONDS = 60
const MAX_EDGE_CHUNK = 4000

type TuiVoice = { id: string; label: string; locale?: string }

const FALLBACK_VOICES: TuiVoice[] = [
  { id: "es-ES-XimenaNeural", label: "es-ES · Ximena", locale: "es-ES" },
  { id: "es-MX-DaliaNeural", label: "es-MX · Dalia", locale: "es-MX" },
  { id: "en-US-AriaNeural", label: "en-US · Aria", locale: "en-US" },
  { id: "en-US-GuyNeural", label: "en-US · Guy", locale: "en-US" },
  { id: "pt-BR-FranciscaNeural", label: "pt-BR · Francisca", locale: "pt-BR" },
  { id: "pt-BR-AntonioNeural", label: "pt-BR · Antonio", locale: "pt-BR" },
  { id: "ru-RU-DmitryNeural", label: "ru-RU · Dmitry", locale: "ru-RU" },
  { id: "ru-RU-SvetlanaNeural", label: "ru-RU · Svetlana", locale: "ru-RU" },
  { id: "zh-CN-XiaoxiaoNeural", label: "zh-CN · Xiaoxiao", locale: "zh-CN" },
  { id: "zh-CN-YunxiNeural", label: "zh-CN · Yunxi", locale: "zh-CN" },
  { id: "fr-FR-DeniseNeural", label: "fr-FR · Denise", locale: "fr-FR" },
  { id: "fr-FR-HenriNeural", label: "fr-FR · Henri", locale: "fr-FR" },
  { id: "id-ID-ArdiNeural", label: "id-ID · Ardi", locale: "id-ID" },
  { id: "id-ID-GadisNeural", label: "id-ID · Gadis", locale: "id-ID" },
]

type TuiSettings = {
  model: string
  language: string
  maxSeconds: number
  insert: string
  engine: string
  voice: string
  rate: number
  skipCode: boolean
  locale: string
  readLanguage: string
  terms: string
  projectTerms: Record<string, string>
  dictation: string
  micDevice: string
  threads: number
  nemotronModel: string
  chunkMs: number
}

type Active = {
  stop(): void
  pause?(): void
  resume?(): void
}

type SpeechHandle = {
  stop(): void
  pause?(): void
  resume?(): void
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === "string" && error) return error

  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>

    for (const key of ["message", "error", "detail", "defect"]) {
      const found = value[key]
      if (typeof found === "string" && found) return found
    }

    const data = value.data
    if (data && typeof data === "object") {
      const message = (data as Record<string, unknown>).message
      if (typeof message === "string" && message) return message
    }
  }

  return "error desconocido"
}

export default Plugin.define({
  id: "voice-dictation.tui",
  setup(context) {
    const optionString = (key: string, fallback: string) => {
      const value = context.options[key]
      return typeof value === "string" && value.length > 0 ? value : fallback
    }
    const optionNumber = (key: string, fallback: number) => {
      const value = context.options[key]
      return typeof value === "number" && Number.isFinite(value) ? value : fallback
    }
    const optionBoolean = (key: string, fallback: boolean) => {
      const value = context.options[key]
      return typeof value === "boolean" ? value : fallback
    }

    const initial: TuiSettings = {
      model: optionString("model", DEFAULT_MODEL),
      language: optionString("language", DEFAULT_LANGUAGE),
      maxSeconds: Math.max(5, Math.min(300, Math.round(optionNumber("maxSeconds", DEFAULT_MAX_SECONDS)))),
      insert: optionString("insert", "auto"),
      engine: optionString("engine", "edge"),
      voice: optionString("voice", DEFAULT_VOICE),
      rate: Math.max(0.5, Math.min(2, optionNumber("rate", DEFAULT_RATE))),
      skipCode: optionBoolean("skipCode", true),
      locale: UI_LOCALES.includes(optionString("locale", "auto") as never)
        ? optionString("locale", "auto")
        : "auto",
      readLanguage: optionString("readLanguage", "auto"),
      terms: optionString("terms", ""),
      projectTerms: {},
      dictation: ["winh", "whispercpp", "nemotron"].includes(
        optionString("dictation", process.platform === "win32" ? "winh" : process.platform === "darwin" ? "nemotron" : "whispercpp"),
      )
        ? optionString("dictation", process.platform === "win32" ? "winh" : process.platform === "darwin" ? "nemotron" : "whispercpp")
        : process.platform === "win32"
          ? "winh"
          : process.platform === "darwin"
            ? "nemotron"
            : "whispercpp",
      micDevice: optionString("micDevice", ""),
      threads: Math.max(0, Math.min(32, Math.round(optionNumber("threads", 0)))),
      nemotronModel: ["q8_0", "q5_k_m", "q4_k_m"].includes(optionString("nemotronModel", "q5_k_m"))
        ? optionString("nemotronModel", "q5_k_m")
        : "q5_k_m",
      chunkMs: Math.max(80, Math.min(2000, Math.round(optionNumber("chunkMs", 240)))),
    }

    const [settings, updateSettings] = context.storage.store<TuiSettings>("settings", { initial })

    const isWin = process.platform === "win32"
    const isLinux = process.platform === "linux"
    const isMac = process.platform === "darwin"
    const rpc = context.client.rpc(VoiceRpc)
    const configRoot = process.env.XDG_CONFIG_HOME || join(homedir(), ".config")
    const cliPath = join(configRoot, "opencode", "cli.json")
    const configuredLocale = optionString("locale", "auto")
    const baseLocale = uiLocale(configuredLocale) === "auto" ? "es" : uiLocale(configuredLocale)
    const voiceLocale = () => resolveVoiceLanguage(settings.readLanguage, systemLocale() || baseLocale)
    const tr = (source: string, params?: Record<string, string | number>) =>
      tuiTranslate(settings.locale === "auto" ? baseLocale : settings.locale, source, params)

    const projectTermsKey = () => context.location?.directory ?? ""
    const projectTermsValue = () => (settings.projectTerms ?? {})[projectTermsKey()] ?? ""
    const effectiveTerms = () => mergeTerms(projectTermsValue(), settings.terms)

    const chooseVoiceForLanguage = async (language: string) => {
      let list: TuiVoice[] = []

      try {
        list = (await rpc.edgeVoices({})) as TuiVoice[]
      } catch {
        list = []
      }

      if (list.length === 0) list = FALLBACK_VOICES

      const picked = firstVoiceForLanguage(list, language)
      if (!picked || picked.id === settings.voice) return

      await updateSettings((draft) => {
        draft.voice = picked.id
      })
    }

    type DialogInput = {
      title?: string
      message?: string
      label?: { confirm?: string; cancel?: string }
      options?: readonly { title: string; value: string; description?: string; disabled?: boolean; category?: string }[]
    }

    const trDialog = (input: DialogInput): any => ({
      ...input,
      ...(input.title ? { title: tr(input.title) } : {}),
      ...(input.message ? { message: tr(input.message) } : {}),
      ...(input.label
        ? {
            label: {
              ...input.label,
              ...(input.label.confirm ? { confirm: tr(input.label.confirm) } : {}),
              ...(input.label.cancel ? { cancel: tr(input.label.cancel) } : {}),
            },
          }
        : {}),
      ...(input.options
        ? {
            options: input.options.map((option) => ({
              ...option,
              title: tr(option.title),
              ...(option.description ? { description: tr(option.description) } : {}),
            })),
          }
        : {}),
    })

    const ui = {
      ...context.ui,
      toast: {
        show: (options: { title?: string; message: string; variant?: "info" | "success" | "warning" | "error"; duration?: number }) =>
          context.ui.toast.show({
            ...options,
            ...(options.title ? { title: tr(options.title) } : {}),
            message: tr(options.message),
          }),
      },
      dialog: {
        ...context.ui.dialog,
        alert: (options: any) => context.ui.dialog.alert(trDialog(options)),
        confirm: (options: any) => context.ui.dialog.confirm(trDialog(options)),
        select: (options: any) => context.ui.dialog.select(trDialog(options)),
        prompt: (options: any) => context.ui.dialog.prompt(trDialog(options)),
      },
    } as typeof context.ui

    // The server keeps one interface language shared by Desktop and TUI.
    void rpc
      .uiSettings({})
      .then(async (value) => {
        const shared = uiLocale((value as { locale: string }).locale)
        if (shared !== settings.locale) {
          await updateSettings((draft) => {
            draft.locale = shared
          })
          status?.setLocale(shared === "auto" ? baseLocale : shared)
        }
      })
      .catch(() => {})

    let generation = 0
    let busy = false
    let paused = false
    let active: Active | undefined
    let recording: LinuxRecording | WindowsRecording | undefined
    let transcribing = false
    let prepared = false
    let preparedNemotron = false
    let ffmpegCommand = "ffmpeg"
    let pasteHintShown = false
    let status: StatusController | undefined

    const toast = (message: string, variant: "info" | "success" | "warning" | "error" = "info") => {
      ui.toast.show({ title: "Dictado por voz", message, variant })
    }

    const stop = () => {
      generation++
      active?.stop()
      active = undefined
      busy = false
      paused = false
      status?.setMode("idle")
    }

    const cancelRecording = () => {
      const current = recording
      recording = undefined
      current?.cancel()
      status?.setMode("idle")
    }

    const speakSystem = (text: string, current: number) => {
      return new Promise<void>((resolve) => {
        let settled = false
        let wrapper: Active | undefined

        const finish = () => {
          if (settled) return
          settled = true
          if (active === wrapper) active = undefined
          resolve()
        }

        const onDone = (ok: boolean) => {
          if (!ok && current === generation) {
            toast("Tampoco se pudo reproducir con la voz del sistema.", "error")
          }
          finish()
        }

        const handle: SpeechHandle = isWin
          ? speakSapi({ text, rate: settings.rate, voice: "" }, onDone)
          : speakLinux(text, settings.rate, onDone)

        wrapper = {
          stop() {
            handle.stop()
            finish()
          },
          ...(handle.pause ? { pause: () => handle.pause!() } : {}),
          ...(handle.resume ? { resume: () => handle.resume!() } : {}),
        }

        if (!settled) active = wrapper
        if (current !== generation) {
          handle.stop()
          finish()
        }
      })
    }

    const ensureWhisperCpp = async (): Promise<boolean> => {
      if (prepared) return true
      const model = settings.model

      type Status = {
        installed: boolean
        ready: boolean
        model: string
        error: string
        ffmpeg: boolean
        ffmpegVersion: string
        ffmpegPath: string
      }

      try {
        const caps = (await rpc.capabilities({})) as { platform: string; engines: string[] }
        if (!["linux", "win32"].includes(caps.platform) || !caps.engines.includes("whispercpp")) {
          toast("El servidor de OpenCode no es Windows/Linux; whisper.cpp no está disponible en él.", "error")
          return false
        }

        let status = (await rpc.whisperCppStatus({ model })) as Status
        if (status.ffmpegPath) ffmpegCommand = status.ffmpegPath
        if (status.error) {
          toast(tr("whisper.cpp no está listo: {error}", { error: status.error }), "error")
          return false
        }

        if (!status.installed) {
          const accepted = await ui.dialog.confirm({
            title: "whisper.cpp",
            message: tr("Falta el motor o el modelo {model}. ¿Descargarlo ahora?", { model }),
            label: { confirm: "Descargar", cancel: "Cancelar" },
          })

          if (!accepted) {
            toast("Dictado cancelado: falta whisper.cpp. Puedes instalarlo desde Ajustes de Desktop.", "warning")
            return false
          }

          toast("Descargando whisper.cpp…", "info")
          const install = (await rpc.whisperCppInstall({ model })) as { ok: boolean; model: string; error: string }
          if (!install.ok) {
            toast(tr("No se pudo instalar whisper.cpp: {error}", { error: install.error }), "error")
            return false
          }

          status = (await rpc.whisperCppStatus({ model })) as Status
          if (status.ffmpegPath) ffmpegCommand = status.ffmpegPath
        }

        if (!status.ffmpeg) {
          const accepted = await ui.dialog.confirm({
            title: "ffmpeg",
            message: "ffmpeg es necesario para convertir el audio. ¿Instalarlo ahora?",
            label: { confirm: "Instalar", cancel: "Cancelar" },
          })

          if (!accepted) {
            toast(
              tr("ffmpeg es necesario. Instálalo con: {command}", {
                command:
                  process.platform === "win32"
                    ? "winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements"
                    : "sudo apt install -y ffmpeg",
              }),
              "warning",
            )
            return false
          }

          const install = (await rpc.whisperCppInstallFfmpeg({})) as {
            ok: boolean
            error: string
            command: string
          }
          if (!install.ok) {
            const command = install.command ? ` ${install.command}` : ""
            toast(tr("No se pudo instalar ffmpeg: {error}.{command}", { error: install.error, command }), "error")
            return false
          }

          status = (await rpc.whisperCppStatus({ model })) as Status
          if (status.ffmpegPath) ffmpegCommand = status.ffmpegPath
        }

        if (!status.installed || !status.ffmpeg) {
          toast("whisper.cpp o ffmpeg siguen sin estar listos.", "error")
          return false
        }

        prepared = true
        return true
      } catch (error) {
        toast(tr("No se pudo comprobar whisper.cpp: {error}", { error: tr(errorMessage(error)) }), "error")
        return false
      }
    }

    const ensureNemotron = async (): Promise<boolean> => {
      if (preparedNemotron) return true

      try {
        const caps = (await rpc.capabilities({})) as { platform: string; engines: string[] }
        if (!["linux", "win32", "macos", "darwin"].includes(caps.platform) || !caps.engines.includes("nemotron")) {
          toast("El servidor de OpenCode no tiene Nemotron disponible.", "error")
          return false
        }

        type Status = { installed: boolean; runtime: boolean; model: string; backend: string; error: string }
        let status = (await rpc.nemotronStatus({ model: settings.nemotronModel })) as Status

        if (!status.installed) {
          const accepted = await ui.dialog.confirm({
            title: "Nemotron",
            message: tr("Falta el modelo Nemotron {model}. ¿Descargarlo ahora?", { model: settings.nemotronModel }),
            label: { confirm: "Descargar", cancel: "Cancelar" },
          })
          if (!accepted) {
            toast("Dictado cancelado: falta Nemotron. Puedes instalarlo desde Ajustes de Desktop.", "warning")
            return false
          }

          toast("Descargando Nemotron…", "info")
          const install = (await rpc.nemotronInstall({ model: settings.nemotronModel })) as {
            ok: boolean
            model: string
            error: string
          }
          if (!install.ok) {
            toast(tr("No se pudo instalar Nemotron: {error}", { error: install.error }), "error")
            return false
          }
          status = (await rpc.nemotronStatus({ model: settings.nemotronModel })) as Status
        }

        if (!status.runtime) {
          toast(tr("Nemotron no está listo: {error}", { error: status.error || "transcribe.cpp" }), "error")
          return false
        }

        const ffmpeg = (await rpc.whisperCppStatus({ model: settings.model })) as {
          ffmpeg: boolean
          ffmpegPath: string
        }
        if (ffmpeg.ffmpegPath) ffmpegCommand = ffmpeg.ffmpegPath

        if (!ffmpeg.ffmpeg) {
          const accepted = await ui.dialog.confirm({
            title: "ffmpeg",
            message: "ffmpeg es necesario para convertir el audio. ¿Instalarlo ahora?",
            label: { confirm: "Instalar", cancel: "Cancelar" },
          })
          if (!accepted) {
            toast(
              tr("ffmpeg es necesario. Instálalo con: {command}", {
                command:
                  process.platform === "win32"
                    ? "winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements"
                    : "sudo apt install -y ffmpeg",
              }),
              "warning",
            )
            return false
          }

          const install = (await rpc.whisperCppInstallFfmpeg({})) as { ok: boolean; error: string; command: string }
          if (!install.ok) {
            toast(tr("No se pudo instalar ffmpeg: {error}", { error: install.error }), "error")
            return false
          }
        }

        preparedNemotron = true
        return true
      } catch (error) {
        toast(tr("No se pudo comprobar Nemotron: {error}", { error: tr(errorMessage(error)) }), "error")
        return false
      }
    }

    const stopLocal = async () => {
      const current = recording
      recording = undefined
      if (!current) return

      transcribing = true
      status?.setMode("transcribing")
      toast("Transcribiendo…", "info")

      try {
        const captured = await current.stop()
        const result = (settings.dictation === "nemotron"
          ? await rpc.nemotronTranscribe({
              audio: captured.audio,
              mime: captured.mime,
              language: settings.language,
              model: settings.nemotronModel,
            })
          : await rpc.whisperCppTranscribe({
              audio: captured.audio,
              mime: captured.mime,
              language: settings.language,
              model: settings.model,
              threads: settings.threads,
              prompt: buildWhisperPrompt(effectiveTerms()),
            })) as { text: string; language: string }

        const text = result.text.trim()
        if (!text) {
          toast("No se entendió el audio.", "info")
          return
        }

        const inserted = await insertIntoPrompt(context, text, { mode: settings.insert })
        if (!inserted.ok) {
          toast(inserted.message, "error")
          return
        }

        const multiline = text.includes("\n")
        const hint = multiline && !pasteHintShown
        if (hint) pasteHintShown = true
        const extra = hint
          ? ` ${tr("Si la TUI muestra «pegó N líneas», pon \"prompt.paste\": \"full\" en {path} para ver el texto completo.", { path: cliPath })}`
          : ""

        if (inserted.message) toast(inserted.message + extra, "info")
        else if (extra) toast(`${tr("Dictado insertado.")}${extra}`, "info")
        else toast("Dictado insertado.", "success")
      } catch (error) {
        toast(tr("No se pudo transcribir: {error}", { error: tr(errorMessage(error)) }), "error")
      } finally {
        transcribing = false
        status?.setMode("idle")
      }
    }

    const dictateLocal = async () => {
      if (recording) {
        await stopLocal()
        return
      }

      if (transcribing) {
        toast("Espera a que termine la transcripción.", "info")
        return
      }

      if (active) stop()

      const route = ui.router.current()
      if (route.type !== "session") {
        toast("Abre una sesión para dictar en el prompt.", "warning")
        return
      }

      if (settings.dictation === "nemotron") {
        if (!(await ensureNemotron())) return
      } else if (!(await ensureWhisperCpp())) {
        return
      }
      const maxSeconds = Math.max(5, Math.min(300, Math.round(settings.maxSeconds)))

      try {
        recording = isWin
          ? await startWindowsRecording({ maxSeconds, device: settings.micDevice, ffmpeg: ffmpegCommand })
          : await startLinuxRecording({ maxSeconds })
        status?.setMode("recording")
        toast(tr("Grabando… Pulsa /dictado otra vez para parar (máx. {seconds}s).", { seconds: maxSeconds }), "info")
      } catch (error) {
        status?.setMode("idle")
        toast(tr("No se pudo grabar: {error}", { error: tr(errorMessage(error)) }), "error")
      }
    }

    const dictateWindows = async () => {
      if (active) stop()

      try {
        await sendVoiceTypingShortcut()
        toast("Dictado de Windows abierto. Habla y el texto aparecerá en el prompt.", "info")
      } catch (error) {
        toast(tr("No se pudo abrir el dictado: {error}", { error: tr(errorMessage(error)) }), "error")
      }
    }

    const dictate = async () => {
      if (isWin && settings.dictation === "winh") return dictateWindows()
      if (isWin || isLinux || isMac) return dictateLocal()
      toast("El dictado de la TUI solo está disponible en Windows y Linux.", "warning")
    }

    const read = async () => {
      if (busy || active) {
        stop()
        toast("Lectura detenida.", "info")
        return
      }

      if (recording) {
        cancelRecording()
        toast("Dictado cancelado para no capturar la lectura.", "warning")
      }

      if (transcribing) {
        toast("Espera a que termine la transcripción.", "info")
        return
      }

      const route = ui.router.current()
      if (route.type !== "session") {
        toast("Abre una sesión para leer su última respuesta.", "warning")
        return
      }

      const current = ++generation
      busy = true
      paused = false

      try {
        const response = await context.client.message.list({
          sessionID: route.sessionID,
          type: "assistant",
          order: "desc",
          limit: 10,
        })
        if (current !== generation) return

        const message = response.data.find(
          (entry) =>
            entry.type === "assistant" &&
            entry.content.some((part) => part.type === "text" && part.text.trim().length > 0),
        )
        if (!message || message.type !== "assistant") {
          toast("No hay una respuesta para leer.", "info")
          return
        }

        const text = message.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n")
        const cleaned = cleanForSpeech(text, settings.skipCode)
        if (!cleaned) {
          toast("La última respuesta no tiene texto para leer.", "info")
          return
        }

        status?.setMode("reading")

        if (settings.engine === "system") {
          await speakSystem(cleaned, current)
          return
        }

        let edgeFailed = false
        const readVoice =
          settings.voice ||
          firstVoiceForLanguage(FALLBACK_VOICES, voiceLocale())?.id ||
          "en-US-AriaNeural"
        for (const chunk of chunkForSpeech(cleaned, MAX_EDGE_CHUNK)) {
          if (current !== generation) return

          let audio: string
          try {
            const result = (await rpc.edgeSpeak({
              text: chunk,
              voice: readVoice,
              rate: settings.rate,
            })) as string
            if (typeof result !== "string" || result.length === 0) {
              edgeFailed = true
              break
            }
            audio = result
          } catch {
            edgeFailed = true
            break
          }
          if (current !== generation) return

          const playback = await (isWin ? playMp3Windows(audio) : playMp3Linux(audio))
          active = playback
          const ok = await playback.done
          if (active === playback) active = undefined
          if (current !== generation) return

          if (!ok) {
            edgeFailed = true
            break
          }
        }

        if (!edgeFailed || current !== generation) return

        toast("No se pudo usar Edge. Usando la voz del sistema.", "warning")
        await speakSystem(cleaned, current)
      } catch (error) {
        if (current === generation) {
          toast(tr("No se pudo leer la respuesta: {error}", { error: tr(errorMessage(error)) }), "error")
        }
      } finally {
        if (current === generation) {
          busy = false
          status?.setMode("idle")
        }
      }
    }

    const togglePause = () => {
      if (!active) {
        toast("No hay una lectura activa.", "info")
        return
      }

      if (!active.pause || !active.resume) {
        toast("Este reproductor no permite pausar; puedes detener con /leer.", "warning")
        return
      }

      if (paused) {
        active.resume()
        paused = false
        status?.setMode("reading")
        toast("Lectura reanudada.", "info")
      } else {
        active.pause()
        paused = true
        status?.setMode("paused")
        toast("Lectura pausada.", "info")
      }
    }

    const settingsMenu = async () => {
      // Pick up a language changed from Desktop before showing the menu.
      try {
        const value = await rpc.uiSettings({})
        const shared = uiLocale((value as { locale: string }).locale)
        if (shared !== settings.locale) {
          await updateSettings((draft) => {
            draft.locale = shared
          })
          status?.setLocale(shared === "auto" ? baseLocale : shared)
        }
      } catch {}

      while (true) {
        const options: Array<{ title: string; value: string; description?: string }> = []

        options.push({
          title: "Motor de dictado",
          value: "dictation",
          description:
            settings.dictation === "nemotron"
              ? "Nemotron Streaming (local)"
              : settings.dictation === "whispercpp"
                ? "whisper.cpp (local)"
                : "Windows Voice Typing (Win+H)",
        })

        const localDictation = isWin ? settings.dictation !== "winh" : true
        const nemotronDictation = isWin || isLinux || isMac ? settings.dictation === "nemotron" : false

        if (localDictation) {
          if (nemotronDictation) {
            options.push(
              { title: "Modelo Nemotron", value: "nemotronModel", description: settings.nemotronModel },
              { title: "Chunk de streaming", value: "chunk", description: `${settings.chunkMs} ms` },
              {
                title: "Idiomas de Nemotron",
                value: "nemotronLanguages",
                description: tr("32 locales · sin indonesio"),
              },
            )
          } else {
            options.push(
              { title: "Modelo", value: "model", description: settings.model },
              {
                title: "Hilos",
                value: "threads",
                description: settings.threads && settings.threads > 0 ? String(settings.threads) : "Automático",
              },
            )
          }
          options.push(
            { title: "Idioma", value: "language", description: settings.language === "auto" ? "Automático" : languageLabel(settings.language) },
            { title: "Duración máxima", value: "maxSeconds", description: `${settings.maxSeconds} s` },
            { title: "Inserción", value: "insert", description: settings.insert },
          )
          if (!nemotronDictation) {
            options.push(
              {
                title: "Términos globales",
                value: "termsGlobal",
                description: tr("{count} términos", { count: termCount(settings.terms) }),
              },
              {
                title: "Términos del proyecto",
                value: "termsProject",
                description: tr("{count} términos", { count: termCount(projectTermsValue()) }),
              },
            )
          }
          if (isWin) {
            options.push({
              title: "Micrófono",
              value: "mic",
              description: settings.micDevice || "Automático",
            })
          }
        }

        options.push(
          {
            title: "Idioma de la interfaz",
            value: "locale",
            description: settings.locale === "auto" ? "Automático" : settings.locale,
          },
          { title: "Motor de lectura", value: "engine", description: settings.engine },
          { title: "Idioma de lectura", value: "readLanguage", description: settings.readLanguage === "auto" ? "Automático" : languageLabel(settings.readLanguage) },
          { title: "Voz", value: "voice", description: settings.voice },
          { title: "Velocidad", value: "rate", description: `${settings.rate}×` },
          { title: "Omitir código", value: "skipCode", description: settings.skipCode ? "sí" : "no" },
          { title: "Ver texto completo al dictar", value: "paste", description: "Cómo mostrar todas las líneas" },
        )

        if (localDictation) {
          if (nemotronDictation) {
            options.push(
              { title: "Comprobar Nemotron", value: "nemotronStatus", description: "Runtime y modelo" },
              { title: "Instalar Nemotron", value: "nemotronInstall", description: "Descargar el modelo GGUF" },
            )
          } else {
            options.push(
              { title: "Comprobar whisper.cpp", value: "status", description: "Motor, modelo y ffmpeg" },
              { title: "Instalar whisper.cpp", value: "install", description: "Descargar el motor/modelo" },
            )
          }
          options.push({ title: "Instalar ffmpeg", value: "ffmpeg", description: "Conversión de audio" })
        }

        options.push(
          { title: "Restablecer", value: "reset", description: "Valores de opencode.jsonc" },
          { title: "Salir", value: "done" },
        )

        const choice = await ui.dialog.select({
          title: "Ajustes de dictado por voz",
          options,
        })

        if (!choice || choice === "done") return

        if (choice === "dictation") {
          const value = await ui.dialog.select({
            title: "Motor de dictado",
            current: settings.dictation,
            options: [
              ...(isWin ? [{ title: "Windows Voice Typing (Win+H)", value: "winh" }] : []),
              { title: "whisper.cpp (local)", value: "whispercpp" },
              { title: "Nemotron Streaming (local)", value: "nemotron" },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.dictation = value
            })
            prepared = false
            preparedNemotron = false
          }
          continue
        }

        if (choice === "nemotronModel") {
          const value = await ui.dialog.select({
            title: "Modelo Nemotron",
            current: settings.nemotronModel,
            options: [
              { title: "Q8_0", value: "q8_0", description: "751 MB · máxima precisión" },
              { title: "Q5_K_M", value: "q5_k_m", description: "560 MB · equilibrado" },
              { title: "Q4_K_M", value: "q4_k_m", description: "496 MB · más rápido" },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.nemotronModel = value
            })
            preparedNemotron = false
          }
          continue
        }

        if (choice === "chunk") {
          const value = await ui.dialog.select({
            title: "Chunk de streaming",
            current: String(settings.chunkMs),
            options: [
              { title: "240 ms", value: "240" },
              { title: "480 ms", value: "480" },
              { title: "1120 ms", value: "1120" },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.chunkMs = Number(value) || 240
            })
          }
          continue
        }

        if (choice === "nemotronLanguages") {
          await ui.dialog.alert({
            title: "Idiomas de Nemotron",
            message:
              "Nemotron cubre 32 locales y no incluye indonesio. Para indonesio usa whisper.cpp o WhisperX.",
          })
          continue
        }

        if (choice === "nemotronStatus") {
          try {
            const status = (await rpc.nemotronStatus({ model: settings.nemotronModel })) as {
              installed: boolean
              model: string
              runtime: boolean
              backend: string
              error: string
            }
            await ui.dialog.alert({
              title: "Nemotron",
              message: [
                `Modelo: ${status.model}`,
                `Instalado: ${status.installed ? "sí" : "no"}`,
                `Runtime: ${status.runtime ? "sí" : "no"}`,
                `Backend: ${status.backend || "—"}`,
                `Error: ${status.error || "—"}`,
              ].join("\n"),
            })
          } catch (error) {
            toast(tr("No se pudo comprobar Nemotron: {error}", { error: tr(errorMessage(error)) }), "error")
          }
          continue
        }

        if (choice === "nemotronInstall") {
          const accepted = await ui.dialog.confirm({
            title: "Nemotron",
            message: tr("¿Descargar el modelo Nemotron {model}?", { model: settings.nemotronModel }),
            label: { confirm: "Descargar", cancel: "Cancelar" },
          })
          if (!accepted) continue

          toast("Descargando Nemotron…", "info")
          try {
            const result = (await rpc.nemotronInstall({ model: settings.nemotronModel })) as {
              ok: boolean
              model: string
              error: string
            }
            if (result.ok) {
              preparedNemotron = false
              toast(tr("Nemotron instalado: {model}", { model: result.model }), "success")
            } else {
              toast(tr("No se pudo instalar Nemotron: {error}", { error: result.error }), "error")
            }
          } catch (error) {
            toast(tr("No se pudo instalar Nemotron: {error}", { error: tr(errorMessage(error)) }), "error")
          }
          continue
        }

        if (choice === "mic") {
          let devices: string[] = []
          try {
            const status = (await rpc.whisperCppStatus({ model: settings.model })) as { ffmpegPath?: string }
            if (status.ffmpegPath) ffmpegCommand = status.ffmpegPath
          } catch {}
          try {
            devices = await listWindowsMicrophones(ffmpegCommand)
          } catch (error) {
            toast(tr("No se pudo listar los micrófonos: {error}", { error: tr(errorMessage(error)) }), "error")
            continue
          }

          if (devices.length === 0) {
            toast("No se encontró ningún micrófono.", "warning")
            continue
          }

          const value = await ui.dialog.select({
            title: "Micrófono",
            current: settings.micDevice,
            options: [
              { title: "Automático", value: "" },
              ...devices.map((device) => ({ title: device, value: device })),
            ],
          })
          if (value !== undefined) {
            await updateSettings((draft) => {
              draft.micDevice = value
            })
          }
          continue
        }

        if (choice === "model") {
          const value = await ui.dialog.select({
            title: "Modelo whisper.cpp",
            current: settings.model,
            options: [
              { title: "base-q5_1", value: "base-q5_1", description: "57 MB · recomendado" },
              { title: "small-q5_1", value: "small-q5_1", description: "180 MB · más preciso" },
              { title: "medium-q5_0", value: "medium-q5_0", description: "514 MB · más preciso" },
              {
                title: "large-v3-turbo-q5_0",
                value: "large-v3-turbo-q5_0",
                description: "547 MB · máxima precisión",
              },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.model = value
            })
            prepared = false
          }
          continue
        }

        if (choice === "language") {
          const list = nemotronDictation ? NEMOTRON_LANGUAGES : SPEECH_LANGUAGES
          const value = await ui.dialog.select({
            title: "Idioma del dictado",
            current: settings.language,
            options: [
              { title: "Automático", value: "auto" },
              ...list.map((language) => ({
                title: language.native,
                value: language.code,
                description: language.english,
              })),
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.language = value
            })
          }
          continue
        }

        if (choice === "termsGlobal") {
          const value = await ui.dialog.prompt({
            title: "Términos globales",
            description: "Nombres de funciones, flags, rutas y productos separados por comas.",
            placeholder: "opencode, whisper.cpp, Nemotron, --max-tokens",
            value: settings.terms,
          })
          if (value !== undefined) {
            await updateSettings((draft) => {
              draft.terms = value
            })
          }
          continue
        }

        if (choice === "termsProject") {
          const key = projectTermsKey()
          if (!key) {
            toast("Abre una sesión para editar el glosario del proyecto.", "warning")
            continue
          }
          const value = await ui.dialog.prompt({
            title: "Términos del proyecto",
            description: "Nombres de funciones, flags, rutas y productos separados por comas.",
            placeholder: "opencode, whisper.cpp, Nemotron, --max-tokens",
            value: projectTermsValue(),
          })
          if (value !== undefined) {
            await updateSettings((draft) => {
              draft.projectTerms = { ...(draft.projectTerms ?? {}), [key]: value }
            })
          }
          continue
        }

        if (choice === "readLanguage") {
          const value = await ui.dialog.select({
            title: "Idioma de lectura",
            current: settings.readLanguage,
            options: [
              { title: "Automático", value: "auto" },
              ...SPEECH_LANGUAGES.map((language) => ({
                title: language.native,
                value: language.code,
                description: language.english,
              })),
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.readLanguage = value
            })
            await chooseVoiceForLanguage(resolveVoiceLanguage(value, systemLocale() || baseLocale))
          }
          continue
        }

        if (choice === "threads") {
          const value = await ui.dialog.select({
            title: "Hilos de whisper.cpp",
            current: String(settings.threads),
            options: [
              { title: "Automático", value: "0", description: "80 % de las CPU, máximo 16" },
              { title: "2", value: "2" },
              { title: "4", value: "4" },
              { title: "6", value: "6" },
              { title: "8", value: "8" },
              { title: "10", value: "10" },
              { title: "12", value: "12" },
              { title: "16", value: "16" },
            ],
          })
          if (value !== undefined) {
            await updateSettings((draft) => {
              draft.threads = Number(value) || 0
            })
            prepared = false
          }
          continue
        }

        if (choice === "maxSeconds") {
          const value = await ui.dialog.select({
            title: "Duración máxima de grabación",
            current: String(settings.maxSeconds),
            options: [
              { title: "30 segundos", value: "30" },
              { title: "60 segundos", value: "60" },
              { title: "120 segundos", value: "120" },
              { title: "300 segundos", value: "300" },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.maxSeconds = Number(value)
            })
          }
          continue
        }

        if (choice === "insert") {
          const value = await ui.dialog.select({
            title: "Cómo insertar el texto",
            current: settings.insert,
            options: [
              { title: "Automático", value: "auto", description: "appendPrompt → xdotool/portapapeles" },
              { title: "Escribir", value: "type", description: "xdotool/wtype" },
              { title: "Portapapeles", value: "clipboard", description: "Copia y no pega automáticamente" },
              { title: "appendPrompt", value: "append", description: "Solo si la TUI lo expone" },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.insert = value
            })
          }
          continue
        }

        if (choice === "locale") {
          const value = await ui.dialog.select({
            title: "Idioma de la interfaz",
            current: settings.locale,
            options: [
              { title: "Español", value: "es" },
              { title: "English", value: "en" },
              { title: "Português", value: "pt" },
              { title: "Русский", value: "ru" },
              { title: "中文", value: "zh" },
              { title: "Français", value: "fr" },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.locale = value
            })
            status?.setLocale(value === "auto" ? baseLocale : value)
            try {
              await rpc.setUiLocale({ locale: value })
            } catch {
              toast("No se pudo guardar el idioma compartido.", "warning")
            }
          }
          continue
        }

        if (choice === "engine") {
          const value = await ui.dialog.select({
            title: "Motor de lectura",
            current: settings.engine,
            options: [
              { title: "Edge (online)", value: "edge" },
              { title: "Sistema (offline)", value: "system" },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.engine = value
            })
          }
          continue
        }

        if (choice === "voice") {
          let voices: TuiVoice[] = []

          try {
            const result = (await rpc.edgeVoices({})) as TuiVoice[]
            voices = result.map((voice) => ({ id: voice.id, label: voice.label, locale: voice.locale }))
          } catch {
            voices = []
          }

          if (voices.length === 0) voices = FALLBACK_VOICES

          const language = voiceLocale()
          const current = voices.find((voice) => voice.id === settings.voice)
          voices = voicesForLanguage(voices, language)
          if (current && !voices.some((voice) => voice.id === current.id)) {
            voices.unshift({ ...current, label: `${current.label} ${tr("(actual)")}` })
          }

          const value = await ui.dialog.select({
            title: "Voz de lectura",
            current: settings.voice,
            options: voices.map((voice) => ({
              title: voice.label,
              value: voice.id,
              description: voice.id,
            })),
          })
          if (value) {
            await updateSettings((draft) => {
              draft.voice = value
            })
          }
          continue
        }

        if (choice === "rate") {
          const value = await ui.dialog.select({
            title: "Velocidad de lectura",
            current: String(settings.rate),
            options: [
              { title: "0,8×", value: "0.8" },
              { title: "1×", value: "1" },
              { title: "1,2×", value: "1.2" },
              { title: "1,5×", value: "1.5" },
            ],
          })
          if (value) {
            await updateSettings((draft) => {
              draft.rate = Number(value)
            })
          }
          continue
        }

        if (choice === "skipCode") {
          const value = await ui.dialog.confirm({
            title: "Omitir bloques de código",
            message: "¿Omitir el código al leer en voz alta?",
            label: { confirm: "Sí", cancel: "No" },
          })
          if (value !== undefined) {
            await updateSettings((draft) => {
              draft.skipCode = value
            })
          }
          continue
        }

        if (choice === "paste") {
          await ui.dialog.alert({
            title: "Ver texto completo al dictar",
            message: [
              "La TUI compacta los pegados largos como «pegó N líneas».",
              "Para ver y corregir todo el texto, añade esto a tu cli.json:",
              "",
              '{ "prompt": { "paste": "full" } }',
              "",
              tr("Archivo: {path}", { path: cliPath }),
              "",
              "Si no existe, créalo con ese contenido. Se recarga en vivo.",
              "El plugin no modifica ese archivo.",
            ].join("\n"),
          })
          continue
        }

        if (choice === "status") {
          try {
            const status = (await rpc.whisperCppStatus({ model: settings.model })) as {
              installed: boolean
              model: string
              error: string
              ffmpeg: boolean
              ffmpegVersion: string
            }

            await ui.dialog.alert({
              title: "whisper.cpp",
              message: [
                tr("Motor/modelo: {state}", { state: status.installed ? tr("instalado") : tr("no instalado") }),
                tr("Modelo: {model}", { model: status.model }),
                tr("ffmpeg: {version}", { version: status.ffmpeg ? status.ffmpegVersion : tr("no instalado") }),
                tr("Error: {error}", { error: status.error || "—" }),
              ].join("\n"),
            })
          } catch (error) {
            toast(tr("No se pudo comprobar whisper.cpp: {error}", { error: tr(errorMessage(error)) }), "error")
          }
          continue
        }

        if (choice === "install") {
          const accepted = await ui.dialog.confirm({
            title: "whisper.cpp",
            message: tr("¿Descargar el modelo {model} y el motor?", { model: settings.model }),
            label: { confirm: "Descargar", cancel: "Cancelar" },
          })
          if (!accepted) continue

          toast("Descargando whisper.cpp…", "info")
          try {
            const result = (await rpc.whisperCppInstall({ model: settings.model })) as {
              ok: boolean
              model: string
              error: string
            }
            if (result.ok) {
              prepared = false
              toast(tr("whisper.cpp instalado: {model}", { model: result.model }), "success")
            } else {
              toast(tr("No se pudo instalar whisper.cpp: {error}", { error: result.error }), "error")
            }
          } catch (error) {
            toast(tr("No se pudo instalar whisper.cpp: {error}", { error: tr(errorMessage(error)) }), "error")
          }
          continue
        }

        if (choice === "ffmpeg") {
          const accepted = await ui.dialog.confirm({
            title: "ffmpeg",
            message: "ffmpeg es necesario para convertir el audio. ¿Instalarlo ahora?",
            label: { confirm: "Instalar", cancel: "Cancelar" },
          })
          if (!accepted) continue

          try {
            const result = (await rpc.whisperCppInstallFfmpeg({})) as {
              ok: boolean
              error: string
              command: string
            }
            if (result.ok) {
              toast("ffmpeg instalado.", "success")
            } else {
              const command = result.command ? ` ${result.command}` : ""
              toast(tr("No se pudo instalar ffmpeg: {error}.{command}", { error: result.error, command }), "error")
            }
          } catch (error) {
            toast(tr("No se pudo instalar ffmpeg: {error}", { error: tr(errorMessage(error)) }), "error")
          }
          continue
        }

        if (choice === "reset") {
          const accepted = await ui.dialog.confirm({
            title: "Restablecer ajustes",
            message: "¿Volver a los valores de opencode.jsonc?",
            label: { confirm: "Restablecer", cancel: "Cancelar" },
          })
          if (!accepted) continue

          await updateSettings((draft) => {
            Object.assign(draft, initial)
          })
          prepared = false
          toast("Ajustes restablecidos.", "success")
        }
      }
    }

    status = createStatusController(context, {
      dictate: () => dictate(),
      read: () => read(),
      pause: togglePause,
    })
    status.setLocale(settings.locale === "auto" ? baseLocale : settings.locale)
    void chooseVoiceForLanguage(voiceLocale()).catch(() => {})

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "voice-dictation.tui.dictate",
          title: tr("Dictar por voz"),
          description: isLinux
            ? tr("Graba con el micrófono y transcribe con whisper.cpp.")
            : tr("Abre el dictado de Windows (Win+H) en el prompt."),
          group: tr("Voz"),
          bind: "<leader>d",
          palette: true,
          slash: { name: "dictado", aliases: ["dictate"] },
          suggested: true,
          run: dictate,
        },
        {
          id: "voice-dictation.tui.dictate-direct",
          title: tr("Dictar por voz"),
          description: tr("Atajo directo para empezar o parar el dictado."),
          group: tr("Voz"),
          bind: "ctrl+space",
          run: dictate,
        },
        {
          id: "voice-dictation.tui.dictate-f8",
          title: tr("Dictar por voz"),
          description: tr("Atajo directo para empezar o parar el dictado."),
          group: tr("Voz"),
          bind: "f8",
          run: dictate,
        },
        {
          id: "voice-dictation.tui.read",
          title: tr("Leer última respuesta"),
          description: tr("Lee en voz alta la última respuesta con voces Edge."),
          group: tr("Voz"),
          bind: "<leader>v",
          palette: true,
          slash: { name: "leer", aliases: ["read"] },
          suggested: true,
          run: read,
        },
        {
          id: "voice-dictation.tui.pause",
          title: tr("Pausar o reanudar la lectura"),
          description: tr("Pausa o reanuda la lectura en voz alta."),
          group: tr("Voz"),
          bind: "<leader>p",
          palette: true,
          slash: { name: "pausar", aliases: ["pause", "pausa"] },
          suggested: false,
          run: togglePause,
        },
        {
          id: "voice-dictation.tui.settings",
          title: tr("Ajustes de dictado por voz"),
          description: tr("Modelo, idioma, inserción, voz y velocidad."),
          group: tr("Voz"),
          palette: true,
          slash: { name: "ajustes-voz", aliases: ["voice-settings"] },
          suggested: false,
          run: settingsMenu,
        },
      ],
      bindings: [
        "voice-dictation.tui.dictate",
        "voice-dictation.tui.dictate-direct",
        "voice-dictation.tui.dictate-f8",
        "voice-dictation.tui.read",
        "voice-dictation.tui.pause",
      ],
    }))

    return () => {
      stop()
      cancelRecording()
      status?.dispose()
    }
  },
})
