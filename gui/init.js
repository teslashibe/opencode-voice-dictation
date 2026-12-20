const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const { encode } = require("./base64")
const { createTranslator } = require("./i18n")
const { createSpeaker } = require("./speaker")
const { createStream } = require("./stream")
const { createSettings } = require("./settings")
const { sendVoiceTypingShortcut, startSystemSpeech, diagnoseSystemSpeech } = require("./dictation")
const { errorMessage } = require("./errors")
const { buildHotwords, buildWhisperPrompt, mergeTerms, termCount } = require("./terms")
const { baseLanguage } = require("./languages")

function makeStore(raw, defaults) {
  const store = {
    raw,
    get() {
      const saved = raw.Get()
      return saved && typeof saved === "object" ? { ...defaults, ...saved } : { ...defaults }
    },
    set(value) {
      raw.Set(value)
    },
    patch(change) {
      raw.Set({ ...store.get(), ...change })
    },
    version() {
      return raw.Version()
    },
    changed: raw.Changed,
  }
  return store
}

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const StoreService = ctx.GetService("Store")
  const Toast = ctx.GetService("Toast")
  const Dialog = ctx.GetService("Dialog")
  const Composer = ctx.GetService("Composer")
  const Sessions = ctx.GetService("Sessions")
  const Layout = ctx.GetService("Layout")
  const App = ctx.GetService("App")
  const Audio = ctx.GetService("Audio")
  const Process = ctx.GetService("Process")
  const Timeline = ctx.GetService("Timeline")

  const changed = ctx.CreateSignal()
  const touch = () => changed.Fire()

  const prefs = makeStore(StoreService.Value("prefs", {}), {
    locale: "auto",
    uiLocale: "auto",
    minConfidence: 0.4,
    trailingSpace: true,
    autoFocus: true,
    terms: "",
    projectTerms: {},
  })
  const speech = makeStore(StoreService.Value("speech", {}), {
    voiceURI: "",
    rate: 1,
    skipCode: true,
  })
  const recorder = makeStore(StoreService.Value("recorder", {}), {
    deviceId: "",
  })
  const engine = makeStore(StoreService.Value("engine", {}), {
    mode: "windows",
  })
  const tts = makeStore(StoreService.Value("tts", {}), {
    engine: "edge",
    voice: "",
    language: "auto",
  })
  const whisper = makeStore(StoreService.Value("whisper", {}), {
    python: "~/peopleby/voice_to_text/api_voice/demo/whisperx-env/bin/python",
    model: "large-v3-turbo",
    language: "",
  })
  const whisperCppPrefs = makeStore(StoreService.Value("whispercpp", {}), {
    model: "base-q5_1",
    language: "auto",
    threads: 0,
  })
  const nemotron = makeStore(StoreService.Value("nemotron", {}), {
    model: "q5_k_m",
    language: "auto",
    chunkMs: 240,
    streaming: true,
  })

  const stores = [
    prefs,
    speech,
    recorder,
    engine,
    tts,
    whisper,
    whisperCppPrefs,
    nemotron,
  ]
  for (const store of stores) store.changed.Connect(() => touch())

  const appLocale = () => App.Locale()
  const t = createTranslator(appLocale, () => prefs.get().uiLocale)
  App.LocaleChanged.Connect(() => touch())

  const rpc = async (method, input, options) => {
    const res = await Server.RpcAsync("voice-dictation.voice", method, input || {}, options)
    if (!res || !res.ok) {
      let message = res && res.error
      if (!message && res && res.json && typeof res.json.message === "string") message = res.json.message
      if (!message && res && res.text) message = res.text
      throw new Error(message || `RPC ${method} failed${res && res.status ? ` (${res.status})` : ""}`)
    }
    // The HTTP RPC endpoint answers `{ "output": <result> }`.
    const body = res.json
    if (body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, "output")) {
      return body.output
    }
    return body
  }

  const showToast = (variant, title, description, persistent, duration) => {
    Toast.Show({
      variant,
      title,
      description,
      persistent: persistent || undefined,
      duration: duration || undefined,
    })
  }

  const patchPrefs = (change) => {
    prefs.patch(change)
    touch()
  }

  const speaker = createSpeaker({
    audio: Audio,
    toast: Toast,
    server: Server,
    sessions: Sessions,
    timeline: Timeline,
    stores: { speech, tts },
    t,
    appLocale,
    changed,
    rpc,
  })

  const stream = createStream({
    audio: Audio,
    rpc,
    composer: Composer,
    stores: { nemotron, recorder },
    t,
    changed,
    toast: Toast,
    appLocale,
    isCurrent: () => targetSessionKey === currentSessionKey(),
    onFailure: () => {
      whisperState = "idle"
      touch()
    },
  })

  const settings = createSettings({
    ctx,
    ui,
    services: {
      audio: Audio,
      sessions: Sessions,
      processService: Process,
    },
    stores: {
      prefs,
      speech,
      recorder,
      tts,
      engine,
      whisper,
      whispercpp: whisperCppPrefs,
      nemotron,
    },
    t,
    changed,
    rpc,
    speaker,
    diagnose: () => diagnoseSystemSpeech(Process),
    sendWinH: () => sendVoiceTypingShortcut(Process),
    appLocale,
    appPlatform: App.Platform,
    toast: Toast,
  })

  // ---- Dictation ---------------------------------------------------------

  let windowsActive = false
  let systemStatus = "idle"
  let systemErrorCode = ""
  let systemGeneration = 0
  let systemHandle
  let whisperState = "idle"
  let recordingHandle
  let targetSessionKey
  let localGeneration = 0
  let sending = false

  const currentSessionKey = () => {
    const session = Sessions.Routed()
    if (!session) return `draft|${Composer.Directory()}`
    return `${session.serverId || "local"}|${session.id}`
  }

  const localMode = () => {
    const mode = engine.get().mode
    return mode === "whisper" || mode === "whispercpp" || mode === "nemotron" ? mode : undefined
  }

  const streamingEnabled = () =>
    localMode() === "nemotron" &&
    nemotron.get().streaming !== false &&
    (App.Platform === "macos" || App.Platform === "linux")

  const reason = (code, detail, available) => {
    switch (code) {
      case "LANGUAGE_NOT_AVAILABLE":
        return t("error.language", {
          locale: detail || prefs.get().locale,
          available: available && available.length > 0 ? available.join(", ") : "—",
        })
      case "NO_RECOGNIZERS":
        return t("error.none")
      case "MICROPHONE_UNAVAILABLE":
        return t("error.mic")
      case "SYSTEM_SPEECH_UNAVAILABLE":
        return t("error.system")
      case "ENGINE_EXIT":
        return t("error.exit")
      default:
        return t("error.unknown", { code })
    }
  }

  const localError = () => {
    const mode = localMode()
    return t(
      mode === "whispercpp" ? "error.whispercpp" : mode === "nemotron" ? "error.nemotron" : "error.whisper",
    )
  }

  const stopSystem = () => {
    systemGeneration++
    if (systemHandle) {
      try {
        systemHandle.stop()
      } catch {}
      systemHandle = undefined
    }
    systemStatus = "idle"
    systemErrorCode = ""
    touch()
  }

  const startSystem = () => {
    stopSystem()
    const gen = systemGeneration
    const target = currentSessionKey()
    const savedPrefs = prefs.get()
    systemStatus = "starting"
    systemErrorCode = ""
    touch()

    const locale =
      savedPrefs.locale === "auto" ? baseLanguage(appLocale()) : savedPrefs.locale

    try {
      systemHandle = startSystemSpeech(
        Process,
        {
          locale: locale || "es-ES",
          minConfidence: savedPrefs.minConfidence,
          auto: savedPrefs.locale === "auto",
        },
        {
          onReady() {
            if (gen !== systemGeneration) return
            systemStatus = "listening"
            touch()
          },
          onFinal(text) {
            if (gen !== systemGeneration) return
            const current = currentSessionKey()
            if (target && current && current !== target) {
              showToast("error", t("error.title"), t("toast.discarded"))
              return
            }
            const existing = Composer.Text()
            const currentPrefs = prefs.get()
            const separator =
              currentPrefs.trailingSpace && existing.length > 0 && !/\s$/.test(existing) ? " " : ""
            Composer.InsertText(separator + text)
            if (currentPrefs.autoFocus) Composer.Focus()
          },
          onError(code, detail, available) {
            if (gen !== systemGeneration) return
            systemStatus = "error"
            systemErrorCode = code
            touch()
            showToast(
              "error",
              t("error.title"),
              reason(code, detail, available),
              code === "LANGUAGE_NOT_AVAILABLE" || code === "NO_RECOGNIZERS",
              8,
            )
          },
          onExit(code, detail) {
            if (gen !== systemGeneration) return
            systemHandle = undefined
            if (systemStatus === "error") return
            systemStatus = "error"
            systemErrorCode = code === null ? "ENGINE_EXIT" : `ENGINE_EXIT_${code}`
            touch()
            showToast("error", t("error.title"), reason("ENGINE_EXIT", detail || "", []), false, 8)
          },
        },
      )
    } catch (cause) {
      systemStatus = "error"
      systemErrorCode = "ENGINE_START_FAILED"
      touch()
      showToast(
        "error",
        t("error.title"),
        errorMessage(cause, t("error.unknown", { code: "ENGINE_START_FAILED" })),
      )
    }
  }

  const toggleWindows = async () => {
    speaker.cancel()
    Composer.Focus()
    try {
      await sendVoiceTypingShortcut(Process)
      windowsActive = !windowsActive
      touch()
    } catch (cause) {
      windowsActive = false
      touch()
      showToast(
        "error",
        t("pill.title"),
        cause instanceof Error ? `${t("error.winh")} ${cause.message}` : t("error.winh"),
      )
    }
  }

  const startLocal = async () => {
    if (whisperState !== "idle" || sending) return
    speaker.cancel()
    const gen = ++localGeneration
    targetSessionKey = currentSessionKey()
    whisperState = "starting"
    Composer.Focus()
    touch()

    if (streamingEnabled()) {
      const session = Sessions.Routed()
      const ok = await stream.start(session, session ? session.directory : Composer.Directory())
      if (gen !== localGeneration) return
      whisperState = ok ? "recording" : "idle"
      touch()
      return
    }

    try {
      const handle = await Audio.StartCaptureAsync({
        deviceId: recorder.get().deviceId || undefined,
        sampleRate: 16000,
        channels: 1,
        format: "wav",
        maxSeconds: 300,
      })
      if (gen !== localGeneration || targetSessionKey !== currentSessionKey()) {
        if (handle) handle.Cancel()
        if (gen === localGeneration) cancelLocal()
        return
      }
      if (!handle) throw new Error(t("error.mic"))
      recordingHandle = handle
      whisperState = "recording"
      touch()
    } catch (cause) {
      if (gen !== localGeneration) return
      whisperState = "idle"
      touch()
      showToast("error", t("pill.title"), errorMessage(cause, localError()))
    }
  }

  const cancelLocal = (action = "restore") => {
    localGeneration++
    stream.cancel(action)
    const handle = recordingHandle
    recordingHandle = undefined
    if (handle) {
      try {
        handle.Cancel()
      } catch {}
    }
    whisperState = "idle"
    touch()
  }

  Sessions.RoutedChanged.Connect(() => {
    if (whisperState !== "idle" && targetSessionKey !== currentSessionKey()) {
      cancelLocal()
      showToast("default", t("pill.title"), t("toast.discarded"))
    }
  })

  const stopLocal = async (action = "keep") => {
    const gen = localGeneration
    if (whisperState === "starting" || targetSessionKey !== currentSessionKey()) {
      cancelLocal()
      return false
    }
    if (whisperState !== "recording") return false
    whisperState = "transcribing"
    touch()
    if (stream.active()) {
      const result = await stream.stop(action)
      if (gen === localGeneration) {
        whisperState = "idle"
        touch()
      }
      return gen === localGeneration && result
    }

    const handle = recordingHandle
    recordingHandle = undefined
    const mode = localMode()
    const draft = Composer.Text()

    try {
      const bytes = await handle.StopAsync()
      if (gen !== localGeneration || targetSessionKey !== currentSessionKey()) return false
      const audio = encode(bytes)
      const session = Sessions.Routed()
      const directory = session ? session.directory : ""
      const project = directory ? (prefs.get().projectTerms || {})[directory] || "" : ""
      const terms = mergeTerms(project, prefs.get().terms)
      const prompt = buildWhisperPrompt(terms)
      const hotwords = buildHotwords(terms)

      const result =
        mode === "whispercpp"
          ? await rpc(
              "whisperCppTranscribe",
              {
                audio,
                mime: "audio/wav",
                language: whisperCppPrefs.get().language,
                model: whisperCppPrefs.get().model,
                threads: whisperCppPrefs.get().threads,
                prompt,
              },
              { timeout: 300 },
            )
          : mode === "nemotron"
            ? await rpc(
                "nemotronTranscribe",
                {
                  audio,
                  mime: "audio/wav",
                  language:
                    nemotron.get().language === "auto"
                      ? appLocale() || "auto"
                      : nemotron.get().language,
                  model: nemotron.get().model,
                },
                { timeout: 300 },
              )
            : await rpc(
                "whisperTranscribe",
                {
                  audio,
                  mime: "audio/wav",
                  language: whisper.get().language,
                  python: whisper.get().python,
                  model: whisper.get().model,
                  prompt,
                  hotwords,
                },
                { timeout: 300 },
              )

      if (gen !== localGeneration) return false
      const text = String((result && result.text) || "").trim()
      if (!text) {
        showToast(
          "default",
          t("pill.title"),
          t(
            mode === "whispercpp"
              ? "whispercpp.empty"
              : mode === "nemotron"
                ? "nemotron.empty"
                : "whisper.empty",
          ),
        )
        return
      }

      const current = currentSessionKey()
      if (targetSessionKey && current && current !== targetSessionKey) {
        showToast("error", t("error.title"), t("toast.discarded"))
        return
      }

      const existing = action === "send" ? draft : Composer.Text()
      const separator = existing.length > 0 && !/\s$/.test(existing) ? " " : ""
      if (action === "send") return { draft: existing, text: existing + separator + text }
      Composer.InsertText(separator + text)
      Composer.Focus()
      return true
    } catch (cause) {
      if (gen !== localGeneration) return false
      const message = errorMessage(cause, localError())
      showToast(
        "error",
        t("pill.title"),
        message.includes("FFMPEG_MISSING") ? t("error.ffmpeg") : message,
      )
    } finally {
      if (gen === localGeneration) {
        whisperState = "idle"
        touch()
      }
    }
  }

  const toggle = () => {
    if (localMode()) {
      if (whisperState === "recording") void stopLocal()
      else if (whisperState === "starting") cancelLocal()
      else if (whisperState === "idle") void startLocal()
      return
    }

    if (engine.get().mode === "windows") {
      void toggleWindows()
      return
    }

    if (systemStatus === "starting" || systemStatus === "listening") stopSystem()
    else startSystem()
  }

  const submitComposer = async (result) => {
    const draft = result.draft
    const text = result.text.trim()
    if (!text) return
    const target = currentSessionKey()
    if (target !== targetSessionKey) return
    let cleared = false
    const restore = () => {
      if (target !== currentSessionKey()) return
      const current = Composer.Text()
      if (current === draft || (cleared && !current)) Composer.SetText(result.text)
    }
    const session = Sessions.Routed()
    if (!session) {
      restore()
      showToast("default", t("pill.title"), t("send.noSession"))
      Composer.Focus()
      return
    }
    try {
      const path = `/api/session/${Server.EncodeUri(session.id)}/prompt`
      const delivery = Composer.Delivery && Composer.Delivery()
      const body = delivery === "queue" ? { text, delivery } : { text }
      // Retire the preview before the network round trip so the native arrow
      // can't resubmit it while the request is pending.
      if (draft && Composer.Text() === draft) {
        Composer.SetText("")
        cleared = true
      }
      const res = await Server.RequestAsync("POST", path, body)
      if (target !== currentSessionKey()) return
      if (res && res.ok) {
        showToast("success", t("pill.title"), t("send.sent"))
      } else {
        restore()
        showToast("error", t("pill.title"), t("send.error"))
      }
    } catch {
      restore()
      showToast("error", t("pill.title"), t("send.error"))
    }
  }

  // Repeated clicks and key repeats share one stop and one submission.
  const sendDictation = () => {
    if (sending || whisperState !== "recording") return
    sending = true
    const gen = localGeneration
    void (async () => {
      try {
        const result = await stopLocal("send")
        if (result && gen === localGeneration) await submitComposer(result)
      } finally {
        sending = false
        touch()
      }
    })()
  }

  // The native Send arrow owns the POST. Pair its notification with the
  // matching prompt hook so the server can finalize before admission.
  const submittedSignal = /** @type {any} */ (Composer).Submitted
  if (submittedSignal) {
    submittedSignal.Connect((event) => {
      const session = Sessions.Routed()
      if (event && event.sessionId && (!session || event.sessionId !== session.id)) return
      if (whisperState === "starting") cancelLocal()
      else if (whisperState === "recording") void stopLocal("submitted")
      else if (sending && whisperState === "transcribing") cancelLocal("submitted")
    })
  }

  const read = () => {
    if (whisperState !== "idle") cancelLocal()

    if (speaker.speaking()) {
      speaker.cancel()
      return
    }

    if (!Sessions.Routed()) {
      showToast("error", t("read.title"), t("read.noSession"))
      return
    }

    if (systemStatus === "starting" || systemStatus === "listening") stopSystem()

    void (async () => {
      try {
        const started = await speaker.readLast()
        if (started === false) showToast("default", t("read.title"), t("read.empty"))
      } catch (cause) {
        showToast(
          "error",
          t("read.title"),
          cause instanceof Error && cause.message ? cause.message : t("read.error"),
        )
      }
    })()
  }

  const readActions = () => {
    if (!speaker.speaking()) {
      return [{ id: "start", label: t("read.idle"), icon: "speaker", run: read }]
    }

    const paused = speaker.paused()
    const actions = [
      { id: "restart", label: t("read.restart"), icon: "restart", run: () => void speaker.restart() },
    ]

    if (speaker.canPause()) {
      actions.push({
        id: "pause",
        label: paused ? t("read.resume") : t("read.pause"),
        icon: "speaker",
        run: () => speaker.togglePause(),
      })
    }

    actions.push({ id: "stop", label: t("read.stop"), icon: "stop", run: () => speaker.cancel() })
    return actions
  }

  const editTerms = async (target, directory) => {
    const current =
      target === "global" ? prefs.get().terms || "" : (prefs.get().projectTerms || {})[directory] || ""
    const value = await Dialog.PromptAsync({
      title: target === "global" ? t("terms.global") : t("terms.project"),
      body: t("terms.description"),
      placeholder: t("terms.placeholder"),
      initial: current,
      confirmLabel: t("terms.save"),
    })
    if (value === undefined || value === null) return

    if (target === "global") {
      patchPrefs({ terms: value })
    } else {
      patchPrefs({
        projectTerms: { ...(prefs.get().projectTerms || {}), [directory]: value },
      })
    }
  }

  /** @returns {ComposerPillView | undefined} */
  const view = () => {
    const mode = engine.get().mode

    if (mode === "windows") {
      return windowsActive
        ? {
            label: t("pill.dictating"),
            icon: "mic",
            tone: "danger",
            title: t("pill.stop"),
          }
        : {
            label: t("pill.idle"),
            icon: "mic",
            title: t("pill.winH"),
          }
    }

    if (mode === "whisper" || mode === "whispercpp" || mode === "nemotron") {
      const title = t(
        mode === "whispercpp" ? "pill.whispercpp" : mode === "nemotron" ? "pill.nemotron" : "pill.whisper",
      )

      if (whisperState === "starting") return { label: t("pill.starting"), icon: "mic", title: t("pill.cancel") }
      if (whisperState === "recording") {
        const streaming = stream.active()
        return {
          label: streaming ? t("pill.listening") : t("pill.recording"),
          icon: "mic",
          tone: "danger",
          title: t("pill.stop"),
          rows: streaming
            ? [
                { id: "send", label: t("pill.send"), icon: "send", tone: "success", run: sendDictation },
                { id: "keep", label: t("pill.keep"), icon: "mic", run: () => void stopLocal() },
                { id: "cancel", label: t("pill.cancel"), icon: "stop", tone: "danger", run: () => cancelLocal() },
              ]
            : undefined,
        }
      }

      if (whisperState === "transcribing") {
        return { label: t("pill.transcribing"), icon: "speaker", title }
      }

      return { label: t("pill.idle"), icon: "mic", title }
    }

    if (systemStatus === "starting") {
      return { label: t("pill.starting"), icon: "mic", title: t("pill.title") }
    }

    if (systemStatus === "listening") {
      return {
        label: t("pill.listening"),
        icon: "mic",
        tone: "danger",
        title: t("pill.stop"),
      }
    }

    if (systemStatus === "error") {
      return {
        label: t("pill.error"),
        icon: "mic",
        tone: "warning",
        title: t("pill.title"),
      }
    }

    return { label: t("pill.idle"), icon: "mic", title: t("pill.title") }
  }

  /** @returns {ComposerPillView} */
  const readView = () => {
    const speaking = speaker.speaking()
    const paused = speaker.paused()
    /** @type {ComposerPillRow[]} */
    const rows = speaking
      ? readActions().map((action) => ({
          id: action.id,
          label: action.label,
          icon: action.icon,
          tone: action.id === "stop" ? "danger" : undefined,
          run: action.run,
        }))
      : []

    return {
      label: speaking ? (paused ? t("read.paused") : t("read.speaking")) : t("read.idle"),
      icon: "speaker",
      tone: speaking ? "success" : undefined,
      title: t("read.title"),
      rows: rows.length > 0 ? rows : undefined,
    }
  }

  const termsView = (props) => {
    const mode = engine.get().mode
    if (mode !== "whisper" && mode !== "whispercpp") return null

    return {
      label: t("terms.short"),
      icon: "terms",
      title: t("terms.title"),
    }
  }

  const termsMenu = (_view, props) => {
    const mode = engine.get().mode
    if (mode !== "whisper" && mode !== "whispercpp") return null

    const directory = props && props.directory ? props.directory : ""
    return ui.col({ gap: 4, w: "full" }, [
      ui.button({
        key: "global",
        text: `${t("terms.global")} (${termCount(prefs.get().terms)})`,
        icon: "terms",
        variant: "ghost",
        w: "full",
        onPress: () => {
          void editTerms("global", directory)
        },
      }),
      ui.button({
        key: "project",
        text: `${t("terms.project")} (${termCount((prefs.get().projectTerms || {})[directory])})`,
        icon: "terms",
        variant: "ghost",
        w: "full",
        onPress: () => {
          void editTerms("project", directory)
        },
      }),
    ])
  }

  ctx.AddComposerPill({
    id: "dictate",
    order: 0,
    show: () => view(),
    run: () => toggle(),
  })

  ctx.AddComposerPill({
    id: "send",
    order: 1,
    show: () => whisperState === "recording"
      ? { label: t("pill.send"), icon: "send", tone: "success" }
      : null,
    run: sendDictation,
  })

  ctx.AddComposerPill({
    id: "read",
    order: 2,
    show: () => readView(),
    run: () => read(),
  })

  ctx.AddComposerPill({
    id: "terms",
    order: 3,
    show: termsView,
    renderMenu: termsMenu,
  })

  ctx.AddCommand({
    id: "toggle",
    get title() {
      return t("command.toggle")
    },
    get description() {
      return t("command.toggle.description")
    },
    keywords: "voice dictation microphone speech dictado voz microfono",
    get group() {
      return t("pill.title")
    },
    section: "prompt",
    bind: "mod+shift+m",
    slash: { name: "dictado" },
    editable: true,
    enabled: true,
    run: () => toggle(),
  })

  ctx.AddCommand({
    id: "dictate-hotkey",
    hidden: true,
    get title() {
      return t("command.dictate")
    },
    section: "prompt",
    bind: "mod+shift+d",
    editable: true,
    enabled: true,
    run: () => toggle(),
  })

  ctx.AddCommand({
    id: "dictate-ctrl-space",
    hidden: true,
    get title() {
      return t("command.dictate")
    },
    section: "prompt",
    bind: "ctrl+space",
    editable: true,
    enabled: true,
    run: () => toggle(),
  })

  // While recording, Enter stops the capture, finalizes the transcription and
  // sends it as one message, like Claude's voice mode. Inactive otherwise, so
  // normal composer Enter behavior is untouched.
  ctx.AddCommand({
    id: "send-dictation",
    hidden: true,
    get title() {
      return t("command.send")
    },
    section: "prompt",
    bind: "enter",
    editable: true,
    enabled: () => (whisperState !== "idle" || sending) &&
      (!Composer.Focused || Composer.Focused()) &&
      (!Composer.Composing || !Composer.Composing()) &&
      (!Composer.Picker || !Composer.Picker()),
    run: () => sendDictation(),
  })

  ctx.AddCommand({
    id: "configure",
    get title() {
      return t("command.configure")
    },
    keywords: "voice dictation microphone speech dictado voz microfono",
    get group() {
      return t("pill.title")
    },
    enabled: true,
    run: () => Layout.OpenSettings(ctx.id),
  })

  ctx.AddCommand({
    id: "cancel",
    get title() {
      return t("command.cancel")
    },
    keywords: "voice dictation cancel microphone dictado cancelar",
    get group() {
      return t("pill.title")
    },
    slash: { name: "dictado-cancelar" },
    enabled: true,
    run: () => cancelLocal(),
  })

  ctx.AddCommand({
    id: "read",
    get title() {
      return t("command.read")
    },
    get description() {
      return t("command.read.description")
    },
    keywords: "read aloud speech voice leer voz altavoz lectura",
    get group() {
      return t("pill.title")
    },
    section: "prompt",
    bind: "mod+shift+l",
    slash: { name: "leer" },
    editable: true,
    enabled: true,
    run: () => read(),
  })

  ctx.AddSettingsPage({
    id: ctx.id,
    icon: "speaker",
    get title() {
      return t("settings.title")
    },
    get description() {
      return t("settings.description")
    },
    get entries() {
      return settings.entries()
    },
    render: (view) => settings.renderSettings(view),
  })

  settings.initialize()

  ctx.Disposing.Connect(() => {
    systemGeneration++
    if (systemHandle) {
      try {
        systemHandle.stop()
      } catch {}
      systemHandle = undefined
    }
    cancelLocal()
    speaker.cancel()
    settings.dispose()
  })
})
