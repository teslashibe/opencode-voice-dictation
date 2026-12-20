const {
  SPEECH_LANGUAGES,
  NEMOTRON_LANGUAGES,
  UI_LOCALES,
  UI_LOCALE_LABELS,
  baseLanguage,
  languageLabel,
  uiLocale,
} = require("./languages")
const { onlyVoicesForLanguage, resolveVoiceLanguage, voicesForLanguage } = require("./voice-language")
const { errorMessage } = require("./errors")

const FALLBACK_LOCALES = [
  "es-ES",
  "es-MX",
  "es-AR",
  "es-CO",
  "pt-BR",
  "pt-PT",
  "en-US",
  "en-GB",
  "fr-FR",
  "de-DE",
  "it-IT",
]

function folderName(path) {
  return String(path || "")
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() || String(path || "")
}

function formatBytes(bytes) {
  if (!bytes) return "—"
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

function platformFromApp(value) {
  if (value === "windows") return "win32"
  if (value === "macos") return "macos"
  return "linux"
}

/**
 * Settings page backed by declarative `ui.*` nodes and host stores/services.
 */
function createSettings(deps) {
  const { ctx, ui, services, stores, t, changed, rpc, speaker, diagnose, sendWinH, appLocale, toast } = deps
  const { audio, sessions, processService } = services
  const { prefs, speech, recorder, tts, engine, whisper, whispercpp: whisperCppPrefs, nemotron } = stores

  const pythonEditor = ctx.CreateEditor(whisper.get().python || "")
  const globalTermsEditor = ctx.CreateEditor(prefs.get().terms || "")
  const projectTermsEditor = ctx.CreateEditor("")

  const state = {
    engineLanguages: SPEECH_LANGUAGES,
    locales: [],
    busy: false,
    whisperBusy: false,
    whisperCppBusy: false,
    whisperCppCheckBusy: false,
    whisperCppFfmpegBusy: false,
    nemotronBusy: false,
    nemotronCheckBusy: false,
    nemotronStatus: undefined,
    whisperCppProgress: undefined,
    nemotronProgress: undefined,
    ffmpeg: undefined,
    platform: platformFromApp(deps.appPlatform),
    whisperCppModels: [],
    nemotronModels: [],
    microphones: [],
    micLevel: 0,
    micTesting: false,
    projectChoice: "",
  }

  let micTestHandle
  let micTestTimer
  let micLevelConn
  let projectEditorKey
  let syncingProjectEditor = false
  let pageLoaded = false

  const touch = () => changed.Fire()

  const patchPrefs = (change) => {
    prefs.patch(change)
    touch()
  }
  const patchSpeech = (change) => {
    speech.patch(change)
    touch()
  }
  const patchEngine = (mode) => {
    engine.patch({ mode })
    touch()
    void loadSpeechLanguages(mode)
    if (mode === "whispercpp") void readWhisperCppStatus().catch(() => {})
    if (mode === "nemotron") void readNemotronStatus().catch(() => {})
  }
  const patchWhisper = (change) => {
    whisper.patch(change)
    touch()
  }
  const patchWhisperCpp = (change) => {
    whisperCppPrefs.patch(change)
    touch()
  }
  const patchNemotron = (change) => {
    nemotron.patch(change)
    touch()
    if (change.model !== undefined) void readNemotronStatus().catch(() => {})
  }

  const appLanguage = () => baseLanguage(appLocale())
  const voiceLanguage = () => resolveVoiceLanguage(tts.get().language, appLocale())
  const resolvedLanguageName = () => languageLabel(appLanguage()) || appLanguage()
  const automaticLabel = () =>
    resolvedLanguageName()
      ? t("common.automaticWith", { language: resolvedLanguageName() })
      : t("common.automatic")

  const platform = () => state.platform || platformFromApp(deps.appPlatform)

  const readWhisperCppStatus = async () => {
    const status = await rpc("whisperCppStatus", { model: whisperCppPrefs.get().model }, { timeout: 60 })
    state.ffmpeg = { available: !!status.ffmpeg, version: status.ffmpegVersion || "" }
    touch()
    return status
  }

  const readNemotronStatus = async () => {
    const status = await rpc("nemotronStatus", { model: nemotron.get().model }, { timeout: 120 })
    state.nemotronStatus = status
    touch()
    void readWhisperCppStatus().catch(() => {})
    return status
  }

  const readModelLists = async () => {
    await Promise.allSettled([
      rpc("whisperCppModels", {}).then((list) => {
        state.whisperCppModels = Array.isArray(list) ? list : []
        touch()
      }),
      rpc("nemotronModels", {}).then((list) => {
        state.nemotronModels = Array.isArray(list) ? list : []
        touch()
      }),
    ])
    touch()
  }

  const loadMicrophones = async () => {
    try {
      const devices = await audio.ListInputDevicesAsync()
      state.microphones = (devices || []).map((device, index) => ({
        id: device.id,
        label: device.name || `Micrófono ${index + 1}`,
      }))
    } catch {
      state.microphones = []
    }
    touch()
  }

  const stopMicTest = () => {
    if (micTestTimer) {
      try {
        task.cancel(micTestTimer)
      } catch {}
      micTestTimer = undefined
    }
    if (micLevelConn) {
      try {
        micLevelConn.Disconnect()
      } catch {}
      micLevelConn = undefined
    }
    if (micTestHandle) {
      try {
        micTestHandle.Cancel()
      } catch {}
      micTestHandle = undefined
    }
    state.micLevel = 0
    state.micTesting = false
    touch()
  }

  const testMicrophone = async () => {
    stopMicTest()
    state.micTesting = true
    state.micLevel = 0
    touch()

    try {
      const handle = await audio.StartCaptureAsync({
        deviceId: recorder.get().deviceId || undefined,
        sampleRate: 16000,
        channels: 1,
        format: "pcm16",
        maxSeconds: 10,
      })
      if (!handle) {
        state.micTesting = false
        touch()
        return
      }
      micTestHandle = handle
      micLevelConn = handle.Level.Connect((level) => {
        state.micLevel = Math.min(1, Math.max(0, Number(level) || 0))
        touch()
      })
      micTestTimer = task.delay(10, () => {
        stopMicTest()
        void loadMicrophones()
      })
    } catch {
      state.micTesting = false
      state.micLevel = 0
      touch()
    }
  }

  const loadSpeechLanguages = async (mode) => {
    if (mode === "system") {
      state.engineLanguages = state.locales.map((locale) => ({
        code: baseLanguage(locale),
        native: locale,
        english: locale,
      }))
      touch()
      return
    }

    try {
      const list = await rpc("speechLanguages", { engine: mode })
      state.engineLanguages = Array.isArray(list) && list.length > 0 ? list : SPEECH_LANGUAGES
    } catch {
      state.engineLanguages = mode === "nemotron" ? NEMOTRON_LANGUAGES : SPEECH_LANGUAGES
    }
    touch()
  }

  const loadLocales = () => {
    if (platform() !== "win32") return
    void diagnose()
      .then((result) => {
        if (result.locales.length > 0) {
          state.locales = result.locales
          touch()
          if (engine.get().mode === "system") void loadSpeechLanguages("system")
        }
      })
      .catch(() => {})
  }

  const showToast = (variant, title, description, persistent) => {
    toast.Show({
      variant,
      title,
      description,
      persistent: persistent || undefined,
    })
  }

  const deleteWhisperCppModel = async (model) => {
    try {
      const result = await rpc("whisperCppDelete", { model })
      if (!result.ok) throw new Error(result.error || "?")
      await readModelLists()
      await readWhisperCppStatus().catch(() => {})
      showToast("success", t("pill.title"), t("models.delete.ok", { model }))
    } catch (cause) {
      showToast("error", t("pill.title"), t("models.delete.error", { error: errorMessage(cause, "?") }))
    }
  }

  const deleteNemotronModel = async (model) => {
    try {
      const result = await rpc("nemotronDelete", { model })
      if (!result.ok) throw new Error(result.error || "?")
      await readModelLists()
      await readNemotronStatus().catch(() => {})
      showToast("success", t("pill.title"), t("models.delete.ok", { model }))
    } catch (cause) {
      showToast("error", t("pill.title"), t("models.delete.error", { error: errorMessage(cause, "?") }))
    }
  }

  const updateProgress = (field, value) => {
    state[field] = value
    touch()
  }

  const installWhisperCpp = async () => {
    state.whisperCppBusy = true
    touch()
    let polling = true
    const readProgress = async () => {
      try {
        updateProgress("whisperCppProgress", await rpc("whisperCppInstallProgress", {}))
      } catch {}
    }
    void readProgress()
    const poll = (async () => {
      while (polling) {
        await task.wait(0.5)
        if (!polling) break
        await readProgress()
      }
    })()

    try {
      const result = await rpc("whisperCppInstall", { model: whisperCppPrefs.get().model }, { timeout: 300 })
      if (result.ok) {
        showToast("success", t("pill.title"), t("whispercpp.install.ok", { model: result.model }))
        await readWhisperCppStatus().catch(() => {})
        await readModelLists()
      } else {
        showToast(
          "error",
          t("pill.title"),
          t("whispercpp.install.error", { error: result.error || "?" }),
          true,
        )
      }
    } catch (cause) {
      showToast(
        "error",
        t("pill.title"),
        t("whispercpp.install.error", { error: errorMessage(cause, "?") }),
        true,
      )
    } finally {
      polling = false
      void poll
      state.whisperCppBusy = false
      state.whisperCppProgress = undefined
      touch()
    }
  }

  const cancelWhisperCppDownload = () => {
    void rpc("whisperCppCancelInstall", {}).catch(() => {})
  }

  const checkWhisperCpp = async () => {
    state.whisperCppCheckBusy = true
    touch()
    try {
      const status = await readWhisperCppStatus()
      if (status.error) {
        showToast("error", t("pill.title"), t("whispercpp.test.error", { error: status.error }), true)
      } else if (!status.installed) {
        showToast("default", t("pill.title"), t("whispercpp.test.missing"))
      } else if (!status.ffmpeg) {
        showToast("error", t("pill.title"), t("whispercpp.ffmpeg.missing"), true)
      } else {
        showToast("success", t("pill.title"), t("whispercpp.test.ready", { model: status.model }))
      }
    } catch (cause) {
      showToast("error", t("pill.title"), t("whispercpp.test.error", { error: errorMessage(cause, "?") }), true)
    } finally {
      state.whisperCppCheckBusy = false
      touch()
    }
  }

  const installFfmpeg = async () => {
    state.whisperCppFfmpegBusy = true
    touch()
    try {
      const result = await rpc("whisperCppInstallFfmpeg", {}, { timeout: 300 })
      if (result.ok) {
        showToast("success", t("pill.title"), t("whispercpp.ffmpeg.install.ok"))
        await readWhisperCppStatus().catch(() => {})
      } else {
        const manual = result.command
          ? ` ${t("whispercpp.ffmpeg.install.manual", { command: result.command })}`
          : ""
        showToast(
          "error",
          t("pill.title"),
          t("whispercpp.ffmpeg.install.error", { error: result.error || "?" }) + manual,
          true,
        )
      }
    } catch (cause) {
      showToast(
        "error",
        t("pill.title"),
        t("whispercpp.ffmpeg.install.error", { error: errorMessage(cause, "?") }),
        true,
      )
    } finally {
      state.whisperCppFfmpegBusy = false
      touch()
    }
  }

  const installNemotron = async () => {
    state.nemotronBusy = true
    touch()
    let polling = true
    const readProgress = async () => {
      try {
        updateProgress("nemotronProgress", await rpc("nemotronInstallProgress", {}))
      } catch {}
    }
    void readProgress()
    const poll = (async () => {
      while (polling) {
        await task.wait(0.5)
        if (!polling) break
        await readProgress()
      }
    })()

    try {
      const result = await rpc("nemotronInstall", { model: nemotron.get().model }, { timeout: 300 })
      if (result.ok) {
        showToast("success", t("pill.title"), t("nemotron.install.ok", { model: result.model }))
        await readNemotronStatus().catch(() => {})
        await readModelLists()
      } else {
        showToast(
          "error",
          t("pill.title"),
          t("nemotron.install.error", { error: result.error || "?" }),
          true,
        )
      }
    } catch (cause) {
      showToast(
        "error",
        t("pill.title"),
        t("nemotron.install.error", { error: errorMessage(cause, "?") }),
        true,
      )
    } finally {
      polling = false
      void poll
      state.nemotronBusy = false
      state.nemotronProgress = undefined
      touch()
    }
  }

  const cancelNemotronDownload = () => {
    void rpc("nemotronCancelInstall", {}).catch(() => {})
  }

  const checkNemotron = async () => {
    state.nemotronCheckBusy = true
    touch()
    try {
      const status = await readNemotronStatus()
      if (!status.installed) {
        showToast("error", t("pill.title"), t("nemotron.test.missing"))
      } else if (!status.runtime) {
        showToast(
          "error",
          t("pill.title"),
          t("nemotron.test.error", { error: status.error || "transcribe.cpp unavailable" }),
          true,
        )
      } else {
        showToast(
          "success",
          t("pill.title"),
          t("nemotron.test.ready", { model: status.model, backend: status.backend || "auto" }),
        )
      }
    } catch (cause) {
      showToast(
        "error",
        t("pill.title"),
        t("nemotron.test.error", { error: errorMessage(cause, "?") }),
        true,
      )
    } finally {
      state.nemotronCheckBusy = false
      touch()
    }
  }

  const testWhisper = async () => {
    state.whisperBusy = true
    touch()
    try {
      const status = await rpc(
        "whisperStatus",
        {
          python: whisper.get().python,
          model: whisper.get().model,
        },
        { timeout: 300 },
      )
      if (status.ready) {
        showToast(
          "success",
          t("pill.title"),
          t("whisper.test.ready", { model: status.model, device: status.device }),
        )
      } else {
        showToast("error", t("pill.title"), t("whisper.test.error", { error: status.error || "?" }))
      }
    } catch (cause) {
      showToast(
        "error",
        t("pill.title"),
        t("whisper.test.error", { error: errorMessage(cause, "?") }),
      )
    } finally {
      state.whisperBusy = false
      touch()
    }
  }

  const testWinH = async () => {
    try {
      await sendWinH()
      showToast("default", t("settings.winh"), t("settings.winh.sent"))
    } catch (cause) {
      showToast(
        "error",
        t("pill.title"),
        cause instanceof Error && cause.message ? cause.message : t("error.winh"),
      )
    }
  }

  const preview = async () => {
    try {
      await speaker.preview()
    } catch (cause) {
      showToast(
        "error",
        t("read.title"),
        cause instanceof Error && cause.message ? cause.message : t("read.error"),
      )
    }
  }

  const test = async () => {
    state.busy = true
    touch()
    try {
      const result = await diagnose()
      if (result.locales.length === 0) {
        showToast(
          "error",
          t("error.title"),
          t("settings.test.failed", { reason: t("common.reason.no-recognizers") }),
          true,
        )
        return
      }
      if (!result.microphone) {
        showToast(
          "error",
          t("error.title"),
          t("settings.test.failed", { reason: t("common.reason.no-microphone") }),
          true,
        )
        return
      }
      if (result.locales.length > 0 && state.locales.length === 0) state.locales = result.locales
      showToast(
        "success",
        t("error.title"),
        t("settings.test.success", {
          locale: result.selected || result.locales[0] || prefs.get().locale,
        }),
      )
    } catch (cause) {
      showToast(
        "error",
        t("error.title"),
        cause instanceof Error ? cause.message : String(cause),
      )
    } finally {
      state.busy = false
      touch()
    }
  }

  const setUiLocale = (value) => {
    patchPrefs({ uiLocale: value })
    void rpc("setUiLocale", { locale: value }).catch(() => {
      showToast("error", t("pill.title"), t("settings.uiLocale.error"))
    })
  }

  const setReadingLanguage = (value) => {
    tts.patch({ language: value })
    touch()
    const language = resolveVoiceLanguage(value, appLocale())
    void speaker.applyVoiceLanguage(language).then(() => {
      if (tts.get().engine !== "edge") return
      const matching = onlyVoicesForLanguage(speaker.voices(), language)
      if (matching.length === 0) {
        showToast(
          "default",
          t("speech.language"),
          t("speech.language.missing", { language: languageLabel(language) }),
        )
        return
      }
      const current = tts.get().voice
      if (matching.some((voice) => voice.id === current)) return
      const picked = matching[0] && matching[0].id
      if (!picked) return
      tts.patch({ voice: picked })
      speaker.setConfig({ voice: picked })
      touch()
    })
  }

  const patchTts = (value) => {
    tts.patch({ engine: value })
    touch()
    speaker.setConfig({ engine: value })
    void speaker
      .refreshVoices()
      .then(() => speaker.applyVoiceLanguage(voiceLanguage()))
      .then(() => touch())
  }

  const selectVoice = (value) => {
    if (tts.get().engine === "edge") {
      tts.patch({ voice: value })
      speaker.setConfig({ voice: value })
      touch()
      return
    }
    patchSpeech({ voiceURI: value })
  }

  const projectOptions = () => {
    const entries = new Map()
    const current = sessions.Routed()
    if (current && current.directory) {
      entries.set(current.directory, folderName(current.directory))
    }
    for (const session of sessions.List({}) || []) {
      const directory = session && session.directory
      if (directory && !entries.has(directory)) entries.set(directory, folderName(directory))
    }
    return [...entries.entries()].map(([value, label]) => ({ value, label }))
  }

  const termsProject = () => {
    const options = projectOptions()
    const chosen = state.projectChoice
    if (chosen && options.some((option) => option.value === chosen)) return chosen
    return options[0] ? options[0].value : ""
  }

  const syncProjectEditor = (key) => {
    if (projectEditorKey === key) return
    projectEditorKey = key
    const value = key ? (prefs.get().projectTerms || {})[key] || "" : ""
    syncingProjectEditor = true
    try {
      projectTermsEditor.SetText(value)
    } catch {}
    syncingProjectEditor = false
  }

  const patchProjectTerms = (value) => {
    const key = termsProject()
    if (!key) return
    patchPrefs({ projectTerms: { ...(prefs.get().projectTerms || {}), [key]: value } })
  }

  pythonEditor.Changed.Connect((text) => {
    if (text !== whisper.get().python) patchWhisper({ python: text })
  })

  globalTermsEditor.Changed.Connect((text) => {
    if (text !== (prefs.get().terms || "")) patchPrefs({ terms: text })
  })

  projectTermsEditor.Changed.Connect((text) => {
    if (syncingProjectEditor) return
    const key = termsProject()
    if (!key) return
    const current = (prefs.get().projectTerms || {})[key] || ""
    if (text === current) return
    patchProjectTerms(text)
  })

  const initialize = () => {
    speaker.setConfig({ engine: tts.get().engine, voice: tts.get().voice })

    void rpc("uiSettings", {})
      .then((value) => {
        const shared = uiLocale(value && value.locale)
        if (shared !== prefs.get().uiLocale) patchPrefs({ uiLocale: shared })
      })
      .catch(() => {})

    void rpc("capabilities", {})
      .then((caps) => {
        state.platform = caps.platform
        if (!caps.engines.includes(engine.get().mode) && caps.engines.length > 0) {
          patchEngine(caps.engines[0] || "windows")
        }
        touch()
      })
      .catch(() => {})

    void speaker
      .refreshVoices()
      .then(() => speaker.applyVoiceLanguage(voiceLanguage()))
      .then(() => touch())
      .catch(() => {})
  }

  /** Loads the data the settings page shows the first time it renders. */
  const ensureLoaded = () => {
    if (pageLoaded) return
    pageLoaded = true
    if (platform() === "win32") loadLocales()
    if (platform() === "linux" || engine.get().mode === "whispercpp") {
      void readWhisperCppStatus().catch(() => {})
    }
    if (engine.get().mode === "nemotron") void readNemotronStatus().catch(() => {})
    void loadSpeechLanguages(engine.get().mode)
    void readModelLists()
    void loadMicrophones()
  }

  const engineOptions = () => {
    if (platform() === "macos") return [{ value: "nemotron", label: t("engine.nemotron") }]
    if (platform() === "linux") {
      return [
        { value: "whispercpp", label: t("engine.whispercpp") },
        { value: "nemotron", label: t("engine.nemotron") },
      ]
    }
    return [
      { value: "windows", label: t("engine.windows") },
      { value: "system", label: t("engine.system") },
      { value: "whisper", label: t("engine.whisper") },
      { value: "whispercpp", label: t("engine.whispercpp") },
      { value: "nemotron", label: t("engine.nemotron") },
    ]
  }

  const languageOptions = () => [
    { value: "auto", label: automaticLabel() },
    ...state.engineLanguages.map((language) => ({ value: language.code, label: language.native })),
  ]

  const dictationLanguageOptions = (autoValue) => [
    { value: autoValue, label: automaticLabel() },
    ...state.engineLanguages.map((language) => ({ value: language.code, label: language.native })),
  ]

  const uiLocaleOptions = () => [
    { value: "auto", label: t("settings.uiLocale.auto") },
    ...UI_LOCALES.filter((value) => value !== "auto").map((value) => ({
      value,
      label: UI_LOCALE_LABELS[value] || value,
    })),
  ]

  const systemLocaleOptions = () => {
    const list = state.locales
    const current = prefs.get().locale
    const merged = list.includes(current) || current === "auto" ? list : [current, ...list]
    return [
      { value: "auto", label: automaticLabel() },
      ...merged.map((value) => ({ value, label: value })),
    ]
  }

  const readingLanguageOptions = () => {
    const bases = new Map()
    for (const voice of speaker.voices()) {
      const base = baseLanguage(voice.locale)
      if (base && !bases.has(base)) bases.set(base, languageLabel(base) || base)
    }
    const languages = [...bases.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
    return [
      { value: "auto", label: automaticLabel() },
      ...(languages.length > 0
        ? languages
        : SPEECH_LANGUAGES.map((language) => ({ value: language.code, label: language.native }))),
    ]
  }

  const voiceOptions = () => {
    const list = speaker.voices()
    if (tts.get().engine === "edge") {
      return voicesForLanguage(list, voiceLanguage()).map((voice) => ({
        value: voice.id,
        label: voice.label,
      }))
    }
    return [
      { value: "", label: t("speech.voice.auto") },
      ...list.map((voice) => ({ value: voice.id, label: voice.label })),
    ]
  }

  const voiceValue = () => {
    if (tts.get().engine !== "edge") return speech.get().voiceURI
    const current = tts.get().voice
    if (!current) return ""
    const matching = onlyVoicesForLanguage(speaker.voices(), voiceLanguage())
    if (matching.length === 0) return current
    return matching.some((voice) => voice.id === current) ? current : matching[0].id || current
  }

  const ffmpegDescription = () => {
    const status = state.ffmpeg
    if (!status) return t("whispercpp.ffmpeg.description")
    return status.available
      ? t("whispercpp.ffmpeg.ready", { version: status.version })
      : t("whispercpp.ffmpeg.missing")
  }

  const nemotronDescription = () => {
    const status = state.nemotronStatus
    if (!status) return t("nemotron.runtime.description")
    if (!status.installed) return t("nemotron.test.missing")
    if (!status.runtime) {
      return t("nemotron.test.error", { error: status.error || "transcribe.cpp unavailable" })
    }
    return t("nemotron.test.ready", { model: status.model, backend: status.backend || "auto" })
  }

  const progressText = (progress, fallback) => {
    if (!progress || !progress.active) return fallback
    const percent = progress.total > 0 ? Math.round((progress.received / progress.total) * 100) : 0
    const filled = Math.round(percent / 10)
    const bar = `${"█".repeat(filled)}${"░".repeat(10 - filled)}`
    return `${bar} ${t("models.downloading", {
      percent,
      received: formatBytes(progress.received),
      total: formatBytes(progress.total),
    })}`
  }

  const row = (id, title, description, control) => {
    const props = { id, title }
    if (description !== undefined) props.description = description
    if (control) return ui.settingsRow(props, control)
    return ui.settingsRow(props)
  }

  const selectControl = (label, value, options, onChange) =>
    ui.select({
      label,
      value,
      options,
      onChange: (event) => onChange(event && event.value !== undefined ? event.value : ""),
    })

  const switchControl = (label, checked, onChange) =>
    ui.switch({
      label,
      checked,
      onChange: (event) => onChange(!!(event && event.checked)),
    })

  const fieldControl = (label, editor, placeholder) =>
    ui.field({
      editor,
      label,
      placeholder: placeholder || undefined,
      w: 360,
    })

  const buttonControl = (text, onPress, options) => {
    const opts = options || {}
    return ui.button({
      text,
      variant: opts.variant,
      loading: opts.busy || undefined,
      disabled: opts.busy || undefined,
      onPress: () => {
        void onPress()
      },
    })
  }

  const ffmpegControl = () => {
    const available = state.ffmpeg ? state.ffmpeg.available : undefined
    if (available === false) {
      return buttonControl(t("whispercpp.ffmpeg.install"), installFfmpeg, {
        busy: state.whisperCppFfmpegBusy,
      })
    }
    return buttonControl(t("whispercpp.test.run"), () => readWhisperCppStatus().catch(() => {}))
  }

  const build = () => {
    const p = prefs.get()
    const sp = speech.get()
    const ttsValue = tts.get()
    const mode = engine.get().mode
    const w = whisper.get()
    const wc = whisperCppPrefs.get()
    const nem = nemotron.get()
    const rec = recorder.get()

    const sections = []
    const dictationRows = []

    dictationRows.push(
      row(
        "ui-locale",
        t("settings.uiLocale"),
        t("settings.uiLocale.description"),
        selectControl(t("settings.uiLocale"), p.uiLocale, uiLocaleOptions(), setUiLocale),
      ),
    )

    dictationRows.push(
      row(
        "microphone",
        t("settings.microphone"),
        t("settings.microphone.description"),
        ui.row({ gap: 8, align: "center" }, [
          selectControl(t("settings.microphone"), rec.deviceId, [
            { value: "", label: t("settings.microphone.auto") },
            ...state.microphones.map((device) => ({ value: device.id, label: device.label })),
          ], (value) => {
            recorder.patch({ deviceId: value })
            touch()
          }),
          buttonControl(t("settings.microphone.refresh"), loadMicrophones),
        ]),
      ),
    )

    dictationRows.push(
      row(
        "microphone-level",
        t("settings.microphone.test"),
        t("settings.microphone.level", { level: Math.round(state.micLevel * 100) }),
        buttonControl(t("settings.microphone.test.run"), testMicrophone, { busy: state.micTesting }),
      ),
    )

    dictationRows.push(
      row(
        "engine",
        t("settings.engine"),
        t("settings.engine.description"),
        selectControl(t("settings.engine"), mode, engineOptions(), patchEngine),
      ),
    )

    if (mode === "windows") {
      dictationRows.push(
        row(
          "winh",
          t("settings.winh"),
          t("settings.winh.description"),
          buttonControl(t("settings.winh.run"), testWinH),
        ),
      )
    }

    if (mode === "whisper") {
      dictationRows.push(
        row(
          "whisper-python",
          t("whisper.python"),
          t("whisper.python.description"),
          fieldControl(t("whisper.python"), pythonEditor),
        ),
        row(
          "whisper-model",
          t("whisper.model"),
          t("whisper.model.description"),
          selectControl(t("whisper.model"), w.model, [
            { value: "large-v3-turbo", label: "large-v3-turbo" },
            { value: "large-v3", label: "large-v3" },
            { value: "medium", label: "medium" },
          ], (value) => patchWhisper({ model: value })),
        ),
        row(
          "whisper-language",
          t("whisper.language"),
          t("whisper.language.description"),
          selectControl(t("whisper.language"), w.language, dictationLanguageOptions(""), (value) =>
            patchWhisper({ language: value }),
          ),
        ),
        row(
          "whisper-test",
          t("whisper.test"),
          t("whisper.test.description"),
          buttonControl(t("whisper.test.run"), testWhisper, { busy: state.whisperBusy }),
        ),
      )
    }

    if (mode === "whispercpp") {
      dictationRows.push(
        row(
          "whispercpp-model",
          t("whispercpp.model"),
          t("whispercpp.model.description"),
          selectControl(t("whispercpp.model"), wc.model, [
            { value: "base-q5_1", label: "base-q5_1 · 57 MB" },
            { value: "small-q5_1", label: `small-q5_1 · 180 MB · ${t("models.recommended")}` },
            { value: "medium-q5_0", label: "medium-q5_0 · 514 MB" },
            { value: "large-v3-turbo-q5_0", label: "large-v3-turbo-q5_0 · 547 MB" },
          ], (value) => patchWhisperCpp({ model: value })),
        ),
      )

      if (wc.model === "base-q5_1") {
        dictationRows.push(
          row(
            "whispercpp-mixed",
            t("whispercpp.mixed.title"),
            t("whispercpp.mixed.description"),
          ),
        )
      }

      for (const model of state.whisperCppModels.filter((entry) => entry.installed)) {
        dictationRows.push(
          row(
            `whispercpp-model-${model.model}`,
            model.model,
            `${model.file} · ${formatBytes(model.size)}`,
            buttonControl(t("models.delete"), () => deleteWhisperCppModel(model.model), {
              variant: "danger",
            }),
          ),
        )
      }

      dictationRows.push(
        row(
          "whispercpp-language",
          t("whispercpp.language"),
          t("whispercpp.language.description"),
          selectControl(t("whispercpp.language"), wc.language, dictationLanguageOptions("auto"), (value) =>
            patchWhisperCpp({ language: value }),
          ),
        ),
        row(
          "whispercpp-threads",
          t("whispercpp.threads"),
          t("whispercpp.threads.description"),
          selectControl(t("whispercpp.threads"), String(wc.threads), [
            { value: "0", label: t("whispercpp.threads.auto") },
            { value: "2", label: "2" },
            { value: "4", label: "4" },
            { value: "6", label: "6" },
            { value: "8", label: "8" },
            { value: "10", label: "10" },
            { value: "12", label: "12" },
            { value: "16", label: "16" },
          ], (value) => patchWhisperCpp({ threads: Number(value) || 0 })),
        ),
        row("whispercpp-ffmpeg", t("whispercpp.ffmpeg"), ffmpegDescription(), ffmpegControl()),
        row(
          "whispercpp-install",
          t("whispercpp.install"),
          progressText(state.whisperCppProgress, t("whispercpp.install.description")),
          ui.row({ gap: 8, align: "center" }, [
            buttonControl(t("whispercpp.install.run"), installWhisperCpp, {
              busy: state.whisperCppBusy,
            }),
            ...(state.whisperCppProgress && state.whisperCppProgress.active
              ? [
                  buttonControl(t("models.cancel"), cancelWhisperCppDownload, {
                    variant: "danger",
                  }),
                ]
              : []),
          ]),
        ),
        row(
          "whispercpp-test",
          t("whispercpp.test"),
          t("whispercpp.test.description"),
          buttonControl(t("whispercpp.test.run"), checkWhisperCpp, {
            busy: state.whisperCppCheckBusy,
          }),
        ),
      )
    }

    if (mode === "nemotron") {
      if (platform() !== "win32") {
        dictationRows.push(
          row(
            "nemotron-streaming",
            t("nemotron.streaming"),
            t("nemotron.streaming.description"),
            switchControl(t("nemotron.streaming"), nem.streaming !== false, (checked) =>
              patchNemotron({ streaming: checked }),
            ),
          ),
        )
      }
      dictationRows.push(
        row(
          "nemotron-model",
          t("nemotron.model"),
          t("nemotron.model.description"),
          selectControl(t("nemotron.model"), nem.model, [
            { value: "q8_0", label: "Q8_0 · 751 MB" },
            { value: "q5_k_m", label: `Q5_K_M · 560 MB · ${t("models.recommended")}` },
            { value: "q4_k_m", label: "Q4_K_M · 496 MB" },
          ], (value) => patchNemotron({ model: value })),
        ),
      )

      for (const model of state.nemotronModels.filter((entry) => entry.installed)) {
        dictationRows.push(
          row(
            `nemotron-model-${model.model}`,
            model.model,
            `${model.file} · ${formatBytes(model.size)}`,
            buttonControl(t("models.delete"), () => deleteNemotronModel(model.model), {
              variant: "danger",
            }),
          ),
        )
      }

      dictationRows.push(
        row(
          "nemotron-language",
          t("nemotron.language"),
          t("nemotron.language.description"),
          selectControl(t("nemotron.language"), nem.language, languageOptions(), (value) =>
            patchNemotron({ language: value }),
          ),
        ),
        row(
          "nemotron-languages-hint",
          t("nemotron.language"),
          t("nemotron.languages.hint"),
        ),
        row(
          "nemotron-chunk",
          t("nemotron.chunk"),
          t("nemotron.chunk.description"),
          selectControl(t("nemotron.chunk"), String(nem.chunkMs), [
            { value: "240", label: "240 ms" },
            { value: "480", label: "480 ms" },
            { value: "1120", label: "1120 ms" },
          ], (value) => patchNemotron({ chunkMs: Number(value) || 240 })),
        ),
        row("nemotron-ffmpeg", t("whispercpp.ffmpeg"), ffmpegDescription(), ffmpegControl()),
        row("nemotron-runtime", t("nemotron.runtime"), nemotronDescription()),
        row(
          "nemotron-install",
          t("nemotron.install"),
          progressText(state.nemotronProgress, t("nemotron.install.description")),
          ui.row({ gap: 8, align: "center" }, [
            buttonControl(t("nemotron.install.run"), installNemotron, { busy: state.nemotronBusy }),
            ...(state.nemotronProgress && state.nemotronProgress.active
              ? [
                  buttonControl(t("models.cancel"), cancelNemotronDownload, {
                    variant: "danger",
                  }),
                ]
              : []),
          ]),
        ),
        row(
          "nemotron-test",
          t("nemotron.test"),
          t("nemotron.test.description"),
          buttonControl(t("nemotron.test.run"), checkNemotron, {
            busy: state.nemotronCheckBusy,
          }),
        ),
      )
    }

    if (mode === "system") {
      const systemOptions = systemLocaleOptions()
      const localeOptions =
        state.locales.length > 0
          ? systemOptions
          : [
              { value: "auto", label: automaticLabel() },
              ...FALLBACK_LOCALES.map((value) => ({ value, label: value })),
            ]

      dictationRows.push(
        row(
          "language",
          t("settings.language"),
          t("settings.language.description"),
          selectControl(t("settings.language"), p.locale, localeOptions, (value) =>
            patchPrefs({ locale: value }),
          ),
        ),
        row(
          "confidence",
          t("settings.confidence"),
          t("settings.confidence.description"),
          selectControl(t("settings.confidence"), String(p.minConfidence), [
            { value: "0.2", label: t("confidence.low") },
            { value: "0.4", label: t("confidence.normal") },
            { value: "0.6", label: t("confidence.high") },
          ], (value) => patchPrefs({ minConfidence: Number(value) || 0.4 })),
        ),
        row(
          "space",
          t("settings.space"),
          t("settings.space.description"),
          switchControl(t("settings.space"), !!p.trailingSpace, (checked) =>
            patchPrefs({ trailingSpace: checked }),
          ),
        ),
        row(
          "focus",
          t("settings.focus"),
          t("settings.focus.description"),
          switchControl(t("settings.focus"), !!p.autoFocus, (checked) =>
            patchPrefs({ autoFocus: checked }),
          ),
        ),
        row(
          "terms-global",
          t("terms.settings.global"),
          t("terms.settings.description"),
          fieldControl(t("terms.settings.global"), globalTermsEditor, t("terms.placeholder")),
        ),
      )

      const projects = projectOptions()
      if (projects.length === 0) {
        syncProjectEditor("")
        dictationRows.push(
          row("terms-project", t("terms.settings.project"), t("terms.noProject")),
        )
      } else {
        const projectKey = termsProject()
        syncProjectEditor(projectKey)
        dictationRows.push(
          row(
            "terms-project",
            t("terms.project.select"),
            t("terms.settings.project"),
            selectControl(t("terms.project.select"), projectKey, projects, (value) => {
              state.projectChoice = value
              touch()
              syncProjectEditor(value)
            }),
          ),
          row(
            "terms-project-value",
            t("terms.settings.project"),
            t("terms.settings.description"),
            fieldControl(t("terms.settings.project"), projectTermsEditor, t("terms.placeholder")),
          ),
        )
      }
    }

    sections.push(ui.settingsList({ title: t("settings.section") }, dictationRows))

    const speechRows = [
      row(
        "tts-engine",
        t("speech.engine"),
        t("speech.engine.description"),
        selectControl(t("speech.engine"), ttsValue.engine, [
          { value: "edge", label: t("speech.engine.edge") },
          { value: "system", label: t("speech.engine.system") },
        ], patchTts),
      ),
      row(
        "tts-language",
        t("speech.language"),
        t("speech.language.description"),
        selectControl(t("speech.language"), ttsValue.language, readingLanguageOptions(), setReadingLanguage),
      ),
      row(
        "voice",
        t("speech.voice"),
        t("speech.voice.description"),
        selectControl(t("speech.voice"), voiceValue(), voiceOptions(), selectVoice),
      ),
    ]

    if (speaker.error()) {
      speechRows.push(row("tts-error", t("speech.edge.error"), speaker.error()))
    }

    speechRows.push(
      row(
        "rate",
        t("speech.rate"),
        t("speech.rate.description"),
        selectControl(t("speech.rate"), String(sp.rate), [
          { value: "0.8", label: t("speech.rate.slow") },
          { value: "1", label: t("speech.rate.normal") },
          { value: "1.2", label: t("speech.rate.fast") },
          { value: "1.5", label: t("speech.rate.faster") },
        ], (value) => patchSpeech({ rate: Number(value) || 1 })),
      ),
      row(
        "skip-code",
        t("speech.skipCode"),
        t("speech.skipCode.description"),
        switchControl(t("speech.skipCode"), !!sp.skipCode, (checked) =>
          patchSpeech({ skipCode: checked }),
        ),
      ),
      row(
        "preview",
        t("speech.preview"),
        t("speech.preview.description"),
        buttonControl(t("read.idle"), preview),
      ),
    )

    sections.push(ui.settingsList({ title: t("speech.section") }, speechRows))

    if (platform() === "win32") {
      sections.push(
        ui.settingsList({ title: t("settings.test.section") }, [
          row(
            "test",
            t("settings.test"),
            t("settings.test.description"),
            buttonControl(t("settings.test.run"), test, { busy: state.busy }),
          ),
        ]),
      )
    }

    return ui.col({ gap: 16, w: "full" }, sections)
  }

  const version = () =>
    [
      changed.Version(),
      appLocale(),
      prefs.version(),
      speech.version(),
      recorder.version(),
      engine.version(),
      tts.version(),
      whisper.version(),
      whisperCppPrefs.version(),
      nemotron.version(),
      pythonEditor.Version(),
      globalTermsEditor.Version(),
      projectTermsEditor.Version(),
    ].join("|")

  const renderSettings = (view) => {
    ensureLoaded()
    return view.Memo("voice-settings", version(), build)
  }

  const entries = () => [
    { id: "ui-locale", title: t("settings.uiLocale"), keywords: "language idioma interface interfaz português english" },
    { id: "microphone", title: t("settings.microphone"), keywords: "microphone micrófono input entrada audio" },
    { id: "microphone-level", title: t("settings.microphone.test"), keywords: "microphone level nivel test" },
    { id: "engine", title: t("settings.engine"), keywords: "engine motor dictation dictado winh voz" },
    { id: "winh", title: t("settings.winh"), keywords: "winh windows voice typing dictado" },
    { id: "language", title: t("settings.language"), keywords: "voice language idioma voz" },
    { id: "confidence", title: t("settings.confidence"), keywords: "voice confidence confianza" },
    { id: "terms-global", title: t("terms.settings.global"), keywords: "terms vocabulary glossary vocabulario glosario" },
    { id: "terms-project-value", title: t("terms.settings.project"), keywords: "terms project glossary vocabulario proyecto" },
    { id: "test", title: t("settings.test"), keywords: "voice microphone microphone test microfono" },
    { id: "voice", title: t("speech.voice"), keywords: "read aloud voice voz lectura altavoz" },
    { id: "tts-engine", title: t("speech.engine"), keywords: "voice engine motor edge neural sistema" },
    { id: "tts-language", title: t("speech.language"), keywords: "read aloud language idioma lectura" },
    { id: "whisper-python", title: t("whisper.python"), keywords: "whisper python venv entorno" },
    { id: "whisper-model", title: t("whisper.model"), keywords: "whisper model modelo" },
    { id: "whisper-language", title: t("whisper.language"), keywords: "whisper language idioma" },
    { id: "whisper-test", title: t("whisper.test"), keywords: "whisper check comprobar" },
    { id: "whispercpp-model", title: t("whispercpp.model"), keywords: "whisper.cpp model modelo" },
    { id: "whispercpp-language", title: t("whispercpp.language"), keywords: "whisper.cpp language idioma" },
    { id: "whispercpp-threads", title: t("whispercpp.threads"), keywords: "whisper.cpp threads hilos cpu" },
    { id: "whispercpp-ffmpeg", title: t("whispercpp.ffmpeg"), keywords: "whisper.cpp ffmpeg audio convertir" },
    { id: "whispercpp-install", title: t("whispercpp.install"), keywords: "whisper.cpp download descargar instalar" },
    { id: "whispercpp-test", title: t("whispercpp.test"), keywords: "whisper.cpp check comprobar" },
    { id: "nemotron-model", title: t("nemotron.model"), keywords: "nemotron model modelo" },
    { id: "nemotron-language", title: t("nemotron.language"), keywords: "nemotron language idioma" },
    { id: "nemotron-chunk", title: t("nemotron.chunk"), keywords: "nemotron stream chunk latency" },
    { id: "nemotron-ffmpeg", title: t("whispercpp.ffmpeg"), keywords: "nemotron ffmpeg audio" },
    { id: "nemotron-install", title: t("nemotron.install"), keywords: "nemotron download descargar instalar" },
    { id: "nemotron-test", title: t("nemotron.test"), keywords: "nemotron check comprobar" },
    { id: "rate", title: t("speech.rate"), keywords: "read aloud speed velocidad lectura" },
    { id: "skip-code", title: t("speech.skipCode"), keywords: "read aloud code codigo lectura" },
    { id: "preview", title: t("speech.preview"), keywords: "read aloud test voice probar voz" },
  ]

  const dispose = () => {
    stopMicTest()
  }

  return {
    state,
    initialize,
    renderSettings,
    entries,
    dispose,
    stopMicTest,
    patchEngine,
    loadSpeechLanguages,
  }
}

module.exports = { createSettings }
