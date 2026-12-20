// Live streaming dictation: ffmpeg microphone capture through the host Process
// service, fed chunk by chunk into the server's Nemotron streaming RPCs, with
// committed text written into the composer as you speak and tentative words
// shown as ghost text. The host Audio capture API only returns bytes on stop,
// so live capture goes through ffmpeg instead.

const { encode } = require("./base64")

const SAMPLE_BYTES_PER_MS = 16 * 4 // 16 kHz mono Float32 LE

function joinText(base, text) {
  if (!text) return base
  if (!base) return text
  return /\s$/.test(base) ? base + text : base + " " + text
}

/** Parses the audio device list from `ffmpeg -f avfoundation -list_devices true -i ""`. */
function parseAvfoundationAudioDevices(output) {
  const section = String(output).split("AVFoundation audio devices:")[1] || ""
  const devices = []
  const pattern = /\[(\d+)\]\s+([^\[]+?)\s+\[uid:/g
  let match
  while ((match = pattern.exec(section)) !== null) {
    devices.push({ index: match[1], name: match[2].trim() })
  }
  return devices
}

function createStream(deps) {
  const { processService, audio, rpc, composer, stores, t, changed, toast, platform } = deps
  const nemotron = stores.nemotron
  const recorder = stores.recorder

  let state = "idle" // idle | starting | listening | stopping
  let handle
  let streamId
  let generation = 0
  let baseText = ""
  let committed = ""
  let tentative = ""
  let pending = []
  let pendingBytes = 0
  let feedChain = Promise.resolve()
  let ffmpegPath = ""
  let stderrTail = ""

  // The desktop app's PATH may lack Homebrew prefixes, so resolve an absolute
  // ffmpeg path once instead of relying on the name.
  const FFMPEG_CANDIDATES = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"]
  const resolveFfmpeg = async () => {
    if (ffmpegPath) return ffmpegPath
    for (const candidate of FFMPEG_CANDIDATES) {
      try {
        const res = await processService.RunAsync({ program: candidate, args: ["-version"] })
        if (res && res.ok) {
          ffmpegPath = candidate
          return candidate
        }
      } catch {}
    }
    throw new Error(t("error.ffmpeg"))
  }

  const active = () => state === "starting" || state === "listening"
  const stateNow = () => state
  const snapshot = () => joinText(baseText, committed)

  const chunkBytes = () => {
    const ms = Number(nemotron.get().chunkMs) || 240
    return Math.max(1600, Math.round(ms * SAMPLE_BYTES_PER_MS))
  }

  const render = () => {
    composer.SetText(joinText(baseText, committed))
    if (tentative) composer.SetGhostText(tentative)
    else composer.ClearGhostText()
    changed.Fire()
  }

  const reset = () => {
    state = "idle"
    handle = undefined
    streamId = undefined
    pending = []
    pendingBytes = 0
    feedChain = Promise.resolve()
    changed.Fire()
  }

  const fail = (cause) => {
    const message = cause instanceof Error ? cause.message : String(cause)
    generation++
    if (handle) {
      try {
        handle.Kill()
      } catch {}
    }
    if (streamId) {
      const id = streamId
      void rpc("nemotronCancel", { id }).catch(() => {})
    }
    // Keep whatever was already committed so no words are lost.
    composer.SetText(joinText(baseText, committed))
    composer.ClearGhostText()
    reset()
    toast.Show({ variant: "error", title: t("pill.title"), description: `${t("error.stream")} ${message}` })
  }

  const takeBytes = (count) => {
    const out = new Uint8Array(count)
    let offset = 0
    while (offset < count && pending.length > 0) {
      const head = pending[0]
      const take = Math.min(head.length, count - offset)
      out.set(head.subarray(0, take), offset)
      offset += take
      if (take === head.length) pending.shift()
      else pending[0] = head.subarray(take)
    }
    pendingBytes -= offset
    return out
  }

  const enqueueFeed = (bytes) => {
    const gen = generation
    const id = streamId
    feedChain = feedChain
      .then(async () => {
        if (gen !== generation || !id) return
        const update = await rpc("nemotronFeed", { id, pcm: encode(bytes) }, { timeout: 60 })
        if (gen !== generation) return
        committed = (update && update.committed) || committed
        tentative = (update && update.tentative) || ""
        render()
      })
      .catch((cause) => {
        if (gen === generation) fail(cause)
      })
  }

  const onChunk = (chunk) => {
    if (state !== "listening" && state !== "stopping") return
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk)
    if (bytes.length === 0) return
    pending.push(bytes)
    pendingBytes += bytes.length
    const size = chunkBytes()
    while (pendingBytes >= size) enqueueFeed(takeBytes(size))
  }

  /** Picks the avfoundation audio device index matching the configured host microphone. */
  const resolveDevice = async () => {
    let hostDevices = []
    try {
      hostDevices = (await audio.ListInputDevicesAsync()) || []
    } catch {}
    const wanted = recorder.get().deviceId
    const hostMatch =
      hostDevices.find((device) => device.id === wanted) ||
      hostDevices.find((device) => device.isDefault)
    try {
      const listing = await processService.RunAsync({
        program: await resolveFfmpeg(),
        args: ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""],
      })
      const devices = parseAvfoundationAudioDevices(`${listing.stderr || ""}${listing.stdout || ""}`)
      if (hostMatch) {
        const hit = devices.find((device) => device.name === hostMatch.name)
        if (hit) return hit.index
      }
      if (devices.length > 0) return devices[0].index
    } catch {}
    return "0"
  }

  const start = async () => {
    if (state !== "idle") return false
    state = "starting"
    changed.Fire()
    const gen = ++generation
    baseText = composer.Text()
    committed = ""
    tentative = ""
    pending = []
    pendingBytes = 0
    feedChain = Promise.resolve()

    try {
      const started = await rpc(
        "nemotronStart",
        { language: nemotron.get().language, model: nemotron.get().model },
        { timeout: 120 },
      )
      // The RPC answers { id }; tolerate a bare id string as well.
      streamId = started && typeof started === "object" ? started.id : started
      if (gen !== generation) return false

      const ffmpeg = await resolveFfmpeg()
      const args =
        platform() === "macos"
          ? ["-hide_banner", "-loglevel", "error", "-f", "avfoundation", "-i", `:${await resolveDevice()}`, "-ar", "16000", "-ac", "1", "-f", "f32le", "pipe:1"]
          : ["-hide_banner", "-loglevel", "error", "-f", "pulse", "-i", "default", "-ar", "16000", "-ac", "1", "-f", "f32le", "pipe:1"]
      if (gen !== generation) return false

      stderrTail = ""
      handle = processService.Spawn({ program: ffmpeg, args, encoding: "bytes" })
      handle.OutputBytes.Connect((stream, chunk) => {
        if (gen !== generation) return
        if (stream === "stdout") onChunk(chunk)
        else if (stream === "stderr") {
          // stderr is diagnostic text; decode UTF-8 when available, else ASCII.
          let text = ""
          const Decoder = /** @type {any} */ (globalThis).TextDecoder
          if (Decoder) {
            try {
              text = new Decoder().decode(chunk)
            } catch {}
          }
          if (!text) {
            for (let i = 0; i < chunk.length; i++) text += String.fromCharCode(chunk[i])
          }
          stderrTail = (stderrTail + text).slice(-500)
        }
      })
      handle.Exited.Connect((exit) => {
        if (gen !== generation) return
        if (state === "listening") {
          fail(new Error(stderrTail.trim() || (exit && exit.error) || t("error.exit")))
        }
      })
      state = "listening"
      changed.Fire()
      return true
    } catch (cause) {
      if (gen === generation) fail(cause)
      return false
    }
  }

  /** Stops capture, flushes the tail, finalizes the stream and writes the full text. */
  const stop = async () => {
    if (!active() && state !== "stopping") return snapshot()
    state = "stopping"
    changed.Fire()
    const gen = generation
    const id = streamId
    if (handle) {
      try {
        handle.Kill()
      } catch {}
    }
    if (pendingBytes > 0) enqueueFeed(takeBytes(pendingBytes))
    await feedChain.catch(() => {})
    let text = committed
    if (id) {
      try {
        const result = await rpc("nemotronStop", { id }, { timeout: 120 })
        if (result && typeof result.text === "string" && result.text.trim()) text = result.text.trim()
      } catch {
        // Keep the committed text when finalize fails.
      }
    }
    if (gen === generation) {
      committed = text
      tentative = ""
      render()
      reset()
    }
    return joinText(baseText, text)
  }

  const cancel = () => {
    if (state === "idle") return
    generation++
    if (handle) {
      try {
        handle.Kill()
      } catch {}
    }
    if (streamId) {
      const id = streamId
      void rpc("nemotronCancel", { id }).catch(() => {})
    }
    composer.SetText(baseText)
    composer.ClearGhostText()
    reset()
  }

  return { start, stop, cancel, active, state: stateNow, snapshot }
}

module.exports = { createStream, joinText, parseAvfoundationAudioDevices }
