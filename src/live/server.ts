import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { accessSync, constants, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { baseLanguage } from "../languages.js"
import { detectFfmpeg } from "../whispercpp/server.js"
import { VoiceSubmission, type SubmittedDraft } from "./submission.js"

export interface LiveStatus {
  available: boolean
  server: boolean
  model: boolean
  binaryPath: string
  modelPath: string
  error: string
}

export interface LiveResult {
  text: string
  language: string
}

interface ActiveStream {
  id: string
  child?: ChildProcess
  error?: string
  stopping?: boolean
  closed?: Promise<void>
  stopResult?: Promise<{ text: string; applied?: boolean }>
  submission?: VoiceSubmission
  watchdog?: ReturnType<typeof setTimeout>
  language?: string
  pcmChunks?: Buffer[]
  pcmBytes?: number
  transcribedBytes?: number
  previewBytes?: number
  liveText?: string
  inferPromise?: Promise<void>
}

const WHISPER_SERVER_CANDIDATES = ["/opt/homebrew/bin/whisper-server", "/usr/local/bin/whisper-server"]
const WHISPER_PORT = 18993
const WHISPER_MODEL_FILE = "ggml-large-v3-turbo-q5_0.bin"
let sharedWhisperReady: Promise<boolean> | undefined
let sharedWhisperChild: ChildProcess | undefined

export function whisperServerPath(exists: (path: string) => boolean = existsSync): string {
  return WHISPER_SERVER_CANDIDATES.find((candidate) => exists(candidate)) ?? WHISPER_SERVER_CANDIDATES[0]!
}

function whisperModelPath(): string {
  return join(homedir(), ".local", "share", "whisper-cpp", WHISPER_MODEL_FILE)
}

function whisperServerPresent(): boolean {
  if (process.platform !== "darwin") return false
  const path = whisperServerPath()
  if (!existsSync(path)) return false
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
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

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function pcmFromBuffer(buffer: Buffer): Float32Array {
  const samples = new Float32Array(Math.floor(buffer.length / 4))
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = buffer.readFloatLE(index * 4)
  }
  return samples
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
    const install =
      process.platform === "win32"
        ? "winget install --id Gyan.FFmpeg -e"
        : process.platform === "darwin"
          ? "brew install ffmpeg"
          : "sudo apt install -y ffmpeg"
    throw new Error(`FFMPEG_MISSING: ffmpeg is required to decode the audio. Install it with: ${install}`)
  }

  const dir = join(tmpdir(), "opencode-voice-dictation")
  mkdirSync(dir, { recursive: true })
  const extension = mime.includes("webm") ? "webm" : mime.includes("wav") ? "wav" : "audio"
  const source = join(dir, `live-${randomUUID()}.${extension}`)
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

export class LiveEngine {
  private active: ActiveStream | undefined
  private admitting?: VoiceSubmission
  private whisperChild: ChildProcess | undefined
  private startingCapture = false
  private disposed = false
  private ffmpegPath = ""

  private hasWhisper(): boolean {
    return whisperServerPresent() && existsSync(whisperModelPath())
  }

  private unavailableError(): Error {
    if (process.platform !== "darwin") {
      return new Error("Live dictation needs the local whisper-server, which is only set up on macOS.")
    }
    const missing: string[] = []
    if (!whisperServerPresent()) {
      missing.push(`whisper-server was not found at ${whisperServerPath()}. Install it with: brew install whisper-cpp`)
    }
    if (!existsSync(whisperModelPath())) {
      missing.push(
        `the Whisper model was not found at ${whisperModelPath()}. Download it with: mkdir -p ~/.local/share/whisper-cpp && curl -L -o ~/.local/share/whisper-cpp/${WHISPER_MODEL_FILE} https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${WHISPER_MODEL_FILE}`,
      )
    }
    if (missing.length === 0) {
      return new Error(
        `whisper-server is installed at ${whisperServerPath()} but did not answer on 127.0.0.1:${WHISPER_PORT}. Check that it starts with: ${whisperServerPath()} -m ${whisperModelPath()} --host 127.0.0.1 --port ${WHISPER_PORT}`,
      )
    }
    return new Error(`Live dictation is unavailable: ${missing.join("; ")}`)
  }

  private async requireWhisper(): Promise<void> {
    if (await this.ensureWhisperServer()) return
    throw this.unavailableError()
  }

  private async ensureWhisperServer(): Promise<boolean> {
    if (!this.hasWhisper()) return false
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
            whisperServerPath(),
            ["-m", whisperModelPath(), "--host", "127.0.0.1", "--port", String(WHISPER_PORT), "-l", "en", "-fa", "-nt"],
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

  /** Starts whisper-server in the background so the first dictation is instant. */
  async warmup(): Promise<void> {
    await this.ensureWhisperServer()
  }

  async status(): Promise<LiveStatus> {
    const server = whisperServerPresent()
    const model = existsSync(whisperModelPath())
    const available = server && model
    return {
      available,
      server,
      model,
      binaryPath: whisperServerPath(),
      modelPath: whisperModelPath(),
      error: available ? "" : this.unavailableError().message,
    }
  }

  async transcribe(input: { audio: string; mime: string; language: string }): Promise<LiveResult> {
    if (this.active) this.cancel(this.active.id)
    await this.requireWhisper()
    const pcm = await toPcm(input.audio, input.mime)
    const pcm16 = Buffer.alloc(pcm.length * 2)
    for (let i = 0; i < pcm.length; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]!))
      pcm16.writeInt16LE(Math.round(s * 32767), i * 2)
    }
    const text = await this.whisperInfer(pcm16, input.language)
    return { text, language: input.language }
  }

  /**
   * Starts a server-side ffmpeg microphone capture. A local whisper-server
   * (large-v3-turbo) provides live previews and a final pass on stop.
   */
  async startCapture(input: { language: string; device?: string; sessionID?: string }): Promise<string> {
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

  private async openCapture(input: { language: string; device?: string }) {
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
    if (!useWhisper) throw this.unavailableError()

    if (this.active) this.cancel(this.active.id)
    const id = randomUUID()
    const active: ActiveStream = {
      id,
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
      return { committed: "", tentative: "", error: "The live dictation stream is no longer active." }
    }
    if (!active.stopping) active.watchdog?.refresh()
    return {
      committed: active.liveText || "",
      tentative: "",
      error: active.error || "",
    }
  }

  async admitPrompt(sessionID: string, prompt: { text: string }) {
    await (this.admitting ?? this.active?.submission)?.admit(sessionID, prompt)
  }

  async stop(id: string, submitted?: SubmittedDraft): Promise<{ text: string; applied?: boolean }> {
    const active = this.active
    if (!active || active.id !== id) throw new Error("The live dictation stream is no longer active.")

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
    } finally {
      if (this.active === active) this.active = undefined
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
  }
}
