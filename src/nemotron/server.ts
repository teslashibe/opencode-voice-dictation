import { spawn, type ChildProcess } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { Session, Stream, TranscribeModel } from "transcribe-cpp"
import { baseLanguage, NEMOTRON_LOCALES, preferredLocale } from "../languages.js"
import { detectFfmpeg } from "../whispercpp/server.js"
import { VoiceSubmission, type SubmittedDraft } from "./submission.js"

const MODEL_BASE = "https://huggingface.co/handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf/resolve/main"

const MODELS = {
  q8_0: { file: "nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf", size: 751 * 1024 * 1024 },
  q4_k_m: { file: "nemotron-3.5-asr-streaming-0.6b-Q4_K_M.gguf", size: 496 * 1024 * 1024 },
} as const

type ModelKey = keyof typeof MODELS

export interface NemotronStatus {
  installed: boolean
  model: string
  size: number
  runtime: boolean
  backend: string
  error: string
}

export interface NemotronResult {
  text: string
  language: string
}

export interface NemotronStreamUpdate {
  committed: string
  tentative: string
  isFinal: boolean
}

interface ActiveStream {
  id: string
  session?: Session
  stream?: Stream
  child?: ChildProcess
  feedChain?: Promise<void>
  pending?: Buffer
  error?: string
  stopping?: boolean
  closed?: Promise<void>
  stopResult?: Promise<{ text: string }>
  submission?: VoiceSubmission
  watchdog?: ReturnType<typeof setTimeout>
  snapshot?: { committed: string; tentative: string }
  whisperMode?: boolean
  language?: string
  pcmChunks?: Buffer[]
  pcmBytes?: number
  transcribedBytes?: number
  previewBytes?: number
  liveText?: string
  inferPromise?: Promise<void>
}

const WHISPER_SERVER_BIN = "/opt/homebrew/bin/whisper-server"
const WHISPER_PORT = 18993
let sharedWhisperReady: Promise<boolean> | undefined
let sharedWhisperChild: ChildProcess | undefined

function fastWhisperModelPath(): string {
  return join(homedir(), ".local", "share", "whisper-cpp", "ggml-large-v3-turbo-q5_0.bin")
}

function pcm16ToWav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44)
  header.write("RIFF", 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write("WAVE", 8)
  header.write("fmt ", 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(16000, 24)
  header.writeUInt32LE(32000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write("data", 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

function pcm16Rms(pcm: Buffer): number {
  const samples = Math.floor(pcm.length / 2)
  if (samples === 0) return 0
  let sum = 0
  for (let i = 0; i < samples; i++) {
    const s = pcm.readInt16LE(i * 2)
    sum += s * s
  }
  return Math.sqrt(sum / samples)
}

function cleanWhisperText(raw: string): string {
  return raw
    .replace(/(?:\[|\()(?:music|silence|applause|laughter|inaudible|blank_audio)(?:\]|\))/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
}

async function whisperHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${WHISPER_PORT}/health`, {
      signal: AbortSignal.timeout(500),
      redirect: "error",
    })
    return res.ok && ((await res.json()) as { status?: string }).status === "ok"
  } catch {
    return false
  }
}

function dataRoot(): string {
  if (process.platform === "win32") {
    return process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
  }

  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support")
  }

  return join(homedir(), ".local", "share")
}

function rootDir(): string {
  return join(dataRoot(), "opencode-voice-dictation", "nemotron")
}

function modelKey(model: string | undefined): ModelKey {
  return model && model in MODELS ? (model as ModelKey) : "q8_0"
}

function modelPath(model: string | undefined): string {
  return join(rootDir(), MODELS[modelKey(model)].file)
}

export interface NemotronModelInfo {
  model: string
  file: string
  installed: boolean
  size: number
}

export function listNemotronModels(): NemotronModelInfo[] {
  return (Object.keys(MODELS) as ModelKey[]).map((key) => {
    const file = modelPath(key)
    const installed = existsSync(file)
    let size = 0
    if (installed) {
      try {
        size = statSync(file).size
      } catch {
        size = 0
      }
    }
    return { model: key, file: MODELS[key].file, installed, size }
  })
}

/**
 * Nemotron takes a locale (`ru-RU`) instead of a base code (`ru`). The exact
 * list comes from the loaded model, so a language the model does not ship is
 * reported instead of being silently transcribed with the wrong language.
 *
 * `auto` omits the hint: the runtime rejects the literal string "auto".
 */
export function resolveNemotronLanguage(
  value: string | undefined,
  supported: readonly string[] = NEMOTRON_LOCALES,
): string | undefined {
  if (!value || value === "auto") return undefined

  const pool = supported.length > 0 ? supported : NEMOTRON_LOCALES
  const exact = pool.find((code) => code.toLowerCase() === value.toLowerCase())
  if (exact) return exact

  const base = baseLanguage(value)
  const preferred = preferredLocale(base)
  if (preferred) {
    const match = pool.find((code) => code.toLowerCase() === preferred.toLowerCase())
    if (match) return match
  }

  const match = pool.find((code) => baseLanguage(code) === base)
  if (match) return match

  throw new Error(`Nemotron does not support the language "${value}".`)
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function runtimeHint(cause: unknown): string {
  const detail = errorText(cause)
  if (detail.includes("Cannot find package 'transcribe-cpp'") || detail.includes("ERR_MODULE_NOT_FOUND")) {
    return `The local Nemotron runtime is not installed. Run "npm install" in the plugin folder and reload OpenCode. (${detail})`
  }
  return detail
}

export interface NemotronDownloadProgress {
  active: boolean
  received: number
  total: number
  file: string
  error: string
}

let progress: NemotronDownloadProgress = {
  active: false,
  received: 0,
  total: 0,
  file: "",
  error: "",
}
let controller: AbortController | undefined

export function nemotronInstallProgress(): NemotronDownloadProgress {
  return { ...progress }
}

export function cancelNemotronInstall(): { ok: boolean } {
  controller?.abort()
  return { ok: true }
}

async function download(url: string, destination: string, signal: AbortSignal, file: string): Promise<{ sha256: string }> {
  const response = await fetch(url, { signal })
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (${response.status}): ${url}`)
  }

  const expected = (response.headers.get("x-linked-etag") || "").replace(/"/g, "").toLowerCase()
  const total = Number(response.headers.get("x-linked-size") || response.headers.get("content-length") || 0)
  progress.total = Number.isFinite(total) ? total : 0
  progress.received = 0
  progress.file = file

  mkdirSync(rootDir(), { recursive: true })
  const partial = `${destination}.part`
  const hash = createHash("sha256")
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk)
      progress.received += chunk.length
      callback(null, chunk)
    },
  })

  try {
    await pipeline(Readable.fromWeb(response.body as never), meter, createWriteStream(partial))
    const sha256 = hash.digest("hex")
    if (expected.length === 64 && expected !== sha256) {
      throw new Error(`Checksum mismatch for ${file}`)
    }
    renameSync(partial, destination)
    writeFileSync(`${destination}.sha256`, `${sha256}\n`)
    return { sha256 }
  } catch (cause) {
    rmSync(partial, { force: true })
    throw cause
  }
}

function pcmFromBuffer(buffer: Buffer): Float32Array {
  const samples = new Float32Array(Math.floor(buffer.length / 4))
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = buffer.readFloatLE(index * 4)
  }
  return samples
}

function pcmFromBase64(audio: string): Float32Array {
  return pcmFromBuffer(Buffer.from(audio, "base64"))
}

/**
 * Fast path for standard 16 kHz mono PCM16/Float32 WAV buffers produced by
 * `Audio.StartCaptureAsync`: decodes in memory (<1 ms) without writing a temp
 * file or spawning ffmpeg. Returns undefined when resampling is needed.
 */
function parseWav16kMono(raw: Buffer): Float32Array | undefined {
  if (raw.length < 44) return undefined
  if (raw.toString("ascii", 0, 4) !== "RIFF" || raw.toString("ascii", 8, 12) !== "WAVE") return undefined

  let format = 0
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let offset = 12

  while (offset + 8 <= raw.length) {
    const id = raw.toString("ascii", offset, offset + 4)
    const size = raw.readUInt32LE(offset + 4)
    const body = offset + 8
    if (body + size > raw.length) break

    if (id === "fmt " && size >= 16) {
      format = raw.readUInt16LE(body)
      channels = raw.readUInt16LE(body + 2)
      sampleRate = raw.readUInt32LE(body + 4)
      bitsPerSample = raw.readUInt16LE(body + 14)
    } else if (id === "data") {
      if (channels !== 1 || sampleRate !== 16000) return undefined
      if (format === 1 && bitsPerSample === 16) {
        const count = Math.floor(size / 2)
        const out = new Float32Array(count)
        for (let i = 0; i < count; i++) {
          out[i] = raw.readInt16LE(body + i * 2) / 32768
        }
        return out
      }
      if (format === 3 && bitsPerSample === 32) {
        return pcmFromBuffer(raw.subarray(body, body + size))
      }
      return undefined
    }
    offset = body + size + (size % 2)
  }
  return undefined
}

async function toPcm(audio: string, mime: string): Promise<Float32Array> {
  const raw = Buffer.from(audio, "base64")
  if (mime.includes("wav")) {
    const direct = parseWav16kMono(raw)
    if (direct) return direct
  }

  const ffmpeg = await detectFfmpeg()
  if (!ffmpeg.available) {
    const install = process.platform === "win32" ? "winget install --id Gyan.FFmpeg -e" : "sudo apt install -y ffmpeg"
    throw new Error(`FFMPEG_MISSING: ffmpeg is required to decode the audio. Install it with: ${install}`)
  }

  const dir = join(tmpdir(), "opencode-voice-dictation")
  mkdirSync(dir, { recursive: true })
  const extension = mime.includes("webm") ? "webm" : mime.includes("wav") ? "wav" : "audio"
  const source = join(dir, `nemotron-${randomUUID()}.${extension}`)
  writeFileSync(source, Buffer.from(audio, "base64"))

  try {
    return await new Promise<Float32Array>((resolve, reject) => {
      const child = spawn(
        ffmpeg.path,
        ["-y", "-loglevel", "error", "-i", source, "-ar", "16000", "-ac", "1", "-f", "f32le", "pipe:1"],
        { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
      )
      const chunks: Buffer[] = []
      let stderr = ""

      child.stdout?.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
      child.stderr?.setEncoding("utf8")
      child.stderr?.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-2000)
      })
      child.once("error", reject)
      child.once("close", (code) => {
        if (code !== 0) {
          reject(new Error(stderr.trim() || `ffmpeg exited with code ${code ?? "unknown"}`))
          return
        }
        resolve(pcmFromBuffer(Buffer.concat(chunks)))
      })
    })
  } finally {
    rmSync(source, { force: true })
  }
}

export class NemotronEngine {
  private loaded: { key: ModelKey; model: TranscribeModel } | undefined
  private active: ActiveStream | undefined
  private admitting?: VoiceSubmission
  private whisperChild: ChildProcess | undefined
  private startingCapture = false
  private disposed = false
  private ffmpegPath = ""
  private error = ""

  private hasFastWhisper(): boolean {
    return (
      process.platform === "darwin" &&
      existsSync(WHISPER_SERVER_BIN) &&
      existsSync(fastWhisperModelPath())
    )
  }

  private async ensureWhisperServer(): Promise<boolean> {
    if (!this.hasFastWhisper()) return false
    if (sharedWhisperReady) return await sharedWhisperReady

    const lockDir = join(tmpdir(), "opencode-whisper-server.lock")
    sharedWhisperReady = (async () => {
      if (await whisperHealthy()) return true
      if (this.disposed) return false

      let acquired = false
      try {
        if (existsSync(lockDir) && Date.now() - statSync(lockDir).mtimeMs > 30000) {
          rmSync(lockDir, { recursive: true, force: true })
        }
        mkdirSync(lockDir)
        acquired = true
      } catch {
        // Another location instance is already spawning whisper-server; wait for it.
      }

      try {
        if (acquired) {
          if (await whisperHealthy()) return true
          if (this.disposed) return false
          const child = spawn(
            WHISPER_SERVER_BIN,
            ["-m", fastWhisperModelPath(), "--host", "127.0.0.1", "--port", String(WHISPER_PORT), "-l", "en", "-fa", "-nt"],
            { stdio: ["ignore", "ignore", "ignore"], detached: false },
          )
          sharedWhisperChild = child
          this.whisperChild = child
          const clear = () => {
            if (sharedWhisperChild === child) sharedWhisperChild = undefined
            if (this.whisperChild === child) this.whisperChild = undefined
          }
          child.once("error", clear)
          child.once("exit", clear)
        }
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 150))
          if (await whisperHealthy()) return true
          if (this.disposed || (acquired && !sharedWhisperChild)) return false
        }
        if (acquired) this.whisperChild?.kill()
        return false
      } finally {
        if (acquired) rmSync(lockDir, { recursive: true, force: true })
      }
    })().catch(() => false)

    try {
      return await sharedWhisperReady
    } finally {
      // Share startup only. An earlier successful probe cannot tell us whether
      // the server is still alive at the start of the next recording.
      sharedWhisperReady = undefined
    }
  }

  private async whisperInfer(pcm16: Buffer, language?: string): Promise<string> {
    if (pcm16.length < 4800 || pcm16Rms(pcm16) < 40) return ""
    const wav = pcm16ToWav(pcm16)
    const form = new FormData()
    form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "speech.wav")
    form.append("response_format", "json")
    form.append("temperature", "0.0")
    form.append("language", baseLanguage(language) || "auto")
    const res = await fetch(`http://127.0.0.1:${WHISPER_PORT}/inference`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    })
    if (!res.ok) throw new Error(`Whisper returned HTTP ${res.status}`)
    const data = (await res.json()) as { text?: string }
    if (typeof data.text !== "string") throw new Error("Whisper returned an invalid response")
    return cleanWhisperText(data.text)
  }

  /** Preloads an installed model in the background so the first dictation is instant. */
  async warmup(model = "q8_0"): Promise<void> {
    if (await this.ensureWhisperServer() || this.disposed) return
    const key = modelKey(model)
    if (!existsSync(modelPath(key))) return
    try {
      await this.model(key)
    } catch {
      // Warmup is best-effort; status/transcribe surfaces any real error.
    }
  }

  private async runtime() {
    return await import("transcribe-cpp")
  }

  private async model(model: string | undefined): Promise<TranscribeModel> {
    const key = modelKey(model)
    if (this.loaded?.key === key) return this.loaded.model

    this.loaded?.model.dispose()
    this.loaded = undefined

    const file = modelPath(key)
    if (!existsSync(file)) {
      throw new Error("Nemotron is not installed. Open Settings and download the model first.")
    }

    try {
      const { TranscribeModel } = await this.runtime()
      const loaded = await TranscribeModel.load(file, { backend: "auto" })
      this.loaded = { key, model: loaded }
      return loaded
    } catch (cause) {
      throw new Error(runtimeHint(cause))
    }
  }

  async status(model: string): Promise<NemotronStatus> {
    const key = modelKey(model)
    let runtime = false
    try {
      await this.runtime()
      runtime = true
    } catch (cause) {
      this.error = runtimeHint(cause)
    }

    return {
      installed: existsSync(modelPath(key)),
      model: MODELS[key].file,
      size: MODELS[key].size,
      runtime,
      backend: this.loaded?.model.backend ?? "",
      error: this.error,
    }
  }

  /** Locales reported by the model already loaded in this process. */
  loadedLanguages(): string[] {
    return this.loaded?.model.capabilities.languages ?? []
  }

  async install(model: string): Promise<{ ok: boolean; model: string; error: string }> {
    const key = modelKey(model)
    if (progress.active) {
      return { ok: false, model: MODELS[key].file, error: "Another download is already in progress" }
    }

    const abort = new AbortController()
    controller = abort
    progress = { active: true, received: 0, total: 0, file: MODELS[key].file, error: "" }

    try {
      if (!existsSync(modelPath(key))) {
        await download(`${MODEL_BASE}/${MODELS[key].file}`, modelPath(key), abort.signal, MODELS[key].file)
      }
      return { ok: true, model: MODELS[key].file, error: "" }
    } catch (cause) {
      const message = abort.signal.aborted ? "Download cancelled" : errorText(cause)
      progress.error = message
      return { ok: false, model: MODELS[key].file, error: message }
    } finally {
      progress.active = false
      controller = undefined
    }
  }

  private resolveAutoLanguage(value: string | undefined, supported: readonly string[]): string | undefined {
    if (value && value !== "auto") return resolveNemotronLanguage(value, supported)
    try {
      const sys = Intl.DateTimeFormat().resolvedOptions().locale
      if (sys) return resolveNemotronLanguage(sys, supported)
    } catch {}
    return undefined
  }

  async transcribe(input: {
    audio: string
    mime: string
    language: string
    model: string
  }): Promise<NemotronResult> {
    if (this.active) this.cancel(this.active.id)
    if (await this.ensureWhisperServer()) {
      const pcm = await toPcm(input.audio, input.mime)
      const pcm16 = Buffer.alloc(pcm.length * 2)
      for (let i = 0; i < pcm.length; i++) {
        const s = Math.max(-1, Math.min(1, pcm[i]!))
        pcm16.writeInt16LE(Math.round(s * 32767), i * 2)
      }
      const text = await this.whisperInfer(pcm16, input.language)
      return { text, language: input.language }
    }
    const model = await this.model(input.model)
    const pcm = await toPcm(input.audio, input.mime)
    const result = await model.transcribe(pcm, {
      language: this.resolveAutoLanguage(input.language, model.capabilities.languages),
      timestamps: "none",
    })

    return { text: result.text.trim(), language: result.language || input.language }
  }

  async start(input: { language: string; model: string }): Promise<string> {
    if (this.active) this.cancel(this.active.id)
    const model = await this.model(input.model)
    const session = model.createSession()
    try {
      const stream = await session.stream({
        language: this.resolveAutoLanguage(input.language, model.capabilities.languages),
        commitPolicy: "stable_prefix",
      })
      const id = randomUUID()
      this.active = { id, session, stream }
      return id
    } catch (cause) {
      session.dispose()
      throw cause
    }
  }

  async feed(id: string, pcm: string): Promise<NemotronStreamUpdate> {
    const active = this.active
    if (!active || active.id !== id || !active.stream) throw new Error("The Nemotron stream is no longer active.")

    const update = await active.stream.feed(pcmFromBase64(pcm))
    const text = active.stream.text
    return { committed: text.committed, tentative: text.tentative, isFinal: update.isFinal }
  }

  /**
   * Starts a server-side ffmpeg microphone capture. On macOS with whisper-cpp
   * installed, uses persistent Metal `whisper-server` (large-v3-turbo) for
   * live previews and a final pass on stop; otherwise feeds
   * the Nemotron stream in memory.
   */
  async startCapture(input: {
    language: string
    model: string
    chunkMs?: number
    device?: string
    sessionID?: string
  }): Promise<string> {
    if (this.startingCapture || this.active?.child) throw new Error("Another microphone capture is active.")
    this.startingCapture = true
    try {
      const id = await this.openCapture(input)
      if (input.sessionID && this.active?.id === id) this.active.submission = new VoiceSubmission(input.sessionID)
      return id
    } finally {
      this.startingCapture = false
    }
  }

  private async openCapture(input: { language: string; model: string; chunkMs?: number; device?: string }) {
    const ffmpeg = this.ffmpegPath ? { available: true, path: this.ffmpegPath } : await detectFfmpeg()
    if (!ffmpeg.available) {
      const install =
        process.platform === "win32"
          ? "winget install --id Gyan.FFmpeg -e"
          : process.platform === "darwin"
            ? "brew install ffmpeg"
            : "sudo apt install -y ffmpeg"
      throw new Error(`FFMPEG_MISSING: ffmpeg is required to capture audio. Install it with: ${install}`)
    }

    this.ffmpegPath = ffmpeg.path
    const [useWhisper, deviceIndex] = await Promise.all([
      this.ensureWhisperServer(),
      this.resolveCaptureDevice(ffmpeg.path, input.device),
    ])
    if (this.disposed) throw new Error("Dictation was unloaded.")

    if (useWhisper) {
      if (this.active) this.cancel(this.active.id)
      const id = randomUUID()
      const active: ActiveStream = {
        id,
        whisperMode: true,
        language: input.language,
        pcmChunks: [],
        pcmBytes: 0,
        transcribedBytes: 0,
        liveText: "",
        error: "",
      }
      this.active = active

      const child = this.captureProcess(active, ffmpeg.path, deviceIndex, "s16le")
      let inferRunning = false

      const maybeTranscribeLive = () => {
        if (inferRunning || active.stopping || this.active !== active) return
        const total = active.pcmBytes || 0
        const prev = active.previewBytes || 0
        if (total - prev < 22400) return
        // Even silence or a failed request must consume this preview interval.
        active.previewBytes = total
        const full = Buffer.concat(active.pcmChunks || [])
        const delta = full.subarray(prev)
        if (pcm16Rms(delta) < 85) return
        inferRunning = true
        const targetBytes = full.length
        active.inferPromise = (async () => {
          try {
            const text = await this.whisperInfer(full, input.language)
            if (this.active === active && text) {
              active.liveText = text
              active.transcribedBytes = targetBytes
            }
          } catch {
            // Ignore transient live preview errors; final pass still runs on stop.
          } finally {
            inferRunning = false
          }
        })()
      }

      child.stdout?.on("data", (chunk: Buffer) => {
        if (this.active !== active) return
        const copy = Buffer.from(chunk)
        active.pcmChunks!.push(copy)
        active.pcmBytes = (active.pcmBytes || 0) + copy.length
        maybeTranscribeLive()
      })
      return id
    }

    const id = await this.start({ language: input.language, model: input.model })
    const active = this.active!
    const chunkMs = Number(input.chunkMs) || 240
    const chunkBytes = Math.max(1600, Math.round(chunkMs * 16)) * 4 // 16 kHz mono f32le, 4-byte aligned

    if (this.disposed) {
      this.cancel(id)
      throw new Error("Dictation was unloaded.")
    }
    const child = this.captureProcess(active, ffmpeg.path, deviceIndex, "f32le")
    active.pending = Buffer.alloc(0)
    active.feedChain = Promise.resolve()
    active.error = ""

    child.stdout?.on("data", (chunk: Buffer) => {
      if (this.active !== active) return
      active.pending = Buffer.concat([active.pending || Buffer.alloc(0), Buffer.from(chunk)])
      while (active.pending.length >= chunkBytes) {
        const slice = active.pending.subarray(0, chunkBytes)
        active.pending = active.pending.subarray(chunkBytes)
        this.enqueue(active, slice)
      }
    })
    return id
  }

  private enqueue(active: ActiveStream, slice: Buffer) {
    active.feedChain = (active.feedChain || Promise.resolve())
      .then(async () => {
        if (this.active !== active || !active.stream || active.error) return
        await active.stream.feed(pcmFromBuffer(slice))
        // The native getter throws if another feed or finalize is running.
        // Copy once here, inside the serialized queue, and only poll the copy.
        const { committed, tentative } = active.stream.text
        active.snapshot = { committed, tentative }
      })
      .catch((cause) => {
        if (this.active === active) active.error = errorText(cause)
      })
  }

  private captureProcess(active: ActiveStream, path: string, device: string, format: string) {
    const input = process.platform === "darwin" ? ["avfoundation", "-i", `:${device}`] : ["pulse", "-i", device]
    const args = ["-hide_banner", "-loglevel", "error", "-f", ...input, "-ar", "16000", "-ac", "1", "-flush_packets", "1", "-f", format, "pipe:1"]
    const child = spawn(path, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
    active.child = child
    // A closed window, server switch or dropped startup response must never
    // leave the microphone running indefinitely.
    active.watchdog = setTimeout(() => this.cancel(active.id), 15000)
    active.watchdog.unref()
    let stderr = ""
    child.stderr?.setEncoding("utf8")
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-500)
    })
    child.once("error", (cause) => {
      this.ffmpegPath = ""
      if (this.active === active) active.error = errorText(cause)
    })
    active.closed = new Promise((resolve) => {
      child.once("close", (code) => {
        if (this.active === active && !active.stopping) {
          active.error ||= stderr.trim() || `ffmpeg exited with code ${code ?? "unknown"}`
        }
        resolve()
      })
    })
    return child
  }

  private async resolveCaptureDevice(ffmpegPath: string, wanted?: string): Promise<string> {
    // macOS can reorder identically named inputs when the audio route changes.
    // ":default" resolves the actual Core Audio default when ffmpeg opens it.
    if (!wanted || wanted === "default") return "default"
    if (process.platform !== "darwin" || /^\d+$/.test(wanted)) return wanted
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(ffmpegPath, ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""], {
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 3000,
      })
      let out = ""
      child.stdout?.setEncoding("utf8")
      child.stderr?.setEncoding("utf8")
      child.stdout?.on("data", (c: string) => (out += c))
      child.stderr?.on("data", (c: string) => (out += c))
      child.once("error", reject)
      child.once("close", () => {
        const section = out.split("AVFoundation audio devices:")[1] || ""
        const pattern = /\[(\d+)\]\s+([^\[\r\n]+?)(?:\s+\[uid:|[\r\n]|$)/g
        const devices: Array<{ index: string; name: string }> = []
        let match: RegExpExecArray | null
        while ((match = pattern.exec(section)) !== null) {
          devices.push({ index: match[1]!, name: match[2]!.trim() })
        }
        const hit = devices.find((d) => d.name.toLowerCase() === wanted.toLowerCase())
        if (hit) resolve(hit.index)
        else reject(new Error("Selected microphone is unavailable. Choose a microphone in Voice dictation settings."))
      })
    })
  }

  pollCapture(id: string): { committed: string; tentative: string; error: string } {
    const active = this.active
    if (!active || active.id !== id) {
      return { committed: "", tentative: "", error: "The Nemotron stream is no longer active." }
    }
    if (!active.stopping) active.watchdog?.refresh()
    return {
      committed: active.liveText || active.snapshot?.committed || "",
      tentative: active.snapshot?.tentative || "",
      error: active.error || "",
    }
  }

  async admitPrompt(sessionID: string, prompt: { text: string }) {
    await (this.admitting ?? this.active?.submission)?.admit(sessionID, prompt)
  }

  async stop(id: string, submitted?: SubmittedDraft): Promise<{ text: string; applied?: boolean }> {
    const active = this.active
    if (!active || active.id !== id) throw new Error("The Nemotron stream is no longer active.")

    if (active.stopResult) return active.stopResult
    if (submitted && active.submission) {
      this.admitting = active.submission
      active.stopResult = active.submission.submit(submitted, this.finish(active)).finally(() => {
        if (this.admitting === active.submission) this.admitting = undefined
      })
    } else {
      active.submission?.cancel()
      active.stopResult = this.finish(active)
    }
    return active.stopResult
  }

  private async finish(active: ActiveStream): Promise<{ text: string }> {
    active.stopping = true
    clearTimeout(active.watchdog)
    try {
      if (active.child && active.closed) {
        const child = active.child
        child.kill("SIGINT")
        // Wait for stdout to drain, including the very last syllable.
        const force = setTimeout(() => child.kill("SIGKILL"), 750)
        try {
          await active.closed
        } finally {
          clearTimeout(force)
        }
      }
      if (this.active !== active) throw new Error("Dictation cancelled.")
      if (active.error) throw new Error(active.error)
      if (active.whisperMode) {
        await active.inferPromise
        if (this.active !== active) throw new Error("Dictation cancelled.")
        const full = Buffer.concat(active.pcmChunks || [])
        const tail = full.subarray(active.transcribedBytes || 0)
        if (active.liveText && !tail.some(byte => byte !== 0)) {
          return { text: active.liveText }
        }
        const text = await this.whisperInfer(full, active.language)
        if (this.active !== active) throw new Error("Dictation cancelled.")
        return { text }
      }
      if (active.pending && active.pending.length >= 4) {
        this.enqueue(active, active.pending.subarray(0, active.pending.length - (active.pending.length % 4)))
      }
      await active.feedChain
      if (this.active !== active) throw new Error("Dictation cancelled.")
      if (active.error) throw new Error(active.error)
      await active.stream!.finalize()
      if (this.active !== active) throw new Error("Dictation cancelled.")
      return { text: active.stream!.text.full.trim() }
    } finally {
      if (this.active === active) this.active = undefined
      await active.feedChain
      active.stream?.reset()
      active.session?.dispose()
    }
  }

  cancel(id: string): void {
    const active = this.active
    if (!active || active.id !== id) return
    active.submission?.cancel()
    active.stopping = true
    clearTimeout(active.watchdog)
    if (active.child) {
      try {
        active.child.kill("SIGKILL")
      } catch {}
    }
    this.active = undefined
    if (active.stopResult) return // finish() owns cleanup, including pending native work
    const release = () => {
      active.stream?.reset()
      active.session?.dispose()
    }
    if (active.feedChain) void active.feedChain.then(release)
    else release()
  }

  delete(model: string): { ok: boolean; error: string } {
    const key = modelKey(model)
    if (this.loaded?.key === key) {
      if (this.active) this.cancel(this.active.id)
      this.loaded.model.dispose()
      this.loaded = undefined
    }
    try {
      rmSync(modelPath(key), { force: true })
      return { ok: true, error: "" }
    } catch (cause) {
      return { ok: false, error: errorText(cause) }
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.active) this.cancel(this.active.id)
    if (this.whisperChild) {
      try {
        this.whisperChild.kill()
      } catch {}
      this.whisperChild = undefined
    }
    this.loaded?.model.dispose()
    this.loaded = undefined
  }
}
