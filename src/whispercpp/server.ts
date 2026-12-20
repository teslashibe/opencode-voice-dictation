import { spawn, type ChildProcess } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import {
  accessSync,
  chmodSync,
  constants,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { connect } from "node:net"
import { availableParallelism, homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { resolveWhisperThreads } from "./threads.js"

const RELEASE = "v1.9.2"
const X64_TARBALL = `https://github.com/ggml-org/whisper.cpp/releases/download/${RELEASE}/whisper-bin-ubuntu-x64.tar.gz`
const ARM64_TARBALL = `https://github.com/ggml-org/whisper.cpp/releases/download/${RELEASE}/whisper-bin-ubuntu-arm64.tar.gz`
const WINDOWS_X64_ZIP = `https://github.com/ggml-org/whisper.cpp/releases/download/${RELEASE}/whisper-bin-x64.zip`
const MODEL_BASE = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main"
const WINGET_FFMPEG = "winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements"

const MODELS = {
  "base-q5_1": "ggml-base-q5_1.bin",
  "small-q5_1": "ggml-small-q5_1.bin",
  "medium-q5_0": "ggml-medium-q5_0.bin",
  "large-v3-turbo-q5_0": "ggml-large-v3-turbo-q5_0.bin",
} as const

type ModelKey = keyof typeof MODELS

export interface WhisperCppStatus {
  installed: boolean
  ready: boolean
  model: string
  error: string
  ffmpeg: boolean
  ffmpegVersion: string
  ffmpegPath: string
}

export interface WhisperCppResult {
  text: string
  language: string
}

export interface FfmpegStatus {
  available: boolean
  version: string
  path: string
  error: string
}

export interface InstallFfmpegResult {
  ok: boolean
  error: string
  command: string
}

interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

function dataRoot(): string {
  if (process.platform === "win32") {
    return process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
  }

  return join(homedir(), ".local", "share")
}

function rootDir(): string {
  return join(dataRoot(), "opencode-voice-dictation", "whisper.cpp")
}

function packageDir(): string {
  if (process.platform === "win32") return join(rootDir(), "windows-x64")
  return join(rootDir(), process.arch === "arm64" ? "whisper-bin-ubuntu-arm64" : "whisper-bin-ubuntu-x64")
}

function binaryPath(): string {
  if (process.platform === "win32") return join(packageDir(), "Release", "whisper-server.exe")
  return join(packageDir(), "whisper-server")
}

function serverCwd(): string {
  if (process.platform === "win32") return join(packageDir(), "Release")
  return packageDir()
}

function modelFile(model: string): ModelKey {
  return model in MODELS ? (model as ModelKey) : "base-q5_1"
}

function modelPath(model: string): string {
  return join(rootDir(), MODELS[modelFile(model)])
}

export interface WhisperCppModelInfo {
  model: string
  file: string
  installed: boolean
  size: number
}

export function listWhisperCppModels(): WhisperCppModelInfo[] {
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
    return { model: key, file: MODELS[key], installed, size }
  })
}

export function deleteWhisperCppModel(model: string): { ok: boolean; error: string } {
  try {
    rmSync(modelPath(model), { force: true })
    return { ok: true, error: "" }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) }
  }
}

export interface WhisperCppDownloadProgress {
  active: boolean
  received: number
  total: number
  file: string
  error: string
}

let progress: WhisperCppDownloadProgress = {
  active: false,
  received: 0,
  total: 0,
  file: "",
  error: "",
}
let controller: AbortController | undefined

export function whisperCppInstallProgress(): WhisperCppDownloadProgress {
  return { ...progress }
}

export function cancelWhisperCppInstall(): { ok: boolean } {
  controller?.abort()
  return { ok: true }
}

async function download(url: string, destination: string, signal: AbortSignal, file: string): Promise<string> {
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
    return sha256
  } catch (cause) {
    rmSync(partial, { force: true })
    throw cause
  }
}

async function extractZip(file: string, destination: string): Promise<void> {
  mkdirSync(destination, { recursive: true })
  const quote = (value: string) => value.replace(/'/g, "''")
  await run("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `Expand-Archive -LiteralPath '${quote(file)}' -DestinationPath '${quote(destination)}' -Force`,
  ])
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true })
    let stderr = ""

    child.stderr?.setEncoding("utf8")
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-2000)
    })

    child.on("error", reject)
    child.on("close", (code) => {
      if (code === 0) resolve(stderr)
      else reject(new Error(stderr.trim() || `${command} exited with code ${code ?? "unknown"}`))
    })
  })
}

/** Runs a command and returns its output instead of throwing on a non-zero exit. */
function runCapture(command: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true })
    let stdout = ""
    let stderr = ""

    child.stdout?.setEncoding("utf8")
    child.stdout?.on("data", (chunk: string) => {
      stdout = (stdout + chunk).slice(-8000)
    })
    child.stderr?.setEncoding("utf8")
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000)
    })

    child.on("error", (cause) => {
      resolve({ code: null, stdout, stderr: (stderr + errorText(cause)).slice(-8000) })
    })
    child.on("close", (code) => {
      resolve({ code, stdout, stderr: stderr.slice(-8000) })
    })
  })
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function commandExists(command: string): boolean {
  const path = process.env.PATH ?? ""

  return path.split(":").some((directory) => {
    try {
      accessSync(join(directory || ".", command), constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

/** Finds ffmpeg inside the WinGet package cache, which may not be on PATH yet. */
function findWingetFfmpeg(): string | undefined {
  const base = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Microsoft", "WinGet", "Packages")
  if (!existsSync(base)) return undefined

  let packages: string[]
  try {
    packages = readdirSync(base)
  } catch {
    return undefined
  }

  const findFile = (directory: string, name: string, depth: number): string | undefined => {
    if (depth < 0) return undefined

    let entries
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch {
      return undefined
    }

    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isFile() && entry.name.toLowerCase() === name) return path
      if (entry.isDirectory()) {
        const found = findFile(path, name, depth - 1)
        if (found) return found
      }
    }

    return undefined
  }

  for (const name of packages) {
    if (!/^Gyan\.FFmpeg/i.test(name)) continue
    const found = findFile(join(base, name), "ffmpeg.exe", 6)
    if (found) return found
  }

  return undefined
}

/** Checks that ffmpeg can run. ffmpeg converts the browser WebM to 16 kHz WAV. */
export async function detectFfmpeg(): Promise<FfmpegStatus> {
  let command = "ffmpeg"
  let result = await runCapture(command, ["-version"])

  if (result.code !== 0 && process.platform === "win32") {
    const found = findWingetFfmpeg()
    if (found) {
      command = found
      result = await runCapture(command, ["-version"])
    }
  }

  if (result.code !== 0 && process.platform === "darwin") {
    for (const candidate of ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"]) {
      if (existsSync(candidate)) {
        const probe = await runCapture(candidate, ["-version"])
        if (probe.code === 0) {
          command = candidate
          result = probe
          break
        }
      }
    }
  }

  if (result.code === 0) {
    const version =
      result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.startsWith("ffmpeg version")) ?? "ffmpeg"

    return { available: true, version, path: command, error: "" }
  }

  return {
    available: false,
    version: "",
    path: "",
    error: result.stderr.trim() || "ffmpeg not found in PATH",
  }
}

/**
 * Installs ffmpeg with the system package manager.
 *
 * Uses `pkexec` (the desktop's authentication dialog) so the user's password is
 * never handled by the plugin. Falls back to passwordless `sudo -n` and, if
 * neither works, returns the command the user can run manually.
 */
export async function installFfmpeg(): Promise<InstallFfmpegResult> {
  const manual = "sudo apt update && sudo apt install -y ffmpeg"

  if (process.platform === "win32") {
    const current = await detectFfmpeg()
    if (current.available) return { ok: true, error: "", command: "" }

    const winget = await runCapture("winget", ["--version"])
    if (winget.code !== 0) {
      return { ok: false, error: "winget is not available", command: WINGET_FFMPEG }
    }

    const result = await runCapture("winget", [
      "install",
      "--id",
      "Gyan.FFmpeg",
      "-e",
      "--accept-source-agreements",
      "--accept-package-agreements",
      "--disable-interactivity",
    ])

    if (result.code !== 0) {
      return {
        ok: false,
        error: result.stderr.trim() || result.stdout.trim() || "winget failed to install ffmpeg",
        command: WINGET_FFMPEG,
      }
    }

    const after = await detectFfmpeg()
    if (after.available) return { ok: true, error: "", command: "" }

    return {
      ok: false,
      error: "ffmpeg was installed but is not available yet. Restart OpenCode and try again.",
      command: WINGET_FFMPEG,
    }
  }

  if (process.platform === "darwin") {
    const current = await detectFfmpeg()
    if (current.available) return { ok: true, error: "", command: "" }

    const manual = "brew install ffmpeg"
    const brew = await runCapture("brew", ["--version"])
    if (brew.code !== 0) {
      return { ok: false, error: "Homebrew is not installed", command: manual }
    }

    const result = await runCapture("brew", ["install", "ffmpeg"])
    if (result.code !== 0) {
      return {
        ok: false,
        error: result.stderr.trim() || result.stdout.trim() || "brew failed to install ffmpeg",
        command: manual,
      }
    }

    const after = await detectFfmpeg()
    if (after.available) return { ok: true, error: "", command: "" }

    return {
      ok: false,
      error: "ffmpeg was installed but is not available yet. Restart OpenCode and try again.",
      command: manual,
    }
  }

  if (process.platform !== "linux") {
    return { ok: false, error: "Automatic ffmpeg installation is only available on Windows and Linux", command: manual }
  }

  const current = await detectFfmpeg()
  if (current.available) {
    return { ok: true, error: "", command: "" }
  }

  if (!commandExists("apt-get")) {
    const command = commandExists("dnf")
      ? "sudo dnf install -y ffmpeg"
      : commandExists("pacman")
        ? "sudo pacman -S --noconfirm ffmpeg"
        : commandExists("zypper")
          ? "sudo zypper install -y ffmpeg"
          : manual

    return { ok: false, error: "No supported package manager was found", command }
  }

  const install = "DEBIAN_FRONTEND=noninteractive apt-get install -y ffmpeg"
  const updateAndInstall = `DEBIAN_FRONTEND=noninteractive apt-get update && ${install}`
  const attempts: Array<{ command: string; args: string[] }> = []

  if (commandExists("pkexec")) {
    attempts.push({ command: "pkexec", args: ["sh", "-c", install] })
    attempts.push({ command: "pkexec", args: ["sh", "-c", updateAndInstall] })
  }

  if (commandExists("sudo")) {
    attempts.push({ command: "sudo", args: ["-n", "sh", "-c", install] })
    attempts.push({ command: "sudo", args: ["-n", "sh", "-c", updateAndInstall] })
  }

  let lastError = ""

  for (const attempt of attempts) {
    const result = await runCapture(attempt.command, attempt.args)

    if (result.code === 0) {
      const after = await detectFfmpeg()
      if (after.available) return { ok: true, error: "", command: "" }
      lastError = after.error || "ffmpeg is still not available"
      continue
    }

    lastError = result.stderr.trim() || `${attempt.command} exited with code ${result.code ?? "unknown"}`

    // 126 is "dismissed/not authorized" in pkexec: do not ask for the password
    // again just because the update-and-install fallback exists.
    if (attempt.command === "pkexec" && (result.code === 126 || result.code === 127)) break
  }

  return {
    ok: false,
    error: lastError || "ffmpeg installation failed",
    command: manual,
  }
}

export async function installWhisperCpp(model: string): Promise<{ ok: boolean; model: string; error: string }> {
  if (process.platform !== "linux" && process.platform !== "win32") {
    return { ok: false, model: modelFile(model), error: "Whisper.cpp native is only implemented for Windows and Linux" }
  }
  if (progress.active) {
    return { ok: false, model: modelFile(model), error: "Another download is already in progress" }
  }

  const abort = new AbortController()
  controller = abort
  progress = { active: true, received: 0, total: 0, file: "", error: "" }

  try {
    mkdirSync(rootDir(), { recursive: true })

    if (!existsSync(binaryPath())) {
      if (process.platform === "win32") {
        const zip = join(rootDir(), "whisper-bin.zip")
        await download(WINDOWS_X64_ZIP, zip, abort.signal, "whisper-bin.zip")
        await extractZip(zip, packageDir())
        rmSync(zip, { force: true })
        if (!existsSync(binaryPath())) {
          throw new Error("whisper-server.exe was not found after extracting the Windows archive")
        }
      } else {
        const tarball = join(rootDir(), "whisper-bin.tar.gz")
        await download(process.arch === "arm64" ? ARM64_TARBALL : X64_TARBALL, tarball, abort.signal, "whisper-bin.tar.gz")
        await run("tar", ["-xzf", tarball, "-C", rootDir()])
        rmSync(tarball, { force: true })
        chmodSync(binaryPath(), 0o755)
      }
    }

    const file = modelFile(model)
    if (!existsSync(modelPath(file))) {
      await download(`${MODEL_BASE}/${MODELS[file]}`, modelPath(file), abort.signal, MODELS[file])
    }

    return { ok: true, model: file, error: "" }
  } catch (cause) {
    const message = abort.signal.aborted ? "Download cancelled" : cause instanceof Error ? cause.message : String(cause)
    progress.error = message
    return { ok: false, model: modelFile(model), error: message }
  } finally {
    progress.active = false
    controller = undefined
  }
}

interface StartState {
  child: ChildProcess
  port: number
  model: string
  language: string
  threads: number
  stderr: string
}

export class WhisperCppEngine {
  private state: StartState | undefined
  private starting: Promise<number> | undefined
  private error = ""

  private waitForPort(port: number, timeout: number): Promise<number> {
    const started = Date.now()

    return new Promise((resolve, reject) => {
      const attempt = () => {
        const socket = connect(port, "127.0.0.1")

        socket.once("connect", () => {
          socket.destroy()
          resolve(port)
        })

        socket.once("error", () => {
          socket.destroy()
          if (Date.now() - started > timeout) {
            reject(new Error("whisper-server did not start in time"))
            return
          }
          setTimeout(attempt, 250)
        })
      }

      attempt()
    })
  }

  private async ensure(model: string, language: string, threads?: number): Promise<number> {
    const file = modelFile(model)
    const lang = language || "auto"
    const count = resolveWhisperThreads(threads, availableParallelism())

    if (this.state && this.state.model === file && this.state.language === lang && this.state.threads === count) {
      return this.state.port
    }

    if (this.starting) return this.starting

    this.stop()
    this.error = ""

    for (const path of [binaryPath(), modelPath(file)]) {
      if (!existsSync(path)) {
        throw new Error("Whisper.cpp is not installed. Open Settings and download it first.")
      }
    }

    const port = 18081 + Math.floor(Math.random() * 500)
    const child = spawn(
      binaryPath(),
      ["-m", modelPath(file), "-l", lang, "-t", String(count), "--host", "127.0.0.1", "--port", String(port)],
      {
        cwd: serverCwd(),
        env:
          process.platform === "linux"
            ? {
                ...process.env,
                LD_LIBRARY_PATH: [packageDir(), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":"),
              }
            : process.env,
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"],
      },
    )

    const state: StartState = { child, port, model: file, language: lang, threads: count, stderr: "" }
    this.state = state

    child.stderr?.setEncoding("utf8")
    child.stderr?.on("data", (chunk: string) => {
      state.stderr = (state.stderr + chunk).slice(-2000)
    })

    const exited = new Promise<never>((_, reject) => {
      child.once("error", (cause) => reject(cause))
      child.once("close", (code) => {
        if (this.state === state) this.state = undefined
        reject(new Error(state.stderr.trim() || `whisper-server exited with code ${code ?? "unknown"}`))
      })
    })
    exited.catch(() => {})

    this.starting = Promise.race([this.waitForPort(port, 120000), exited])
      .then((value) => {
        this.starting = undefined
        return value
      })
      .catch((cause) => {
        this.starting = undefined
        this.error = cause instanceof Error ? cause.message : String(cause)
        this.stop()
        throw cause
      })

    return this.starting
  }

  async transcribe(input: {
    audio: string
    mime: string
    language: string
    model: string
    threads?: number
    prompt?: string
  }): Promise<WhisperCppResult> {
    const ffmpeg = await detectFfmpeg()

    if (!ffmpeg.available) {
      const install = process.platform === "win32" ? WINGET_FFMPEG : "sudo apt install -y ffmpeg"
      throw new Error(
        `FFMPEG_MISSING: ffmpeg is required to convert the audio. Install it with: ${install} (${ffmpeg.error})`,
      )
    }

    const port = await this.ensure(input.model, input.language, input.threads)

    const dir = join(tmpdir(), "opencode-voice-dictation")
    mkdirSync(dir, { recursive: true })

    const extension = input.mime.includes("webm") ? "webm" : "wav"
    const source = join(dir, `whispercpp-${randomUUID()}.${extension}`)
    const wav = `${source}.wav`

    writeFileSync(source, Buffer.from(input.audio, "base64"))

    try {
      try {
        await run(ffmpeg.path, [
          "-y",
          "-loglevel",
          "error",
          "-i",
          source,
          "-ar",
          "16000",
          "-ac",
          "1",
          "-c:a",
          "pcm_s16le",
          wav,
        ])
      } catch (cause) {
        throw new Error(`ffmpeg failed: ${errorText(cause)}`)
      }

      const form = new FormData()
      form.append("file", new Blob([new Uint8Array(readFileSync(wav))], { type: "audio/wav" }), "audio.wav")
      if (input.prompt) {
        form.append("prompt", input.prompt)
        form.append("carry_initial_prompt", "true")
      }

      const response = await fetch(`http://127.0.0.1:${port}/inference`, { method: "POST", body: form })

      if (!response.ok) {
        throw new Error(`whisper-server HTTP ${response.status}`)
      }

      const data = (await response.json()) as { text?: string }

      return {
        text: (data.text ?? "").trim(),
        language: input.language || "",
      }
    } finally {
      rmSync(source, { force: true })
      rmSync(wav, { force: true })
    }
  }

  async status(model: string): Promise<WhisperCppStatus> {
    const file = modelFile(model)
    const ffmpeg = await detectFfmpeg()
    const installed = existsSync(binaryPath()) && existsSync(modelPath(file))

    return {
      installed,
      ready: this.state !== undefined && this.state.model === file,
      model: file,
      error: this.error,
      ffmpeg: ffmpeg.available,
      ffmpegVersion: ffmpeg.version,
      ffmpegPath: ffmpeg.path,
    }
  }

  stop() {
    if (this.state) {
      const child = this.state.child
      this.state = undefined
      child.kill()
      if (child.pid) {
        if (process.platform === "win32") {
          spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" })
        } else {
          spawn("pkill", ["-P", String(child.pid)], { windowsHide: true, stdio: "ignore" })
        }
      }
    }
    this.starting = undefined
  }
}
