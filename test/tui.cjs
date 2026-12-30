#!/usr/bin/env node
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const ts = require("typescript")

Object.defineProperty(process, "platform", { value: "win32", configurable: true })

const root = join(__dirname, "..")

function loadTs(file, requireFn = require) {
  const source = readFileSync(file, "utf8")
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
  const module = { exports: {} }
  new Function("exports", "module", "require", output)(module.exports, module, requireFn)
  return module.exports
}

const speechText = loadTs(join(root, "src", "speech-text.ts"))

const state = {
  dictateCalls: 0,
  edgeCalls: [],
  listCalls: [],
  playerCalls: [],
  sapiCalls: [],
  playerMode: "ok",
  pendingResolve: undefined,
  selectQueue: [],
  selectCalls: [],
  storageSettings: undefined,
  statusModes: [],
  statusDisposed: false,
  statusLocale: undefined,
  uiLocaleWrites: [],
  windowsRecordStarts: [],
  linuxRecordStarts: [],
  liveStatus: { available: true, server: true, model: true, binaryPath: "", modelPath: "", error: "" },
  liveStatusCalls: 0,
  liveCalls: [],
  microphones: ["Micrófono de prueba"],
  insertResult: { ok: true, method: "append", message: "" },
  voices: [
    { id: "es-ES-XimenaNeural", label: "es-ES · Ximena" },
    { id: "es-MX-DaliaNeural", label: "es-MX · Dalia" },
    { id: "id-ID-ArdiNeural", label: "id-ID · Ardi" },
    { id: "id-ID-GadisNeural", label: "id-ID · Gadis" },
  ],
}

function reset() {
  state.dictateCalls = 0
  state.edgeCalls = []
  state.listCalls = []
  state.playerCalls = []
  state.sapiCalls = []
  state.playerMode = "ok"
  state.pendingResolve = undefined
  state.selectQueue = []
  state.selectCalls = []
  state.storageSettings = undefined
  state.statusModes = []
  state.statusDisposed = false
  state.statusLocale = undefined
  state.uiLocaleWrites = []
  state.windowsRecordStarts = []
  state.linuxRecordStarts = []
  state.liveStatus = { available: true, server: true, model: true, binaryPath: "", modelPath: "", error: "" }
  state.liveStatusCalls = 0
  state.liveCalls = []
  state.microphones = ["Micrófono de prueba"]
  state.insertResult = { ok: true, method: "append", message: "" }
  state.voices = [
    { id: "es-ES-XimenaNeural", label: "es-ES · Ximena", locale: "es-ES" },
    { id: "es-MX-DaliaNeural", label: "es-MX · Dalia", locale: "es-MX" },
    { id: "en-US-AriaNeural", label: "en-US · Aria", locale: "en-US" },
    { id: "en-US-GuyNeural", label: "en-US · Guy", locale: "en-US" },
    { id: "pt-BR-FranciscaNeural", label: "pt-BR · Francisca", locale: "pt-BR" },
  ]
}

const mocks = {
  "@opencode/plugin/tui": { Plugin: { define: (value) => value } },
  "node:os": require("node:os"),
  "node:path": require("node:path"),
  "./rpc.js": { VoiceRpc: { id: "test.voice" } },
  "./speech-text.js": speechText,
  "./sapi-speech.js": {
    speakSapi(input, onDone) {
      const call = { ...input, stopped: false }
      state.sapiCalls.push(call)
      setImmediate(() => onDone(true))
      return {
        stop() {
          call.stopped = true
        },
      }
    },
  },
  "./tui/player.js": {
    playMp3Base64(base64) {
      const call = { base64, stopped: false, paused: 0, resumed: 0 }
      state.playerCalls.push(call)

      let resolveDone
      const done = new Promise((resolve) => {
        resolveDone = resolve
      })

      if (state.playerMode === "ok") resolveDone(true)
      else if (state.playerMode === "fail") resolveDone(false)
      else state.pendingResolve = resolveDone

      return {
        done,
        stop() {
          call.stopped = true
          resolveDone(false)
        },
        pause() {
          call.paused++
        },
        resume() {
          call.resumed++
        },
      }
    },
  },
  "./tui/insert.js": {
    insertIntoPrompt: async () => state.insertResult,
  },
  "./tui/i18n.js": loadTs(join(root, "src", "tui", "i18n.ts"), (name) => {
    if (name === "./locales" || name === "./locales.js") return loadTs(join(root, "src", "tui", "locales.ts"))
    return require(name)
  }),
  "./languages.js": loadTs(join(root, "src", "languages.ts")),
  "./terms.js": loadTs(join(root, "src", "terms.ts")),
  "./system-locale.js": loadTs(join(root, "src", "system-locale.ts")),
  "./voice-language.js": loadTs(join(root, "src", "voice-language.ts")),
  "./tui/status.js": {
    createStatusController: () => ({
      setMode(mode) {
        state.statusModes.push(mode)
      },
      setLocale(locale) {
        state.statusLocale = locale
      },
      dispose() {
        state.statusDisposed = true
      },
    }),
  },
  "./tui/linux/dictation.js": {
    async startLinuxRecording(options) {
      if (process.platform !== "darwin") throw new Error("Linux recorder is not used on win32")
      state.linuxRecordStarts.push(options)
      return {
        async stop() {
          return { audio: "YXVkaW8=", mime: "audio/wav" }
        },
        cancel() {},
      }
    },
  },
  "./tui/windows/dictation.js": {
    async listWindowsMicrophones() {
      return state.microphones
    },
    async startWindowsRecording(options) {
      state.windowsRecordStarts.push(options)
      return {
        async stop() {
          return { audio: "YXVkaW8=", mime: "audio/wav" }
        },
        cancel() {},
      }
    },
  },
  "./tui/linux/playback.js": {
    async playMp3Base64() {
      return { stop() {}, done: Promise.resolve(false) }
    },
    speakLinux(_text, _rate, onDone) {
      setImmediate(() => onDone(false))
      return { stop() {} }
    },
  },
  "./win-h.js": {
    async sendVoiceTypingShortcut() {
      state.dictateCalls++
    },
  },
}

function requireMock(name) {
  if (name in mocks) return mocks[name]
  throw new Error(`unexpected require: ${name}`)
}

const definition = loadTs(join(root, "src", "tui.ts"), requireMock).default

function makeContext(options = {}, stored = {}) {
  const toasts = []
  const layers = []
  let route = { type: "session", sessionID: "ses_test" }
  let messages = { data: [], cursor: {} }

  const client = {
    message: {
      list: async (input) => {
        state.listCalls.push(input)
        return messages
      },
    },
    rpc: () => ({
      edgeSpeak: async (input) => {
        state.edgeCalls.push(input)
        return "YXVkaW8="
      },
      edgeVoices: async () => state.voices,
      capabilities: async () => ({ platform: "win32", engines: ["windows", "system", "whisper", "whispercpp"] }),
      whisperCppStatus: async () => ({
        installed: true,
        ready: false,
        model: "base-q5_1",
        error: "",
        ffmpeg: true,
        ffmpegVersion: "ffmpeg version test",
        ffmpegPath: "ffmpeg",
      }),
      whisperCppInstall: async () => ({ ok: true, model: "base-q5_1", error: "" }),
      whisperCppInstallFfmpeg: async () => ({ ok: true, error: "", command: "" }),
      whisperCppTranscribe: async () => ({ text: "hola windows", language: "es" }),
      liveStatus: async () => {
        state.liveStatusCalls++
        return state.liveStatus
      },
      liveTranscribe: async (input) => {
        state.liveCalls.push(input)
        return { text: "hola en vivo", language: "es" }
      },
      uiSettings: async () => ({ locale: "auto" }),
      setUiLocale: async (input) => {
        state.uiLocaleWrites.push(input.locale)
        return { locale: input.locale }
      },
    }),
  }

  const context = {
    options,
    ui: {
      toast: { show: (toast) => toasts.push(toast) },
      router: { current: () => route },
      dialog: {
        select: async (input) => {
          state.selectCalls.push(input)
          return state.selectQueue.shift()
        },
        confirm: async () => true,
        alert: async () => {},
      },
    },
    client,
    storage: {
      store: (_key, { initial }) => {
        state.storageSettings = { ...initial, ...stored }
        return [state.storageSettings, async (mutation) => mutation(state.storageSettings)]
      },
    },
    keymap: {
      layer: (factory) => layers.push(factory()),
    },
  }

  return {
    context,
    toasts,
    layers,
    setRoute: (value) => {
      route = value
    },
    setMessages: (value) => {
      messages = value
    },
  }
}

function command(layers, suffix) {
  const layer = layers[0]
  const found = layer.commands.find((entry) => entry.id.endsWith(suffix))
  if (!found) throw new Error(`command ${suffix} missing`)
  return found
}

const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms))

async function onPlatform(platform, fn) {
  Object.defineProperty(process, "platform", { value: platform, configurable: true })
  try {
    await fn()
  } finally {
    Object.defineProperty(process, "platform", { value: "win32", configurable: true })
  }
}

let failures = 0

async function test(name, fn) {
  reset()
  try {
    await fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`FAIL - ${name}: ${error.message}`)
    failures++
  }
}

async function run() {
  await test("registers dictation and read commands", async () => {
    const h = makeContext()
    const cleanup = definition.setup(h.context)
    const layer = h.layers[0]
    if (!layer) throw new Error("no keymap layer")
    if (layer.mode !== "global") throw new Error(`mode ${layer.mode}`)
    if (layer.bindings.length !== 5) throw new Error(`bindings ${layer.bindings.length}`)

    const dictate = command(h.layers, "dictate")
    const direct = command(h.layers, "dictate-direct")
    const f8 = command(h.layers, "dictate-f8")
    const read = command(h.layers, "read")
    const pause = command(h.layers, "pause")
    const settings = command(h.layers, "settings")
    if (dictate.bind !== "<leader>d") throw new Error(`dictate bind ${dictate.bind}`)
    if (direct.bind !== "ctrl+space") throw new Error(`direct bind ${direct.bind}`)
    if (f8.bind !== "f8") throw new Error(`f8 bind ${f8.bind}`)
    if (read.bind !== "<leader>v") throw new Error(`read bind ${read.bind}`)
    if (pause.bind !== "<leader>p") throw new Error(`pause bind ${pause.bind}`)
    if (dictate.slash.name !== "dictado") throw new Error(`dictate slash ${dictate.slash.name}`)
    if (read.slash.name !== "leer") throw new Error(`read slash ${read.slash.name}`)
    if (pause.slash.name !== "pausar") throw new Error(`pause slash ${pause.slash.name}`)
    if (settings.slash.name !== "ajustes-voz") throw new Error(`settings slash ${settings.slash.name}`)
    cleanup()
  })

  await test("dictation opens the Windows shortcut", async () => {
    const h = makeContext()
    const cleanup = definition.setup(h.context)
    await command(h.layers, "dictate").run()
    if (state.dictateCalls !== 1) throw new Error(`calls ${state.dictateCalls}`)
    if (h.toasts.at(-1)?.variant !== "info") throw new Error("missing info toast")
    cleanup()
  })

  await test("Windows whisper.cpp records, transcribes and inserts", async () => {
    const h = makeContext({ dictation: "whispercpp" })
    const cleanup = definition.setup(h.context)
    const dictate = command(h.layers, "dictate")

    await dictate.run()
    if (state.windowsRecordStarts.length !== 1) throw new Error("recording did not start")
    if (state.dictateCalls !== 0) throw new Error("Win+H was used")

    await dictate.run()
    await tick(20)

    if (state.windowsRecordStarts[0].maxSeconds !== 60) {
      throw new Error(`maxSeconds ${state.windowsRecordStarts[0].maxSeconds}`)
    }
    if (!h.toasts.some((toast) => toast.message.includes("Dictado insertado"))) {
      throw new Error(`toasts ${JSON.stringify(h.toasts)}`)
    }
    cleanup()
  })

  await test("a removed engine setting falls back to Win+H on Windows", async () => {
    const h = makeContext({ dictation: "nemotron" })
    const cleanup = definition.setup(h.context)

    if (state.storageSettings.dictation !== "winh") throw new Error(`dictation ${state.storageSettings.dictation}`)

    await command(h.layers, "dictate").run()
    if (state.dictateCalls !== 1) throw new Error(`calls ${state.dictateCalls}`)
    if (state.windowsRecordStarts.length !== 0) throw new Error("recorded without an engine")
    cleanup()
  })

  await test("macOS defaults to the live engine and offers no other", async () => {
    await onPlatform("darwin", async () => {
      const h = makeContext()
      const cleanup = definition.setup(h.context)
      if (state.storageSettings.dictation !== "live") throw new Error(`dictation ${state.storageSettings.dictation}`)

      state.selectQueue = ["dictation", "done"]
      await command(h.layers, "settings").run()

      const dialog = state.selectCalls.find((call) => call.title === "Motor de dictado")
      if (!dialog) throw new Error("engine dialog missing")
      const values = dialog.options.map((option) => option.value)
      if (values.join(",") !== "live") throw new Error(`options ${values.join(",")}`)
      cleanup()
    })
  })

  await test("macOS rewrites a stored legacy engine setting to live", async () => {
    await onPlatform("darwin", async () => {
      const h = makeContext({}, { dictation: "nemotron" })
      const cleanup = definition.setup(h.context)
      if (state.storageSettings.dictation !== "live") throw new Error(`dictation ${state.storageSettings.dictation}`)
      cleanup()
    })
  })

  await test("macOS live dictation checks the status and then transcribes", async () => {
    await onPlatform("darwin", async () => {
      const h = makeContext({ language: "es" })
      const cleanup = definition.setup(h.context)
      const dictate = command(h.layers, "dictate")

      await dictate.run()
      if (state.liveStatusCalls !== 1) throw new Error(`status calls ${state.liveStatusCalls}`)
      if (state.linuxRecordStarts.length !== 1) throw new Error("recording did not start")

      await dictate.run()
      await tick(20)

      if (state.liveCalls.length !== 1) throw new Error(`live calls ${state.liveCalls.length}`)
      const call = state.liveCalls[0]
      if (call.audio !== "YXVkaW8=") throw new Error("audio not forwarded")
      if (call.mime !== "audio/wav") throw new Error(`mime ${call.mime}`)
      if (call.language !== "es") throw new Error(`language ${call.language}`)
      if (!h.toasts.some((toast) => toast.message.includes("Dictado insertado"))) {
        throw new Error(`toasts ${JSON.stringify(h.toasts)}`)
      }
      cleanup()
    })
  })

  await test("macOS live dictation aborts when the engine is unavailable", async () => {
    await onPlatform("darwin", async () => {
      const h = makeContext()
      state.liveStatus = { ...state.liveStatus, available: false, error: "falta el modelo" }
      const cleanup = definition.setup(h.context)

      await command(h.layers, "dictate").run()

      if (state.liveStatusCalls !== 1) throw new Error(`status calls ${state.liveStatusCalls}`)
      if (state.linuxRecordStarts.length !== 0) throw new Error("recording started without the engine")
      if (state.liveCalls.length !== 0) throw new Error(`live calls ${state.liveCalls.length}`)
      const failed = h.toasts.find((toast) => toast.variant === "error")
      if (!failed || !failed.message.includes("falta el modelo")) {
        throw new Error(`toasts ${JSON.stringify(h.toasts)}`)
      }
      cleanup()
    })
  })

  await test("Windows settings switch dictation engine and microphone", async () => {
    const h = makeContext({ dictation: "whispercpp" })
    const cleanup = definition.setup(h.context)
    state.selectQueue = ["mic", "Micrófono de prueba", "dictation", "winh", "done"]

    await command(h.layers, "settings").run()

    if (state.storageSettings.micDevice !== "Micrófono de prueba") {
      throw new Error(`mic ${state.storageSettings.micDevice}`)
    }
    if (state.storageSettings.dictation !== "winh") {
      throw new Error(`dictation ${state.storageSettings.dictation}`)
    }
    cleanup()
  })

  await test("reading requires an open session", async () => {
    const h = makeContext()
    h.setRoute({ type: "home" })
    const cleanup = definition.setup(h.context)
    await command(h.layers, "read").run()
    if (state.listCalls.length !== 0) throw new Error("listed messages without a session")
    if (!h.toasts.some((toast) => toast.message.includes("Abre una sesión"))) {
      throw new Error("missing session toast")
    }
    cleanup()
  })

  await test("reads the last assistant text without code", async () => {
    const h = makeContext()
    h.setMessages({
      data: [
        {
          type: "assistant",
          content: [{ type: "text", text: "# Hola\n\n```js\nconst x = 1\n```\nMundo" }],
        },
      ],
      cursor: {},
    })
    const cleanup = definition.setup(h.context)
    await command(h.layers, "read").run()

    if (state.listCalls.length !== 1) throw new Error(`list calls ${state.listCalls.length}`)
    if (state.edgeCalls.length !== 1) throw new Error(`edge calls ${state.edgeCalls.length}`)
    if (state.edgeCalls[0].text.includes("const x")) throw new Error("code was not removed")
    if (!state.edgeCalls[0].text.includes("Hola")) throw new Error("text missing")
    if (state.playerCalls.length !== 1) throw new Error("player not called")
    if (state.playerCalls[0].base64 !== "YXVkaW8=") throw new Error("audio not forwarded")
    cleanup()
  })

  await test("auto read language follows the system locale", async () => {
    const keys = ["LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG"]
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))

    delete process.env.LC_ALL
    delete process.env.LC_MESSAGES
    delete process.env.LANGUAGE
    process.env.LANG = "id_ID.UTF-8"

    try {
      const h = makeContext()
      h.setMessages({
        data: [{ type: "assistant", content: [{ type: "text", text: "Halo dunia." }] }],
        cursor: {},
      })
      const cleanup = definition.setup(h.context)
      await command(h.layers, "read").run()

      const voice = state.edgeCalls[0]?.voice ?? ""
      if (!voice.startsWith("id-")) throw new Error(`voice ${voice}`)
      cleanup()
    } finally {
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key]
        else process.env[key] = previous[key]
      }
    }
  })

  await test("reading again stops active playback", async () => {
    const h = makeContext()
    h.setMessages({
      data: [{ type: "assistant", content: [{ type: "text", text: "Una frase larga." }] }],
      cursor: {},
    })
    state.playerMode = "pending"
    const cleanup = definition.setup(h.context)
    const first = command(h.layers, "read").run()
    await tick()

    if (state.playerCalls.length !== 1) throw new Error("playback did not start")
    await command(h.layers, "read").run()

    if (!state.playerCalls[0].stopped) throw new Error("playback was not stopped")
    if (!h.toasts.some((toast) => toast.message.includes("Lectura detenida"))) {
      throw new Error("missing stop toast")
    }
    state.pendingResolve?.(false)
    await first
    cleanup()
  })

  await test("pauses and resumes Windows playback", async () => {
    const h = makeContext()
    h.setMessages({
      data: [{ type: "assistant", content: [{ type: "text", text: "Una frase larga." }] }],
      cursor: {},
    })
    state.playerMode = "pending"
    const cleanup = definition.setup(h.context)
    const read = command(h.layers, "read")
    const pause = command(h.layers, "pause")

    const first = read.run()
    await tick()
    pause.run()
    if (state.playerCalls[0].paused !== 1) throw new Error("playback did not pause")
    pause.run()
    if (state.playerCalls[0].resumed !== 1) throw new Error("playback did not resume")
    if (!state.statusModes.includes("reading")) throw new Error(`modes ${JSON.stringify(state.statusModes)}`)
    if (!state.statusModes.includes("paused")) throw new Error(`modes ${JSON.stringify(state.statusModes)}`)

    state.pendingResolve?.(false)
    await first
    cleanup()
  })

  await test("settings menu changes the read engine on Windows", async () => {
    const h = makeContext()
    const cleanup = definition.setup(h.context)
    state.selectQueue = ["engine", "system", "done"]

    await command(h.layers, "settings").run()

    if (state.storageSettings.engine !== "system") throw new Error(`engine ${state.storageSettings.engine}`)
    cleanup()
  })

  await test("settings menu shares the interface language", async () => {
    const h = makeContext()
    const cleanup = definition.setup(h.context)
    state.selectQueue = ["locale", "en", "done"]

    await command(h.layers, "settings").run()

    if (state.storageSettings.locale !== "en") throw new Error(`locale ${state.storageSettings.locale}`)
    if (!state.uiLocaleWrites.includes("en")) throw new Error("shared locale was not written")
    cleanup()
  })

  await test("changing the reading language selects a matching voice", async () => {
    const h = makeContext()
    const cleanup = definition.setup(h.context)
    state.selectQueue = ["readLanguage", "pt", "done"]

    await command(h.layers, "settings").run()

    if (state.storageSettings.readLanguage !== "pt") {
      throw new Error(`readLanguage ${state.storageSettings.readLanguage}`)
    }
    if (state.storageSettings.voice !== "pt-BR-FranciscaNeural") {
      throw new Error(`voice ${state.storageSettings.voice}`)
    }
    cleanup()
  })

  await test("voice menu only lists the reading language", async () => {
    const h = makeContext({ readLanguage: "en" })
    const cleanup = definition.setup(h.context)
    state.selectQueue = ["voice", "en-US-GuyNeural", "done"]

    await command(h.layers, "settings").run()

    const voiceDialog = state.selectCalls.find(
      (call) => call.title === "Reading voice" || call.title === "Voz de lectura",
    )
    if (!voiceDialog) throw new Error("voice dialog missing")
    const values = voiceDialog.options.map((option) => option.value)
    if (values.some((value) => !value.startsWith("en-"))) {
      throw new Error(`non-English voices: ${values.join(",")}`)
    }
    if (state.storageSettings.voice !== "en-US-GuyNeural") {
      throw new Error(`voice ${state.storageSettings.voice}`)
    }
    cleanup()
  })

  await test("translates TUI strings into English and Portuguese", async () => {
    const { tuiTranslate } = mocks["./tui/i18n.js"]
    if (tuiTranslate("es", "Lectura detenida.") !== "Lectura detenida.") throw new Error("es passthrough")
    if (tuiTranslate("en", "Lectura detenida.") !== "Reading stopped.") throw new Error("en missing")
    if (tuiTranslate("pt", "Lectura detenida.") !== "Leitura interrompida.") throw new Error("pt missing")
    if (tuiTranslate("en", "Error: {error}", { error: "x" }) !== "Error: x") throw new Error("params")
    if (tuiTranslate("ru", "Lectura detenida.") !== "Чтение остановлено.") throw new Error("ru missing")
    if (tuiTranslate("zh", "Lectura detenida.") !== "朗读已停止。") throw new Error("zh missing")
    if (tuiTranslate("fr", "Lectura detenida.") !== "Lecture arrêtée.") throw new Error("fr missing")
    if (tuiTranslate("ru-RU", "Lectura detenida.") !== "Чтение остановлено.") throw new Error("regional tag")
  })

  await test("falls back to the system voice when Edge playback fails", async () => {
    const h = makeContext()
    h.setMessages({
      data: [{ type: "assistant", content: [{ type: "text", text: "Texto de respaldo." }] }],
      cursor: {},
    })
    state.playerMode = "fail"
    const cleanup = definition.setup(h.context)
    await command(h.layers, "read").run()

    if (state.sapiCalls.length !== 1) throw new Error(`sapi calls ${state.sapiCalls.length}`)
    if (!state.sapiCalls[0].text.includes("Texto de respaldo")) throw new Error("wrong fallback text")
    if (!h.toasts.some((toast) => toast.variant === "warning" && toast.message.includes("voz del sistema"))) {
      throw new Error("missing fallback toast")
    }
    cleanup()
  })

  await test("cleanup stops active playback", async () => {
    const h = makeContext()
    h.setMessages({
      data: [{ type: "assistant", content: [{ type: "text", text: "Otra frase." }] }],
      cursor: {},
    })
    state.playerMode = "pending"
    const cleanup = definition.setup(h.context)
    const first = command(h.layers, "read").run()
    await tick()

    cleanup()
    if (!state.playerCalls[0].stopped) throw new Error("playback was not stopped")
    state.pendingResolve?.(false)
    await first
  })

  if (failures > 0) process.exit(1)
}

run()
