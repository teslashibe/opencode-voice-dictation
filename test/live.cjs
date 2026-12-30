#!/usr/bin/env node
const { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs")
const { join } = require("node:path")
const { tmpdir } = require("node:os")
const { EventEmitter } = require("node:events")
const assert = require("node:assert/strict")
const ts = require("typescript")

const root = join(__dirname, "..")
const home = join(tmpdir(), `live-test-${process.pid}`)

mkdirSync(home, { recursive: true })
process.env.HOME = home

function loadTs(file, requireFn) {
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

const mocks = {
  "../whispercpp/server.js": {
    detectFfmpeg: async () => ({ available: true, path: "ffmpeg", version: "test", error: "" }),
  },
}

function captureProcess() {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stderr.setEncoding = () => {}
  child.kill = () => {
    child.killed = true
    setImmediate(() => child.emit("close", 255))
    return true
  }
  return child
}
let capture
mocks["node:child_process"] = { spawn: (_path, args) => {
  capture = captureProcess()
  capture.args = args
  return capture
} }

// The language catalog has no imports of its own, so it loads as TypeScript.
const languages = loadTs(join(root, "src", "languages.ts"), (name) => require(name))
mocks["../languages.js"] = languages
const { resolveLiveLanguage } = languages
mocks["./submission.js"] = loadTs(join(root, "src", "live", "submission.ts"), require)

const { LiveEngine, whisperServerPath } = loadTs(join(root, "src", "live", "server.ts"), (name) => {
  if (name in mocks) return mocks[name]
  return require(name)
})

let failures = 0

async function test(name, fn) {
  try {
    await fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`FAIL - ${name}: ${error.message}`)
    failures++
  }
}

const modelRelative = join(".local", "share", "whisper-cpp", "ggml-large-v3-turbo-q5_0.bin")
const whisperCandidates = ["/opt/homebrew/bin/whisper-server", "/usr/local/bin/whisper-server"]

async function run() {
  await test("whisper-server resolves to the first Homebrew candidate that exists", () => {
    const appleSilicon = whisperCandidates[0]
    const intel = whisperCandidates[1]
    assert.equal(whisperServerPath((path) => path === intel), intel)
    assert.equal(whisperServerPath((path) => path === appleSilicon), appleSilicon)
    assert.equal(whisperServerPath((path) => whisperCandidates.includes(path)), appleSilicon)
    assert.equal(whisperServerPath(() => false), appleSilicon)
  })

  await test("live status reports the missing model and its path", async () => {
    const engine = new LiveEngine()
    const status = await engine.status()
    const server = whisperCandidates.find((candidate) => existsSync(candidate))
    assert.equal(status.model, false)
    assert.equal(status.available, false)
    assert.ok(status.modelPath.endsWith(modelRelative), status.modelPath)
    if (process.platform === "darwin") {
      assert.match(status.error, /ggml-large-v3-turbo-q5_0\.bin/)
      assert.match(status.error, /huggingface\.co\/ggerganov\/whisper\.cpp/)
    } else {
      assert.match(status.error, /only set up on macOS/)
    }
    assert.equal(status.server, process.platform === "darwin" && Boolean(server))
    assert.equal(status.binaryPath, server ?? whisperCandidates[0])
    if (!status.server && process.platform === "darwin") assert.match(status.error, /brew install whisper-cpp/)
    engine.dispose()
  })

  await test("live status is ready once the model file is in place", async () => {
    const engine = new LiveEngine()
    const status = await engine.status()
    mkdirSync(join(status.modelPath, ".."), { recursive: true })
    writeFileSync(status.modelPath, "fake model")
    const ready = await engine.status()
    assert.equal(ready.model, true)
    assert.equal(ready.available, ready.server)
    if (ready.available) assert.equal(ready.error, "")
    else assert.match(ready.error, /whisper-server/)
    rmSync(status.modelPath, { force: true })
    engine.dispose()
  })

  await test("every method fails with install instructions when the model is missing", async () => {
    const engine = new LiveEngine()
    const missing = process.platform === "darwin" ? /Live dictation is unavailable/ : /only set up on macOS/
    await assert.rejects(engine.transcribe({ audio: "", mime: "audio/wav", language: "en" }), missing)
    await assert.rejects(
      engine.startCapture({ language: "en", device: "0" }),
      process.platform === "darwin" ? /Live dictation is unavailable: .*ggml-large-v3-turbo-q5_0\.bin/ : missing,
    )
    assert.equal((await engine.warmup()), undefined)
    engine.dispose()
  })

  await test("an installed whisper-server that never answers is reported, not skipped", async () => {
    const engine = new LiveEngine()
    const { modelPath } = await engine.status()
    mkdirSync(join(modelPath, ".."), { recursive: true })
    writeFileSync(modelPath, "fake model")
    engine.ensureWhisperServer = async () => false
    await assert.rejects(
      engine.startCapture({ language: "en", device: "0" }),
      process.platform === "darwin" ? /did not answer on 127\.0\.0\.1:18993/ : /only set up on macOS/,
    )
    rmSync(modelPath, { force: true })
    engine.dispose()
  })

  await test("automatic capture follows the current default instead of a cached device index", async () => {
    const engine = new LiveEngine()
    engine.ensureWhisperServer = async () => true
    for (let i = 0; i < 2; i++) {
      const id = await engine.startCapture({ language: "en", device: "" })
      const args = capture.args
      assert.equal(args[args.indexOf("-i") + 1], process.platform === "darwin" ? ":default" : "default")
      assert.equal(args[args.lastIndexOf("-f") + 1], "s16le")
      engine.cancel(id)
    }
    engine.dispose()
  })

  await test("live previews arrive once per voiced interval and reach the poll", async () => {
    const engine = new LiveEngine()
    engine.ensureWhisperServer = async () => true
    const sizes = []
    engine.whisperInfer = async pcm => {
      sizes.push(pcm.length)
      return `preview ${sizes.length}`
    }
    const id = await engine.startCapture({ language: "en", device: "0" })
    assert.deepEqual(engine.pollCapture(id), { committed: "", tentative: "", error: "" })
    capture.stdout.emit("data", Buffer.alloc(16000, 10))
    await new Promise(setImmediate)
    assert.deepEqual(sizes, [], "a short interval is not transcribed")
    capture.stdout.emit("data", Buffer.alloc(16000, 10))
    await new Promise(setImmediate)
    assert.deepEqual(sizes, [32000])
    assert.equal(engine.pollCapture(id).committed, "preview 1")
    capture.stdout.emit("data", Buffer.alloc(16000, 10))
    await new Promise(setImmediate)
    assert.deepEqual(sizes, [32000], "the next interval is not due yet")
    engine.cancel(id)
    engine.dispose()
  })

  await test("a silent interval is skipped without blocking the next preview", async () => {
    const engine = new LiveEngine()
    engine.ensureWhisperServer = async () => true
    const sizes = []
    engine.whisperInfer = async pcm => {
      sizes.push(pcm.length)
      return "preview"
    }
    const id = await engine.startCapture({ language: "en", device: "0" })
    capture.stdout.emit("data", Buffer.alloc(24000))
    await new Promise(setImmediate)
    assert.deepEqual(sizes, [])
    capture.stdout.emit("data", Buffer.alloc(24000, 10))
    await new Promise(setImmediate)
    assert.deepEqual(sizes, [48000])
    assert.equal(engine.pollCapture(id).committed, "preview")
    engine.cancel(id)
    engine.dispose()
  })

  await test("Whisper stop drains the pipe and includes a short voiced ending exactly once", async () => {
    const engine = new LiveEngine()
    engine.ensureWhisperServer = async () => true
    const sizes = []
    engine.whisperInfer = async pcm => {
      sizes.push(pcm.length)
      return sizes.length === 1 ? "test" : "test passed"
    }
    const id = await engine.startCapture({ language: "en", device: "0" })
    capture.stdout.emit("data", Buffer.alloc(25600, 10))
    await new Promise(setImmediate)
    const stop = engine.stop(id)
    const duplicate = engine.stop(id)
    capture.stdout.emit("data", Buffer.alloc(3200, 10))
    const results = await Promise.all([stop, duplicate])
    assert.deepEqual(sizes, [25600, 28800])
    assert.deepEqual(results, [{ text: "test passed" }, { text: "test passed" }])
    assert.equal(engine.pollCapture(id).error, "The live dictation stream is no longer active.")
    engine.dispose()
  })

  await test("a disconnected microphone fails cleanly and the next recording can start", async () => {
    const engine = new LiveEngine()
    engine.ensureWhisperServer = async () => true
    const input = { language: "en", device: "0" }
    const id = await engine.startCapture(input)
    await assert.rejects(engine.startCapture(input), /already|active/)
    capture.stderr.emit("data", "device disconnected")
    capture.emit("close", 1)
    assert.match(engine.pollCapture(id).error, /disconnected/)
    await assert.rejects(engine.stop(id), /disconnected/)
    const next = await engine.startCapture(input)
    engine.cancel(id)
    assert(!capture.killed)
    assert.equal(engine.pollCapture(next).error, "")
    engine.cancel(next)
    engine.dispose()
  })

  await test("silent input and a cancelled final pass cannot produce a prompt", async () => {
    const engine = new LiveEngine()
    engine.ensureWhisperServer = async () => true
    const input = { language: "en", device: "0", sessionID: "one" }
    const id = await engine.startCapture(input)
    capture.stdout.emit("data", Buffer.alloc(64000))
    assert.equal((await engine.stop(id)).text, "")
    const next = await engine.startCapture(input)
    let finish
    engine.whisperInfer = () => new Promise(resolve => { finish = resolve })
    capture.stdout.emit("data", Buffer.alloc(16000, 10))
    const draft = { text: "typed" }
    const hook = engine.admitPrompt("one", draft)
    const result = engine.stop(next, { base: "typed", preview: "" })
    await new Promise(setImmediate)
    engine.cancel(next)
    assert(capture.killed)
    finish("cancelled")
    await assert.rejects(result, /cancelled/)
    await hook
    assert.equal(draft.text, "typed")
    engine.dispose()
  })

  for (const first of ["prompt", "submitted"]) {
    await test(`Send includes the final transcript when ${first} arrives first`, async () => {
      const engine = new LiveEngine()
      engine.ensureWhisperServer = async () => true
      engine.whisperInfer = async () => "check the final word"
      const id = await engine.startCapture({ language: "en", device: "0", sessionID: "one" })
      capture.stdout.emit("data", Buffer.alloc(16000, 10))
      const prompt = { text: "Please check the", files: [{ uri: "file:///sample" }] }
      const other = { text: prompt.text }
      await engine.admitPrompt("two", other)
      const admit = () => engine.admitPrompt("one", prompt)
      const stop = () => engine.stop(id, { base: "Please", preview: "check the" })
      const hook = first === "prompt" ? admit() : undefined
      const result = stop()
      await (hook ?? admit())
      assert.equal((await result).applied, true)
      assert.equal(prompt.text, "Please check the final word")
      assert.equal(prompt.files[0].uri, "file:///sample")
      await engine.admitPrompt("one", other)
      assert.equal(other.text, "Please check the")
      engine.dispose()
    })
  }

  await test("unmatched, cancelled and late submissions leave existing prompts alone", async () => {
    const { VoiceSubmission } = mocks["./submission.js"]
    const pending = new VoiceSubmission("one", 5)
    const other = { text: "a different prompt" }
    const hook = pending.admit("one", other)
    const result = await pending.submit({ base: "", preview: "preview" }, Promise.resolve({ text: "final" }))
    await hook
    assert(!result.applied)
    assert.equal(other.text, "a different prompt")
    const late = { text: "preview" }
    await pending.admit("one", late)
    const cancelled = new VoiceSubmission("one")
    const waiting = cancelled.admit("one", late)
    cancelled.cancel()
    await waiting
    assert.equal(late.text, "preview")
  })

  await test("live resolves base codes to locales from the supported list", () => {
    const supported = ["en-US", "es-ES", "ru-RU", "zh-CN", "fr-FR"]
    if (resolveLiveLanguage("ru", supported) !== "ru-RU") throw new Error("ru")
    if (resolveLiveLanguage("zh", supported) !== "zh-CN") throw new Error("zh")
    if (resolveLiveLanguage("fr-FR", supported) !== "fr-FR") throw new Error("exact")
    if (resolveLiveLanguage("auto", supported) !== undefined) throw new Error("auto must omit the hint")
    if (resolveLiveLanguage("", supported) !== undefined) throw new Error("empty must omit the hint")
    if (resolveLiveLanguage("de") !== "de-DE") throw new Error("default list")

    let failed = false
    try {
      resolveLiveLanguage("de", supported)
    } catch {
      failed = true
    }
    if (!failed) throw new Error("unsupported language must throw")
  })

  rmSync(home, { recursive: true, force: true })
  if (failures > 0) process.exit(1)
}

run()
