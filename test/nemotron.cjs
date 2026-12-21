#!/usr/bin/env node
const { mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs")
const { join } = require("node:path")
const { tmpdir } = require("node:os")
const { EventEmitter } = require("node:events")
const assert = require("node:assert/strict")
const ts = require("typescript")

const root = join(__dirname, "..")
const home = join(tmpdir(), `nemotron-test-${process.pid}`)
const modelDir =
  process.platform === "darwin"
    ? join(home, "Library", "Application Support", "opencode-voice-dictation", "nemotron")
    : join(home, ".local", "share", "opencode-voice-dictation", "nemotron")
const modelFile = join(modelDir, "nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf")

mkdirSync(modelDir, { recursive: true })
writeFileSync(modelFile, "fake model")
process.env.HOME = home

const fakeModel = {
  backend: "fake-vulkan",
  capabilities: { languages: ["en-US", "es-ES", "pt-BR", "ru-RU", "zh-CN", "fr-FR"] },
  async transcribe(_pcm, options) {
    return { text: "texto de prueba", language: options.language ?? "" }
  },
  createSession() {
    return {
      async stream() {
        return {
          async feed() {
            return { isFinal: false }
          },
          async finalize() {
            return { isFinal: true }
          },
          get text() {
            return { committed: "texto", tentative: " parcial", full: "texto parcial" }
          },
          reset() {},
        }
      },
      dispose() {},
    }
  },
  dispose() {},
}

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
  "transcribe-cpp": {
    TranscribeModel: {
      async load() {
        return fakeModel
      },
    },
  },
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
mocks["../languages.js"] = loadTs(join(root, "src", "languages.ts"), (name) => require(name))
mocks["./submission.js"] = loadTs(join(root, "src", "nemotron", "submission.ts"), require)

const { NemotronEngine, listNemotronModels, resolveNemotronLanguage } = loadTs(
  join(root, "src", "nemotron", "server.ts"),
  (name) => {
    if (name in mocks) return mocks[name]
    return require(name)
  },
)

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

async function run() {
  await test("Nemotron status finds the installed GGUF", async () => {
    const engine = new NemotronEngine()
    const status = await engine.status("q8_0")
    if (!status.installed) throw new Error("model not installed")
    if (!status.runtime) throw new Error("runtime not available")
    if (!status.model.endsWith("Q8_0.gguf")) throw new Error(status.model)
    const models = listNemotronModels()
    const q8 = models.find((entry) => entry.model === "q8_0")
    if (!q8?.installed) throw new Error("model list missing q8")
    if (q8.size <= 0) throw new Error("model size missing")
    if (models.some((entry) => entry.model === "q5_k_m")) throw new Error("q5_k_m should not be offered")
    engine.dispose()
  })

  await test("Nemotron streaming returns committed and tentative text", async () => {
    const engine = new NemotronEngine()
    const id = await engine.start({ language: "es", model: "q8_0" })
    const pcm = Buffer.alloc(4 * 160).toString("base64")
    const update = await engine.feed(id, pcm)
    if (update.committed !== "texto") throw new Error(update.committed)
    if (update.tentative !== " parcial") throw new Error(update.tentative)
    const final = await engine.stop(id)
    if (final.text !== "texto parcial") throw new Error(final.text)
    engine.dispose()
  })

  await test("automatic capture follows the current default instead of a cached device index", async () => {
    const engine = new NemotronEngine()
    engine.ensureWhisperServer = async () => true
    for (let i = 0; i < 2; i++) {
      const id = await engine.startCapture({ language: "en", model: "q8_0", device: "" })
      const args = capture.args
      assert.equal(args[args.indexOf("-i") + 1], process.platform === "darwin" ? ":default" : "default")
      engine.cancel(id)
    }
    engine.dispose()
  })

  await test("poll and cancel do not touch a busy native stream", async () => {
    const engine = new NemotronEngine()
    engine.ensureWhisperServer = async () => false
    const original = fakeModel.createSession
    let release, busy = false, disposed = false
    fakeModel.createSession = () => ({
      async stream() {
        return {
          async feed() {
            busy = true
            await new Promise(resolve => { release = resolve })
            busy = false
            return { isFinal: false }
          },
          get text() {
            if (busy) throw new Error("cannot read stream text while feed() is in flight")
            return { committed: "done", tentative: "", full: "done" }
          },
          reset() { assert(!busy, "reset during feed") },
        }
      },
      dispose() { disposed = true },
    })
    try {
      const id = await engine.startCapture({ language: "en", model: "q8_0", device: "0" })
      capture.stdout.emit("data", Buffer.alloc(15360))
      await new Promise(setImmediate)
      assert(busy)
      assert.equal(engine.pollCapture(id).committed, "")
      release()
      await new Promise(setImmediate)
      assert.equal(engine.pollCapture(id).committed, "done")
      capture.stdout.emit("data", Buffer.alloc(15360))
      await new Promise(setImmediate)
      engine.cancel(id)
      assert.equal(disposed, false)
      release()
      await new Promise(setImmediate)
      assert(disposed && capture.killed)
    } finally {
      release?.()
      fakeModel.createSession = original
      engine.dispose()
    }
  })

  await test("Whisper stop drains the pipe and includes a short voiced ending exactly once", async () => {
    const engine = new NemotronEngine()
    engine.ensureWhisperServer = async () => true
    const sizes = []
    engine.whisperInfer = async pcm => {
      sizes.push(pcm.length)
      return sizes.length === 1 ? "test" : "test passed"
    }
    const id = await engine.startCapture({ language: "en", model: "q8_0", device: "0" })
    capture.stdout.emit("data", Buffer.alloc(25600, 10))
    await new Promise(setImmediate)
    const stop = engine.stop(id)
    const duplicate = engine.stop(id)
    capture.stdout.emit("data", Buffer.alloc(3200, 10))
    const results = await Promise.all([stop, duplicate])
    assert.deepEqual(sizes, [25600, 28800])
    assert.deepEqual(results, [{ text: "test passed" }, { text: "test passed" }])
    engine.dispose()
  })

  await test("a disconnected microphone fails cleanly and the next recording can start", async () => {
    const engine = new NemotronEngine()
    engine.ensureWhisperServer = async () => true
    const input = { language: "en", model: "q8_0", device: "0" }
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
    const engine = new NemotronEngine()
    engine.ensureWhisperServer = async () => true
    const input = { language: "en", model: "q8_0", device: "0", sessionID: "one" }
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
    finish("cancelled")
    await assert.rejects(result, /cancelled/)
    await hook
    assert.equal(draft.text, "typed")
    engine.dispose()
  })

  for (const first of ["prompt", "submitted"]) {
    await test(`native Send includes the final transcript when ${first} arrives first`, async () => {
      const engine = new NemotronEngine()
      engine.ensureWhisperServer = async () => true
      engine.whisperInfer = async () => "check the final word"
      const id = await engine.startCapture({ language: "en", model: "q8_0", device: "0", sessionID: "one" })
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

  await test("Nemotron resolves base codes to locales from the model", () => {
    const supported = ["en-US", "es-ES", "ru-RU", "zh-CN", "fr-FR"]
    if (resolveNemotronLanguage("ru", supported) !== "ru-RU") throw new Error("ru")
    if (resolveNemotronLanguage("zh", supported) !== "zh-CN") throw new Error("zh")
    if (resolveNemotronLanguage("fr-FR", supported) !== "fr-FR") throw new Error("exact")
    if (resolveNemotronLanguage("auto", supported) !== undefined) throw new Error("auto must omit the hint")
    if (resolveNemotronLanguage("", supported) !== undefined) throw new Error("empty must omit the hint")

    let failed = false
    try {
      resolveNemotronLanguage("de", supported)
    } catch {
      failed = true
    }
    if (!failed) throw new Error("unsupported language must throw")
  })

  rmSync(home, { recursive: true, force: true })
  if (failures > 0) process.exit(1)
}

run()
