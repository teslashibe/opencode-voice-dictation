#!/usr/bin/env node
const { readFileSync } = require("node:fs")
const { join } = require("node:path")

const root = join(__dirname, "..")
const guiDir = join(root, "gui")

// ---- Tiny CommonJS loader for gui/*.js (the package is "type": "module") ----

function loadGui() {
  const cache = new Map()

  function loadFile(file) {
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} }
    cache.set(file, module)
    const source = readFileSync(file, "utf8")
    new Function("exports", "module", "require", source)(module.exports, module, (spec) => {
      if (spec === "@opencode/plugin") return fakePlugin
      if (spec === "@opencode/ui") return fakeUi
      if (spec.startsWith(".")) {
        const path = join(guiDir, spec.endsWith(".js") ? spec : `${spec}.js`)
        return loadFile(path)
      }
      return require(spec)
    })
    return module.exports
  }

  return loadFile
}

// ---- Fake signals, stores and host services ----

function makeSignal() {
  const listeners = new Set()
  let version = 0
  return {
    Connect(callback) {
      listeners.add(callback)
      return {
        Connected: true,
        Disconnect() {
          listeners.delete(callback)
        },
      }
    },
    Once(callback) {
      const connection = this.Connect((...args) => {
        connection.Disconnect()
        callback(...args)
      })
      return connection
    },
    Wait() {
      return new Promise((resolve) => this.Once((...args) => resolve(args.length <= 1 ? args[0] : args)))
    },
    Fire(...args) {
      version++
      for (const callback of [...listeners]) callback(...args)
    },
    Version() {
      return version
    },
  }
}

function makeEditor(initial) {
  const Changed = makeSignal()
  let text = initial || ""
  let version = 0
  return {
    Text: () => text,
    SetText(value) {
      text = String(value)
      version++
      Changed.Fire(text)
    },
    Version: () => version,
    Changed,
    Insert(value) {
      this.SetText(text + value)
    },
  }
}

const fakeUi = {}
for (const name of [
  "box",
  "row",
  "col",
  "frame",
  "spacer",
  "divider",
  "text",
  "icon",
  "button",
  "iconButton",
  "switch",
  "checkbox",
  "radio",
  "field",
  "select",
  "segmented",
  "loader",
  "pill",
  "settingsRow",
  "settingsList",
  "dialogHeader",
  "tooltip",
]) {
  fakeUi[name] = (props, children) => ({
    type: name,
    props: props || {},
    children: Array.isArray(children) ? children : children === undefined ? [] : [children],
  })
}

const fakePlugin = {
  defineWindow(setup) {
    return { kind: "window", setup }
  },
  defineApp(setup) {
    return { kind: "app", setup }
  },
}

function findRow(node, id) {
  if (!node || typeof node !== "object") return undefined
  if (node.type === "settingsRow" && node.props.id === id) return node
  for (const child of node.children || []) {
    const found = findRow(child, id)
    if (found) return found
  }
  return undefined
}

function collectRows(node, output = []) {
  if (!node || typeof node !== "object") return output
  if (node.type === "settingsRow") output.push(node)
  for (const child of node.children || []) collectRows(child, output)
  return output
}

const liveReady = {
  available: true,
  server: true,
  model: true,
  binaryPath: "/usr/local/bin/whisper-server",
  modelPath: "/models/ggml-base.bin",
  error: "",
}

function makeHost(options = {}) {
  const calls = { rpc: [], toasts: [], prompts: [], process: [], composer: {}, audio: {}, openedSettings: [] }
  const services = {}
  const disposers = []

  const toast = {
    Show(spec) {
      calls.toasts.push(spec)
      return { Dismiss() {}, Update() {} }
    },
  }
  services.Toast = toast

  const created = new Map()
  services.Store = {
    Value(name, defaultValue) {
      if (created.has(name)) return created.get(name)
      let value = { ...defaultValue, ...((options.stores && options.stores[name]) || {}) }
      const Changed = makeSignal()
      let version = 0
      const raw = {
        Get: () => value,
        Set(next) {
          value = next
          version++
          Changed.Fire(next)
        },
        Version: () => version,
        Changed,
      }
      created.set(name, raw)
      return raw
    },
  }

  services.Server = {
    EncodeUri: (text) => encodeURIComponent(text),
    async RequestAsync(method, path, body) {
      calls.rpc.push({ kind: "http", method, path, body })
      if (options.request) return options.request(method, path, body)
      return {
        ok: true,
        json: {
          data: [{ type: "assistant", content: [{ type: "text", text: "Hola desde el asistente." }] }],
        },
      }
    },
    async RpcAsync(rpcId, method, input, scope) {
      calls.rpc.push({ kind: "rpc", rpcId, method, input, scope })
      if (options.rpc && options.rpc[method]) {
        const custom = await options.rpc[method](input)
        return custom && custom.ok === false ? custom : { ok: true, json: { output: custom } }
      }
      let output
      switch (method) {
        case "capabilities":
          output = { platform: "win32", engines: ["windows", "system", "whisper", "whispercpp", "live"] }
          break
        case "uiSettings":
          output = { locale: "auto" }
          break
        case "speechLanguages":
          output = [{ code: "es", native: "Español", english: "Spanish" }]
          break
        case "edgeVoices":
          output = [{ id: "es-ES-ElviraNeural", label: "Elvira", locale: "es-ES" }]
          break
        case "edgeSpeak":
          output = Buffer.from("mp3-bytes").toString("base64")
          break
        case "whisperCppModels":
          output = []
          break
        case "whisperCppStatus":
          output = { installed: false, ready: false, model: "base-q5_1", error: "", ffmpeg: false, ffmpegVersion: "", ffmpegPath: "" }
          break
        case "liveStatus":
          output = liveReady
          break
        case "whisperCppInstallProgress":
          output = { active: false, received: 0, total: 0, file: "", error: "" }
          break
        case "whisperCppTranscribe":
          output = { text: "hola desde whispercpp", language: "es" }
          break
        case "liveTranscribe":
          output = { text: "hola desde la transcripción en vivo", language: "es" }
          break
        case "whisperTranscribe":
          output = { text: "hola desde whisperx", language: "es" }
          break
        case "setUiLocale":
          output = { locale: input.locale }
          break
        default:
          output = {}
      }
      return { ok: true, json: { output } }
    },
  }

  services.Dialog = {
    async PromptAsync(spec) {
      calls.prompts.push(spec)
      return options.promptValue === undefined ? "nuevo termino" : options.promptValue
    },
    Open() {},
    Close() {},
    IsOpen: () => false,
  }

  let composerText = options.composerText || ""
  let ghostText = ""
  services.Composer = {
    Text: () => composerText,
    SetText(value) {
      composerText = value
      calls.composer.setText = value
    },
    InsertText(value) {
      composerText += value
      calls.composer.inserted = (calls.composer.inserted || "") + value
    },
    SetGhostText(value) {
      ghostText = value || ""
      calls.composer.ghost = ghostText
    },
    ClearGhostText() {
      ghostText = ""
      calls.composer.ghost = ""
    },
    Submitted: makeSignal(),
    Delivery: () => options.delivery || "send",
    Focused: () => true,
    Composing: () => false,
    Picker: () => null,
    Focus() {
      calls.composer.focus = (calls.composer.focus || 0) + 1
    },
    Active: () => true,
    Directory: () => "C:\\proj",
  }

  const session = { id: "ses_1", serverId: "local", directory: "C:\\proj" }
  services.Sessions = {
    Routed: () => (options.noSession ? null : session),
    List: () => [session, { id: "ses_2", serverId: "local", directory: "C:\\other" }],
    Changed: makeSignal(),
    RoutedChanged: makeSignal(),
  }

  services.Layout = {
    OpenSettings(pageId) {
      calls.openedSettings.push(pageId)
    },
  }

  services.App = {
    Platform: options.platform || "windows",
    Version: "2.6.1",
    Locale: () => options.locale || "es",
    LocaleChanged: makeSignal(),
  }

  const levelSignal = makeSignal()
  services.Audio = {
    async VoicesAsync() {
      calls.audio.voices = (calls.audio.voices || 0) + 1
      return options.systemVoices || [{ id: "voice-es", name: "Voz ES", locale: "es-ES" }]
    },
    async PlayBytesAsync(bytes, mime) {
      calls.audio.playBytes = calls.audio.playBytes || []
      calls.audio.playBytes.push({ bytes, mime })
      if (options.playBytes) return options.playBytes(bytes, mime)
      return true
    },
    async SpeakAsync(text, opts) {
      calls.audio.speak = calls.audio.speak || []
      calls.audio.speak.push({ text, opts })
      if (options.speak) return options.speak(text, opts)
      return true
    },
    StopSpeaking() {
      calls.audio.stopSpeaking = (calls.audio.stopSpeaking || 0) + 1
    },
    Stop() {
      calls.audio.stop = (calls.audio.stop || 0) + 1
    },
    Pause() {
      calls.audio.pause = (calls.audio.pause || 0) + 1
    },
    Resume() {
      calls.audio.resume = (calls.audio.resume || 0) + 1
    },
    async ListInputDevicesAsync() {
      if (options.listDevices) return options.listDevices()
      return options.microphones || [{ id: "mic-1", name: "Micrófono USB", isDefault: true }]
    },
    async StartCaptureAsync(spec) {
      calls.audio.startCapture = calls.audio.startCapture || []
      calls.audio.startCapture.push(spec)
      if (options.startCapture) return options.startCapture(spec, levelSignal)
      const signal = makeSignal()
      return {
        StopAsync: async () => options.recordedBytes || Buffer.from("RIFF-fake-wav"),
        Cancel() {
          calls.audio.cancelled = (calls.audio.cancelled || 0) + 1
        },
        Recording: () => true,
        Level: signal,
      }
    },
  }

  services.Process = {
    async RunAsync(spec) {
      calls.process.push({ kind: "run", ...spec })
      if (options.processRun) return options.processRun(spec)
      const script = decodeEncodedCommand(spec)
      if (script.includes("diagnose")) {
        return {
          ok: true,
          code: 0,
          stdout: JSON.stringify({ type: "diagnose", locales: ["es-ES", "en-US"], microphone: true, selected: "es-ES", error: "" }),
          stderr: "",
        }
      }
      return { ok: true, code: 0, stdout: "", stderr: "" }
    },
    Spawn(spec) {
      calls.process.push({ kind: "spawn", ...spec })
      const Output = makeSignal()
      const OutputBytes = makeSignal()
      const Exited = makeSignal()
      const handle = {
        Id: 42,
        Running: () => true,
        Kill() {
          handle.killed = true
          Exited.Fire({ code: 1, killed: true, timedOut: false })
        },
        Write: () => true,
        WaitAsync: () => Promise.resolve({ code: 0, killed: false, timedOut: false }),
        Output,
        OutputBytes,
        Exited,
      }
      if (options.onSpawn) options.onSpawn(handle, spec)
      return handle
    },
  }

  services.Timeline = {
    Turns: () => options.turns || [{ id: "t1", role: "assistant", text: "Resumen del asistente." }],
  }

  const disposersSignal = makeSignal()
  let editorIndex = 0
  const editors = []

  const ctx = {
    id: "voice-dictation",
    options: {},
    CreateSignal: () => makeSignal(),
    CreateEditor(initial) {
      const editor = makeEditor(initial)
      editor._index = editorIndex++
      editors.push(editor)
      return editor
    },
    GetService(name) {
      if (!services[name]) throw new Error(`missing service ${name}`)
      return services[name]
    },
    AddComposerPill(spec) {
      const contribution = { spec, Withdraw() {}, Refresh() {} }
      calls.pills = calls.pills || []
      calls.pills.push(contribution)
      return contribution
    },
    AddCommand(spec) {
      const contribution = { spec, Withdraw() {}, Refresh() {} }
      calls.commands = calls.commands || []
      calls.commands.push(contribution)
      return contribution
    },
    AddSettingsPage(spec) {
      const contribution = { spec, Withdraw() {}, Refresh() {} }
      calls.settingsPage = contribution
      return contribution
    },
    Disposing: disposersSignal,
  }

  return { ctx, calls, services, editors, levelSignal, disposersSignal, session, stores: created }
}

function decodeEncodedCommand(spec) {
  const args = spec.args || []
  const index = args.indexOf("-EncodedCommand")
  if (index < 0) return ""
  return Buffer.from(args[index + 1] || "", "base64").toString("utf16le")
}

const flush = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
}

const pill = (host, id) => host.calls.pills.find(entry => entry.spec.id === id).spec
const command = (host, id) => host.calls.commands.find(entry => entry.spec.id === id).spec
const callsOf = (host, method) => host.calls.rpc.filter(call => call.method === method)

// ---- Test runner ----

let failures = 0
async function test(name, fn) {
  try {
    await fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`FAIL - ${name}: ${error.stack || error.message}`)
    failures++
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || "assertion failed")
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message || "not equal"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

const view = {
  Memo: (key, version, build) => build(),
  Handler: (fn) => fn,
}

const fakeTask = {
  delay() {
    return { cancel() {} }
  },
  wait: () => Promise.resolve(0.5),
  spawn: (fn, ...args) => {
    void fn(...args)
    return { cancel() {} }
  },
  cancel() {},
}
globalThis.task = fakeTask

async function boot(options) {
  const host = makeHost(options)
  const loadFile = loadGui()
  const entry = loadFile(join(guiDir, "init.js"))
  assertEqual(entry.kind, "window", "defineWindow result")
  entry.setup(host.ctx)
  await flush()
  return host
}

async function main() {
  await test("package exports the Psychoscript GUI manifest", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
    assertEqual(pkg.exports["./gui-experimental"], "./gui/plugin.toml")
    assert(pkg.files.includes("gui"), "files includes gui")
    assert(/2\.6\./.test(pkg.dependencies["@opencode/plugin"]), "plugin dependency targets 2.6")
    const toml = readFileSync(join(guiDir, "plugin.toml"), "utf8")
    assert(toml.includes('id = "voice-dictation"'), "manifest id")
    assert(toml.includes('contract = '), "manifest contract")
    for (const capability of ["process", "microphone", "server-write"]) {
      assert(toml.includes(`"${capability}"`), `manifest capability ${capability}`)
    }
  })

  await test("catalogs have all six languages with the same keys", () => {
    const loadFile = loadGui()
    const catalogs = loadFile(join(guiDir, "catalogs.js"))
    const base = Object.keys(catalogs.en).sort()
    assert(base.length > 100, "english catalog size")
    for (const locale of ["es", "pt", "ru", "zh", "fr"]) {
      const keys = Object.keys(catalogs[locale]).sort()
      assertEqual(keys.length, base.length, `${locale} key count`)
      for (const key of base) assert(key in catalogs[locale], `${locale} missing ${key}`)
    }
    const { translate } = loadFile(join(guiDir, "i18n.js"))
    assertEqual(translate("es", "settings.microphone.level", { level: 42 }), "Nivel de entrada: 42 %")
    assertEqual(translate("xx", "pill.idle"), "Dictate")
  })

  await test("window half registers pills, commands and the settings page", async () => {
    const host = await boot()
    assertEqual(host.calls.pills.length, 4, "pills")
    assertEqual(host.calls.pills.map((entry) => entry.spec.id).join(","), "dictate,send,read,terms", "pill registration order")
    assertEqual(host.calls.pills.map((entry) => entry.spec.order).join(","), "0,1,2,3", "pill order")
    assertEqual(host.calls.pills.find(entry => entry.spec.id === "send").spec.show(), null)
    assertEqual(host.calls.commands.length, 7, "commands")
    assert(host.calls.settingsPage && host.calls.settingsPage.spec.id === "voice-dictation", "settings page")
    const commandIds = host.calls.commands.map((entry) => entry.spec.id)
    assert(commandIds.includes("toggle") && commandIds.includes("read") && commandIds.includes("configure"), "command ids")
    const bind = host.calls.commands.find((entry) => entry.spec.id === "toggle").spec.bind
    assertEqual(bind, "mod+shift+m")
    host.calls.commands.find((entry) => entry.spec.id === "configure").spec.run()
    assertEqual(host.calls.openedSettings[0], "voice-dictation")
  })

  await test("pills show translated labels and toggle Win+H", async () => {
    let host = await boot({ processRun: null })
    const pill = (id) => host.calls.pills.find((entry) => entry.spec.id === id).spec
    assertEqual(pill("dictate").show().label, "Dictar")
    assertEqual(pill("read").show().label, "Leer")
    assertEqual(pill("terms").show({ sessionId: "ses_1", directory: "C:\\proj" }), null)

    pill("dictate").run()
    await flush()
    assertEqual(host.calls.process.length, 1, "process run")
    assert(host.calls.process[0].program === "powershell.exe", "powershell")
    assert(decodeEncodedCommand(host.calls.process[0]).includes("WinH"), "Win+H script")
    assertEqual(pill("dictate").show().label, "Dictando…")
    assert(host.calls.composer.focus > 0, "focus composer")
  })

  await test("read pill reads the last assistant message with Edge audio", async () => {
    let resolvePlay
    const host = await boot({
      playBytes: () =>
        new Promise((resolve) => {
          resolvePlay = resolve
        }),
    })
    const pill = (id) => host.calls.pills.find((entry) => entry.spec.id === id).spec
    pill("read").run()
    await flush(10)
    assert(host.calls.rpc.some((call) => call.kind === "http" && call.path.includes("/api/session/ses_1/message?type=assistant&order=desc&limit=1")), "message list call")
    assert(host.calls.rpc.some((call) => call.kind === "rpc" && call.rpcId === "voice-dictation.voice" && call.method === "edgeSpeak"), "edgeSpeak call")
    assertEqual(host.calls.audio.playBytes.length, 1)
    assertEqual(host.calls.audio.playBytes[0].mime, "audio/mpeg")
    assertEqual(Buffer.from(host.calls.audio.playBytes[0].bytes).toString(), "mp3-bytes")
    const speaking = pill("read").show()
    assertEqual(speaking.label, "Leyendo…")
    assert(speaking.rows && speaking.rows.some((row) => row.id === "pause"), "pause row")
    speaking.rows.find((row) => row.id === "pause").run()
    assert(host.calls.audio.pause >= 1, "paused audio")
    assertEqual(pill("read").show().label, "Pausado")
    resolvePlay(true)
    await flush(10)
    assertEqual(pill("read").show().label, "Leer")
  })

  await test("system voices read with Audio.SpeakAsync", async () => {
    const host = await boot()
    const read = host.calls.commands.find((entry) => entry.spec.id === "read").spec
    // Switch the engine to system through the settings page select.
    host.calls.settingsPage.spec.render(view)
    await flush()
    const engineRow = findRow(host.calls.settingsPage.spec.render(view), "tts-engine")
    engineRow.children.length // keep reference
    const tree = host.calls.settingsPage.spec.render(view)
    const ttsRow = findRow(tree, "tts-engine")
    ttsRow.children[0].props.onChange({ value: "system" })
    await flush(10)
    read.run()
    await flush(12)
    assert(host.calls.audio.speak && host.calls.audio.speak.length === 1, "SpeakAsync called")
    assertEqual(host.calls.audio.speak[0].text, "Hola desde el asistente.")
    assertEqual(host.calls.audio.speak[0].opts.voice, "voice-es")
  })

  await test("settings page renders rows, loads data and switches engines", async () => {
    const host = await boot()
    const spec = host.calls.settingsPage.spec
    assertEqual(spec.title, "Dictado por voz")
    let tree = spec.render(view)
    await flush(10)
    tree = spec.render(view)
    const rows = collectRows(tree).map((row) => row.props.id)
    for (const id of ["ui-locale", "microphone", "microphone-level", "engine", "winh", "tts-engine", "tts-language", "voice", "rate", "skip-code", "preview", "test"]) {
      assert(rows.includes(id), `missing row ${id}`)
    }
    const micRow = findRow(tree, "microphone")
    const micSelect = micRow.children[0].children[0]
    assert(micSelect.props.options.some((option) => option.value === "mic-1"), "microphone loaded")

    const engineRow = findRow(tree, "engine")
    engineRow.children[0].props.onChange({ value: "whispercpp" })
    await flush(10)
    tree = spec.render(view)
    const whisperRows = collectRows(tree).map((row) => row.props.id)
    for (const id of ["whispercpp-model", "whispercpp-language", "whispercpp-threads", "whispercpp-ffmpeg", "whispercpp-install", "whispercpp-test"]) {
      assert(whisperRows.includes(id), `missing whispercpp row ${id}`)
    }
    const termsPill = host.calls.pills.find((entry) => entry.spec.id === "terms").spec
    const termsView = termsPill.show({ sessionId: "ses_1", directory: "C:\\proj" })
    assert(termsView && termsView.label === "Términos", "terms pill visible for whispercpp")
    assert(typeof termsPill.renderMenu === "function", "terms pill exposes renderMenu")
    assert(typeof termsPill.run !== "function" || termsPill.renderMenu, "terms pill click opens menu")
    const termsMenu = termsPill.renderMenu(view, { sessionId: "ses_1", directory: "C:\\proj" })
    assert(termsMenu && termsMenu.children.length === 2, "terms menu has global and project options")
    termsMenu.children[0].props.onPress()
    await flush(5)
    assertEqual(host.calls.prompts.length, 1)
    assertEqual(host.calls.prompts[0].initial, "")
    termsMenu.children[1].props.onPress()
    await flush(5)
    assertEqual(host.calls.prompts.length, 2)
    assertEqual(host.calls.prompts[1].initial, "")

    engineRow.children[0].props.onChange({ value: "system" })
    await flush(10)
    tree = spec.render(view)
    const systemRows = collectRows(tree).map((row) => row.props.id)
    for (const id of ["language", "confidence", "space", "focus", "terms-global", "terms-project", "terms-project-value"]) {
      assert(systemRows.includes(id), `missing system row ${id}`)
    }
  })

  await test("local whisper.cpp dictation records WAV and inserts text", async () => {
    const host = await boot()
    const spec = host.calls.settingsPage.spec
    let tree = spec.render(view)
    await flush(10)
    tree = spec.render(view)
    findRow(tree, "engine").children[0].props.onChange({ value: "whispercpp" })
    await flush(10)

    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    dictate.run()
    await flush(10)
    assertEqual(host.calls.audio.startCapture.length, 1)
    assertEqual(host.calls.audio.startCapture[0].format, "wav")
    assertEqual(dictate.show().label, "Grabando…")
    dictate.run()
    await flush(15)
    const call = host.calls.rpc.find((entry) => entry.kind === "rpc" && entry.method === "whisperCppTranscribe")
    assert(call, "whisperCppTranscribe called")
    assertEqual(call.input.mime, "audio/wav")
    assertEqual(call.input.audio, Buffer.from("RIFF-fake-wav").toString("base64"))
    assertEqual(host.calls.composer.inserted, "hola desde whispercpp")
    assertEqual(dictate.show().label, "Dictar")
  })

  await test("live transcription on Desktop uses batch transcription", async () => {
    const host = await boot()
    const spec = host.calls.settingsPage.spec
    let tree = spec.render(view)
    await flush(10)
    tree = spec.render(view)
    const engineSelect = findRow(tree, "engine").children[0]
    assertEqual(engineSelect.props.value, "windows", "engine select shows the saved mode")
    assert(engineSelect.props.options.some((option) => option.value === "live" && option.label === "Transcripción en vivo (Whisper, local)"), "live engine option")
    engineSelect.props.onChange({ value: "live" })
    await flush(10)
    tree = spec.render(view)
    const liveRows = collectRows(tree).map((row) => row.props.id)
    for (const id of ["live-language", "live-status"]) {
      assert(liveRows.includes(id), `missing live row ${id}`)
    }
    for (const id of ["live-streaming", "live-model", "live-chunk", "live-install", "live-test", "live-ffmpeg"]) {
      assert(!liveRows.includes(id), `unexpected row ${id}`)
    }

    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    assertEqual(dictate.show().title, "Dictar con transcripción en vivo")
    dictate.run()
    await flush(10)
    dictate.run()
    await flush(15)
    const call = host.calls.rpc.find((entry) => entry.kind === "rpc" && entry.method === "liveTranscribe")
    assert(call, "liveTranscribe called")
    assertEqual(call.input.mime, "audio/wav")
    assertEqual(call.input.language, "es")
    assert(!("model" in call.input) && !("chunkMs" in call.input), "no model or chunk size")
    assert(!host.calls.rpc.some((entry) => entry.method === "liveCaptureStart"), "no streaming capture")
    assertEqual(host.calls.composer.inserted, "hola desde la transcripción en vivo")
  })

  await test("System.Speech dictation parses PowerShell JSON events", async () => {
    const spawnedHandles = []
    const host = await boot({
      onSpawn(handle) {
        spawnedHandles.push(handle)
      },
    })
    const spawnedHandle = () => spawnedHandles[0]
    const spec = host.calls.settingsPage.spec
    let tree = spec.render(view)
    await flush(10)
    tree = spec.render(view)
    findRow(tree, "engine").children[0].props.onChange({ value: "system" })
    await flush(10)

    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    dictate.run()
    await flush(5)
    assert(spawnedHandle(), "powershell spawned")
    const spawnCall = host.calls.process.find((entry) => entry.kind === "spawn")
    const script = decodeEncodedCommand(spawnCall)
    assert(script.includes("$Culture = ") && script.includes("System.Speech"), "dictation script")
    spawnedHandle().Output.Fire("stdout", '{"type":"ready","locale":"es-ES","requested":"es-ES"}\n')
    assertEqual(dictate.show().label, "Escuchando…")
    spawnedHandle().Output.Fire("stdout", '{"type":"final","text":"hola mundo","confidence":0.9,"locale":"es-ES"}\n')
    assertEqual(host.calls.composer.inserted, "hola mundo")
    spawnedHandle().Output.Fire("stdout", '{"type":"error","code":"NO_RECOGNIZERS","detail":"","available":[]}\n')
    assertEqual(dictate.show().label, "Reintentar dictado")
    assert(host.calls.toasts.some((toast) => toast.variant === "error"), "error toast")
    dictate.run()
    await flush(5)
    assert(spawnedHandle().killed, "old process killed on restart")
    assertEqual(spawnedHandles.length, 2, "new process spawned")
  })

  await test("Windows language pack test and microphone test use host services", async () => {
    const host = await boot()
    const spec = host.calls.settingsPage.spec
    let tree = spec.render(view)
    await flush(10)
    tree = spec.render(view)
    const testButton = findRow(tree, "test").children[0]
    testButton.props.onPress()
    await flush(10)
    assert(host.calls.toasts.some((toast) => toast.variant === "success" && String(toast.description).includes("es-ES")), "diagnose toast")

    const micButton = findRow(tree, "microphone-level").children[0]
    micButton.props.onPress()
    await flush(10)
    assert(host.calls.audio.startCapture.some((call) => call.maxSeconds === 10), "mic level capture")
  })

  await test("non-Windows platforms hide Windows-only engines", async () => {
    const host = await boot({ platform: "macos", rpc: { capabilities: () => ({ platform: "macos", engines: ["live"] }) } })
    const spec = host.calls.settingsPage.spec
    let tree = spec.render(view)
    await flush(10)
    tree = spec.render(view)
    const rows = collectRows(tree).map((row) => row.props.id)
    assert(!rows.includes("winh"), "no winh row")
    assert(!rows.includes("test"), "no Windows speech test section")
    assert(rows.includes("live-streaming") && rows.includes("live-status"), "live rows on macOS")
    const engineOptions = findRow(tree, "engine").children[0].props.options
    assertEqual(engineOptions.length, 1, "only the live engine on macOS")
    assertEqual(engineOptions[0].value, "live")
    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    assertEqual(dictate.show().icon, "mic")
  })

  await test("a saved legacy engine mode migrates to live transcription", async () => {
    const host = await boot({
      platform: "macos",
      stores: { engine: { mode: "nemotron" } },
      rpc: { capabilities: () => ({ platform: "macos", engines: ["live"] }) },
    })
    await flush(10)
    assertEqual(host.stores.get("engine").Get().mode, "live", "persisted mode rewritten")
    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    assertEqual(dictate.show().title, "Dictar con transcripción en vivo")
    assertEqual(dictate.show().icon, "mic")
    const tree = host.calls.settingsPage.spec.render(view)
    assertEqual(findRow(tree, "engine").children[0].props.value, "live", "engine select shows live")
    assert(findRow(tree, "live-status"), "live status row rendered")
    assertEqual(callsOf(host, "speechLanguages").pop().input.engine, "live")
    assertEqual(pill(host, "terms").show({ sessionId: "ses_1", directory: "C:\\proj" }), null, "no glossary for live")
  })

  let pollGate = () => Promise.resolve()
  const streamingBoot = (extra = {}) =>
    boot({
      platform: "macos",
      ...extra,
      rpc: {
        capabilities: () => ({ platform: "macos", engines: ["live"] }),
        liveCaptureStart: async () => ({ id: "stream-1" }),
        liveCapturePoll: async () => {
          await pollGate()
          return { committed: "hola", tentative: "mundo", error: "" }
        },
        liveStop: async () => ({ text: "hola mundo" }),
        ...(extra.rpc || {}),
      },
    })

  await test("live streaming on macOS writes live text and ghost text", async () => {
    let releasePoll
    pollGate = () => new Promise((resolve) => (releasePoll = resolve))
    const host = await streamingBoot()
    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    dictate.run()
    await flush(15)
    const startCall = host.calls.rpc.find((entry) => entry.kind === "rpc" && entry.method === "liveCaptureStart")
    assert(startCall, "liveCaptureStart called")
    assertEqual(startCall.input.device, "", "use the system default at capture time")
    assertEqual(startCall.input.language, "es", "app locale resolves the automatic language")
    assert(!("model" in startCall.input) && !("chunkMs" in startCall.input), "no model or chunk size")
    assertEqual(dictate.show().label, "Escuchando…")
    const rows = dictate.show().rows || []
    assert(rows.some((row) => row.id === "send"), "send row while streaming")

    releasePoll()
    pollGate = () => new Promise(() => {})
    await flush(15)
    const poll = host.calls.rpc.find((entry) => entry.kind === "rpc" && entry.method === "liveCapturePoll")
    assert(poll, "liveCapturePoll called")
    assertEqual(poll.input.id, "stream-1")
    assertEqual(host.services.Composer.Text(), "hola", "committed text in composer")
    assertEqual(host.calls.composer.ghost, "mundo", "tentative ghost text")

    dictate.run()
    await flush(15)
    assert(host.calls.rpc.some((entry) => entry.method === "liveStop"), "liveStop called")
    assertEqual(host.services.Composer.Text(), "hola mundo", "final text in composer")
    assertEqual(host.calls.composer.ghost, "", "ghost cleared")
    assertEqual(dictate.show().label, "Dictar")
  })

  await test("an unavailable live engine shows the status error instead of starting", async () => {
    for (const status of [
      { ...liveReady, available: false, error: "whisper-server binary not found at /usr/local/bin/whisper-server" },
      { ...liveReady, available: false, error: "" },
    ]) {
      pollGate = () => new Promise(() => {})
      const host = await streamingBoot({ rpc: { liveStatus: async () => status } })
      const checksBefore = callsOf(host, "liveStatus").length
      const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
      dictate.run()
      await flush(20)
      assertEqual(callsOf(host, "liveStatus").length, checksBefore + 1, "status checked once before capture")
      assertEqual(callsOf(host, "liveCaptureStart").length, 0, "no capture started")
      assertEqual(host.calls.audio.startCapture, undefined, "no host capture either")
      assertEqual(dictate.show().label, "Dictar")
      const toast = host.calls.toasts.find((entry) => entry.variant === "error")
      assert(toast, "error toast")
      assertEqual(
        toast.description,
        `El dictado en vivo falló. ${status.error || "La transcripción en vivo no está disponible. Abre Ajustes → Dictado por voz y comprueba su estado."}`,
      )
    }
  })

  await test("the live status row shows server and model paths and refreshes on check", async () => {
    const host = await streamingBoot()
    const spec = host.calls.settingsPage.spec
    let tree = spec.render(view)
    await flush(15)
    tree = spec.render(view)
    const row = findRow(tree, "live-status")
    assert(row, "live status row")
    assertEqual(row.props.title, "Estado de la transcripción en vivo")
    assertEqual(
      row.props.description,
      "Listo: whisper-server encontrado en /usr/local/bin/whisper-server, modelo ggml-base.bin en /models/ggml-base.bin",
    )
    const checksBefore = callsOf(host, "liveStatus").length
    assert(checksBefore >= 1, "status loaded with the page")

    const missing = { ...liveReady, available: false, binaryPath: "", modelPath: "", error: "whisper-server model missing at /models/ggml-base.bin. Run: whisper-server --model ..." }
    row.children[0].props.onPress()
    await flush(15)
    assertEqual(callsOf(host, "liveStatus").length, checksBefore + 1, "check calls liveStatus")
    const refreshed = findRow(spec.render(view), "live-status")
    assertEqual(refreshed.props.description, "Listo: whisper-server encontrado en /usr/local/bin/whisper-server, modelo ggml-base.bin en /models/ggml-base.bin")
    assert(host.calls.toasts.some((entry) => entry.variant === "success" && entry.description === "Transcripción en vivo lista: ggml-base.bin"), "ready toast")
    assert(!findRow(spec.render(view), "live-model") && !findRow(spec.render(view), "live-chunk"), "no model or chunk controls")

    const unavailable = await streamingBoot({ rpc: { liveStatus: async () => missing } })
    unavailable.calls.settingsPage.spec.render(view)
    await flush(15)
    const missingRow = findRow(unavailable.calls.settingsPage.spec.render(view), "live-status")
    assertEqual(missingRow.props.description, missing.error, "install hint from the status error")
    missingRow.children[0].props.onPress()
    await flush(15)
    assert(unavailable.calls.toasts.some((entry) => entry.variant === "error" && entry.description === missing.error), "missing toast carries the hint")

    const failed = await streamingBoot({ rpc: { liveStatus: async () => ({ ok: false, error: "offline" }) } })
    failed.calls.settingsPage.spec.render(view)
    await flush(15)
    const failedRow = findRow(failed.calls.settingsPage.spec.render(view), "live-status")
    assertEqual(failedRow.props.description, "Aún no se ha comprobado. Pulsa Comprobar para buscar whisper-server y el modelo.", "no status after a failed call")
    failedRow.children[0].props.onPress()
    await flush(15)
    assert(failed.calls.toasts.some((entry) => entry.variant === "error" && entry.description === "La transcripción en vivo no está lista: offline"), "rpc error toast")
  })

  await test("the live language picker feeds capture and batch transcription", async () => {
    const host = await streamingBoot({
      rpc: { speechLanguages: () => [{ code: "ru", native: "Русский", english: "Russian" }] },
    })
    const spec = host.calls.settingsPage.spec
    spec.render(view)
    await flush(15)
    const row = findRow(spec.render(view), "live-language")
    const select = row.children[0]
    assertEqual(row.props.title, "Idioma")
    assert(select.props.options.some((option) => option.value === "ru"), "server language list in the picker")
    assertEqual(select.props.value, "auto")
    pollGate = () => new Promise(() => {})
    pill(host, "dictate").run()
    await flush(20)
    assertEqual(callsOf(host, "liveCaptureStart")[0].input.language, "es", "automatic uses the app locale")
    command(host, "cancel").run()
    select.props.onChange({ value: "ru" })
    await flush(10)
    assertEqual(host.stores.get("live").Get().language, "ru")
    pill(host, "dictate").run()
    await flush(20)
    assertEqual(callsOf(host, "liveCaptureStart")[1].input.language, "ru", "chosen language reaches capture")
    command(host, "cancel").run()
  })

  await test("Send stops streaming, finalizes and submits one prompt", async () => {
    let releasePoll
    pollGate = () => new Promise((resolve) => (releasePoll = resolve))
    const host = await streamingBoot()
    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    dictate.run()
    await flush(15)
    releasePoll()
    pollGate = () => new Promise(() => {})
    await flush(15)

    const send = host.calls.commands.find((entry) => entry.spec.id === "send-dictation").spec
    assertEqual(typeof send.enabled, "function", "enter keybind is conditional")
    assertEqual(send.enabled(), true, "enter active while recording")
    send.run()
    await flush(20)
    const post = host.calls.rpc.find((entry) => entry.kind === "http" && entry.method === "POST" && entry.path.includes("/prompt"))
    assert(post, "prompt submitted")
    assertEqual(post.path, "/api/session/ses_1/prompt")
    assertEqual(post.body.text, "hola mundo", "full finalized text sent")
    assertEqual(host.services.Composer.Text(), "", "composer cleared after send")
    assert(host.calls.toasts.some((toast) => toast.variant === "success"), "sent toast")
    assertEqual(send.enabled(), false, "enter inactive when idle")
  })

  await test("submitting while streaming keeps the finalized tail in the composer", async () => {
    let releasePoll
    pollGate = () => new Promise((resolve) => (releasePoll = resolve))
    const host = await streamingBoot()
    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    dictate.run()
    await flush(15)
    releasePoll()
    pollGate = () => new Promise(() => {})
    await flush(15)
    assertEqual(host.services.Composer.Text(), "hola")

    host.services.Composer.Submitted.Fire({ sessionId: "ses_1", mode: "default" })
    await flush(20)
    assertEqual(host.services.Composer.Text(), "mundo", "tail placed back in composer")
    assert(host.calls.toasts.some((toast) => String(toast.description || "").includes("Enter")), "tail toast")
  })

  const readThenDictate = async (options = {}) => {
    let polled = false
    const host = await streamingBoot({
      ...options,
      rpc: {
        ...options.rpc,
        liveCapturePoll: () => {
          if (polled) return new Promise(() => {})
          polled = true
          return { committed: "live words", tentative: "", error: "" }
        },
      },
    })
    pill(host, "read").run()
    await flush(25)
    pill(host, "dictate").run()
    await flush(25)
    return host
  }

  await test("Read finishes, then Dictate streams even if the playback device list is stuck", async () => {
    const host = await readThenDictate({ listDevices: () => new Promise(() => {}) })
    assertEqual(host.calls.audio.playBytes.length, 1)
    assertEqual(host.services.Composer.Text(), "live words")
    assertEqual(callsOf(host, "liveCaptureStart")[0].input.device, "")
    assertEqual(host.calls.audio.stop || 0, 0, "idle playback needs no extra stop")
    command(host, "cancel").run()
  })

  await test("a delayed Read response cannot start speaking over dictation", async () => {
    let reply
    const host = await readThenDictate({ request: () => new Promise(resolve => { reply = resolve }) })
    reply({ ok: true, json: { data: [{ text: "late response" }] } })
    await flush(25)
    assertEqual(callsOf(host, "edgeSpeak").length, 0)
    assertEqual(host.services.Composer.Text(), "live words")
    command(host, "cancel").run()
  })

  await test("switching to Dictate while a voice lookup is pending cancels Read", async () => {
    let voices
    const host = await readThenDictate({ rpc: {
      edgeVoices: () => new Promise(resolve => { voices = resolve }),
    } })
    voices([{ id: "es", locale: "es-ES", label: "Test" }])
    await flush(25)
    assertEqual(callsOf(host, "edgeSpeak").length, 0)
    assertEqual(host.services.Composer.Text(), "live words")
    command(host, "cancel").run()
  })

  await test("interrupting audio starts streaming without a delayed system voice fallback", async () => {
    let complete
    const host = await readThenDictate({ playBytes: () => new Promise(resolve => { complete = resolve }) })
    assertEqual(host.calls.audio.stop, 1)
    complete(false)
    await flush(20)
    assertEqual(host.calls.audio.speak, undefined)
    assertEqual(pill(host, "dictate").show().label, "Escuchando…")
    assertEqual(host.services.Composer.Text(), "live words")
    command(host, "cancel").run()
  })

  await test("an explicitly selected microphone still reaches live capture", async () => {
    const host = await streamingBoot()
    const settings = host.calls.settingsPage.spec
    settings.render(view)
    await flush(15)
    const row = findRow(settings.render(view), "microphone")
    row.children[0].children[0].props.onChange({ value: "mic-1" })
    pollGate = () => new Promise(() => {})
    pill(host, "dictate").run()
    await flush(20)
    assertEqual(callsOf(host, "liveCaptureStart")[0].input.device, "Micrófono USB")
    command(host, "cancel").run()
  })
  const start = async (extra = {}) => {
    pollGate = () => new Promise(() => {})
    const host = await streamingBoot(extra)
    pill(host, "dictate").run()
    await flush(20)
    return host
  }

  await test("a late capture after Cancel is released in the original location", async () => {
    let ready
    const host = await start({ rpc: { liveCaptureStart: () => new Promise(resolve => { ready = resolve }) } })
    assertEqual(pill(host, "dictate").show().label, "Iniciando…")
    command(host, "cancel").run()
    ready({ id: "late" })
    await flush(20)
    const [cancel] = callsOf(host, "liveCancel")
    assertEqual(cancel.input.id, "late")
    assertEqual(cancel.scope.directory, host.session.directory)
    assertEqual(pill(host, "dictate").show().label, "Dictar")
    assertEqual(callsOf(host, "liveCapturePoll").length, 0)
  })

  await test("Send and repeated Enter wait for the same final result and preserve queue mode", async () => {
    let finish
    const host = await start({
      composerText: "draft", delivery: "queue",
      rpc: { liveStop: () => new Promise(resolve => { finish = resolve }) },
    })
    const send = pill(host, "send")
    assertEqual(send.show().label, "Enviar")
    send.run()
    command(host, "send-dictation").run()
    send.run()
    assertEqual(callsOf(host, "liveStop").length, 1)
    assertEqual(callsOf(host, "POST").length, 0)
    finish({ text: "final words" })
    await flush(25)
    const posts = callsOf(host, "POST")
    assertEqual(posts.length, 1)
    assertEqual(posts[0].body.text, "draft final words")
    assertEqual(posts[0].body.delivery, "queue")
    assertEqual(send.show(), null)
  })

  await test("Send uses the finalized words even when Desktop defers composer writes", async () => {
    let first = true
    const host = await start({ composerText: "Please", rpc: {
      liveCapturePoll: () => {
        if (!first) return new Promise(() => {})
        first = false
        return { committed: "check this", tentative: "", error: "" }
      },
      liveStop: () => ({ text: "check this." }),
    } })
    const composer = host.services.Composer
    const pending = []
    const apply = composer.SetText
    composer.SetText = value => pending.push(value)
    pill(host, "send").run()
    await flush(25)
    assertEqual(callsOf(host, "POST")[0].body.text, "Please check this.")
    assertEqual(pending.length, 1)
    pending.forEach(apply)
    assertEqual(composer.Text(), "")
  })

  await test("failed Send restores the final transcript for retry", async () => {
    const host = await start({ composerText: "draft", request: () => ({ ok: false }) })
    pill(host, "send").run()
    await flush(25)
    assertEqual(host.services.Composer.Text(), "draft hola mundo")
    assertEqual(callsOf(host, "POST").length, 1)
  })

  await test("Send in a new draft keeps the complete transcript without creating a session", async () => {
    const host = await start({ noSession: true, composerText: "draft" })
    pill(host, "send").run()
    await flush(25)
    assertEqual(host.services.Composer.Text(), "draft hola mundo")
    assertEqual(callsOf(host, "POST").length, 0)
  })

  await test("Enter defers to the picker, IME and other focused fields", async () => {
    const host = await start()
    const send = command(host, "send-dictation")
    const composer = host.services.Composer
    for (const [name, value] of [["Picker", "agent"], ["Composing", true], ["Focused", false]]) {
      const saved = composer[name]
      composer[name] = () => value
      assert(!send.enabled(), name)
      composer[name] = saved
    }
    assert(send.enabled())
    command(host, "cancel").run()
    assert(!send.enabled())
  })

  await test("an unsuccessful network request preserves a newer draft", async () => {
    let fail
    const host = await start({ request: () => new Promise((_, reject) => { fail = reject }) })
    pill(host, "send").run()
    await flush(20)
    host.services.Composer.SetText("different draft")
    fail(new Error("offline"))
    await flush(20)
    assertEqual(host.services.Composer.Text(), "different draft")
    assertEqual(callsOf(host, "POST").length, 1)
    assert(host.calls.toasts.some(toast => toast.variant === "error"))
  })

  await test("disabling the plugin during capture closes the microphone and ignores later polls", async () => {
    let answer
    const host = await start({ composerText: "draft", rpc: {
      liveCapturePoll: () => new Promise(resolve => { answer = resolve }),
    } })
    host.disposersSignal.Fire()
    answer({ committed: "stale", tentative: "ghost", error: "" })
    await flush(20)
    assertEqual(callsOf(host, "liveCancel").length, 1)
    assertEqual(host.services.Composer.Text(), "draft")
    assertEqual(host.calls.composer.ghost, "")
  })

  await test("native Send clears a stale preview without reinserting punctuation or repeated words", async () => {
    for (const [preview, text, applied, expected] of [
      ["hello there", "Hello there.", true, ""],
      ["hello there", "hello there.", false, ""],
      ["Hello there.", "hello there", false, ""],
      ["Hello, there.", "hello there again.", false, "again."],
      ["hello there", "“Hello there!”", false, ""],
      ["hello there", "hello there .", false, ""],
      ["你好，世界", "你好世界。", false, ""],
      ["hello there", "", false, ""],
      ["hello there", "hello everyone", false, "hello everyone"],
      ["version 12", "version 1.2", false, "version 1.2"],
    ]) {
      let first = true
      const host = await start({ rpc: {
        liveCapturePoll: () => {
          if (!first) return new Promise(() => {})
          first = false
          return { committed: preview, tentative: "", error: "" }
        },
        liveStop: () => ({ text, applied }),
      } })
      assertEqual(host.services.Composer.Text(), preview)
      host.services.Composer.Submitted.Fire({ sessionId: "ses_1" })
      await flush(25)
      assertEqual(host.services.Composer.Text(), expected)
      assertEqual(callsOf(host, "POST").length, 0)
    }
  })

  await test("a second native Send during finalization cannot restore the sent prefix or submit twice", async () => {
    let finish, seen = false
    const host = await start({ composerText: "Please", rpc: {
      liveCapturePoll: () => {
        if (seen) return new Promise(() => {})
        seen = true
        return { committed: "check this", tentative: "", error: "" }
      },
      liveStop: () => new Promise(resolve => { finish = resolve }),
    } })
    pill(host, "send").run()
    host.services.Composer.Submitted.Fire({ sessionId: "ses_1" })
    finish({ text: "check this." })
    await flush(20)
    assertEqual(host.services.Composer.Text(), "")
    assertEqual(callsOf(host, "POST").length, 0)
  })

  await test("a slow POST leaves no preview for the native Send arrow to resubmit", async () => {
    let done
    const host = await start({ composerText: "draft", request: () => new Promise(resolve => { done = resolve }) })
    pill(host, "send").run()
    await flush(20)
    assertEqual(host.services.Composer.Text(), "")
    command(host, "send-dictation").run()
    done({ ok: false })
    await flush(20)
    assertEqual(host.services.Composer.Text(), "draft hola mundo")
    assertEqual(callsOf(host, "POST").length, 1)
  })

  await test("typing after Send cannot add words to the outgoing prompt", async () => {
    let finish
    const host = await start({ composerText: "first", rpc: {
      liveStop: () => new Promise(resolve => { finish = resolve }),
    } })
    pill(host, "send").run()
    host.services.Composer.SetText("next thought")
    finish({ text: "message" })
    await flush(20)
    assertEqual(callsOf(host, "POST")[0].body.text, "first message")
    assertEqual(host.services.Composer.Text(), "next thought")
  })

  await test("native Send pairs the visible draft with the session and never sends a second POST", async () => {
    let first = true
    const host = await start({ composerText: "Check", rpc: {
      liveCapturePoll: () => {
        if (!first) return new Promise(() => {})
        first = false
        return { committed: "the last", tentative: "", error: "" }
      },
      liveStop: () => ({ text: "the last word", applied: true }),
    } })
    const composer = host.services.Composer
    assertEqual(callsOf(host, "liveCaptureStart")[0].input.sessionID, "ses_1")
    assertEqual(composer.Text(), "Check the last")
    composer.Submitted.Fire({ sessionId: "ses_2" })
    assertEqual(callsOf(host, "liveStop").length, 0)
    composer.SetText("")
    composer.Submitted.Fire({ sessionId: "ses_1" })
    composer.SetText("next draft")
    await flush(20)
    const [stop] = callsOf(host, "liveStop")
    assertEqual(stop.input.submitted.base, "Check")
    assertEqual(stop.input.submitted.preview, "the last")
    assertEqual(composer.Text(), "next draft")
    assertEqual(callsOf(host, "POST").length, 0)
  })

  await test("poll failure releases the mic and allows recording again", async () => {
    const host = await start({ rpc: { liveCapturePoll: () => ({ error: "input disconnected" }) } })
    assertEqual(pill(host, "dictate").show().label, "Dictar")
    assertEqual(callsOf(host, "liveCancel").length, 1)
    assert(!command(host, "send-dictation").enabled())
    pill(host, "dictate").run()
    await flush(20)
    assertEqual(callsOf(host, "liveCaptureStart").length, 2)
  })

  await test("a session switch during Send cannot edit or submit in the new session", async () => {
    let finish
    const host = await start({ rpc: { liveStop: () => new Promise(resolve => { finish = resolve }) } })
    pill(host, "send").run()
    host.session.id = "ses_2"
    host.services.Composer.SetText("other session")
    host.services.Sessions.RoutedChanged.Fire(host.session)
    finish({ text: "old recording" })
    await flush(20)
    assertEqual(host.services.Composer.Text(), "other session")
    assertEqual(callsOf(host, "POST").length, 0)
    assertEqual(callsOf(host, "liveCancel").length, 1)
  })

  await test("stopping with silence or a failed RPC never submits a pre-existing draft", async () => {
    for (const response of [{ text: "" }, { ok: false, error: "offline" }]) {
      const host = await start({ composerText: "unsent", rpc: { liveStop: () => response } })
      pill(host, "send").run()
      await flush(20)
      assertEqual(host.services.Composer.Text(), "unsent")
      assertEqual(callsOf(host, "POST").length, 0)
      assertEqual(pill(host, "dictate").show().label, "Dictar")
    }
  })

  await test("a successful send does not erase text typed while the request is pending", async () => {
    let done
    const host = await start({ request: () => new Promise(resolve => { done = resolve }) })
    pill(host, "send").run()
    await flush(20)
    host.services.Composer.SetText("next thought")
    done({ ok: true })
    await flush(20)
    assertEqual(host.services.Composer.Text(), "next thought")
  })

  await test("Cancel preserves manually edited words and ignores late poll results", async () => {
    let count = 0, release
    const host = await start({ composerText: "start", rpc: {
      liveCapturePoll: () => ++count === 1
        ? { committed: "preview", tentative: "more", error: "" }
        : new Promise(resolve => { release = resolve }),
    } })
    assertEqual(host.services.Composer.Text(), "start preview")
    host.services.Composer.SetText("start with my own edit")
    command(host, "cancel").run()
    release({ committed: "late", tentative: "", error: "" })
    await flush(20)
    assertEqual(host.services.Composer.Text(), "start with my own edit")
    assertEqual(host.calls.composer.ghost, "")
    assertEqual(callsOf(host, "POST").length, 0)
  })

  await test("streaming can be turned off to keep batch transcription", async () => {
    const host = await streamingBoot()
    const spec = host.calls.settingsPage.spec
    let tree = spec.render(view)
    await flush(10)
    tree = spec.render(view)
    const row = findRow(tree, "live-streaming")
    assert(row, "streaming settings row")
    row.children[0].props.onChange({ checked: false })
    await flush(10)

    const dictate = host.calls.pills.find((entry) => entry.spec.id === "dictate").spec
    dictate.run()
    await flush(15)
    assert(host.calls.audio.startCapture.length >= 1, "host capture used in batch mode")
    assert(!host.calls.process.some((entry) => entry.kind === "spawn" && entry.program === "ffmpeg"), "no ffmpeg in batch mode")
    dictate.run()
    await flush(15)
    assert(host.calls.rpc.some((entry) => entry.method === "liveTranscribe"), "batch transcribe")
  })

  await test("read falls back to the system voice when byte playback fails", async () => {
    const host = await boot({ playBytes: () => false })
    const readPill = host.calls.pills.find((entry) => entry.spec.id === "read").spec
    readPill.run()
    await flush(20)
    assert(host.calls.audio.playBytes.length >= 1, "byte playback attempted")
    assert(host.calls.audio.speak && host.calls.audio.speak.length >= 1, "system voice fallback")
  })

  await test("read falls back to the system voice when edgeSpeak RPC fails", async () => {
    const host = await boot({
      rpc: {
        edgeSpeak: () => {
          throw new Error("edge offline")
        },
      },
    })
    const readPill = host.calls.pills.find((entry) => entry.spec.id === "read").spec
    readPill.run()
    await flush(20)
    assert(host.calls.audio.speak && host.calls.audio.speak.length >= 1, "system voice fallback after RPC failure")
  })

  await test("read reports an error when both playback paths fail", async () => {
    const host = await boot({ playBytes: () => false, speak: () => false })
    const readPill = host.calls.pills.find((entry) => entry.spec.id === "read").spec
    readPill.run()
    await flush(20)
    assert(host.calls.toasts.some((toast) => toast.variant === "error"), "error toast instead of silence")
  })

  if (failures > 0) {
    console.error(`\n${failures} GUI test(s) failed`)
    process.exit(1)
  }
  console.log("\nAll GUI tests passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
