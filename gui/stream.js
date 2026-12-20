// Live streaming dictation backed by server-side microphone capture.
//
// The server spawns ffmpeg (`avfoundation` on macOS, `pulse` on Linux) and
// feeds Float32 PCM chunks directly into the Nemotron stream in memory. The
// window half starts the capture, polls `nemotronCapturePoll` for committed
// and tentative text, and calls `nemotronStop` to finalize.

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
  const { audio, rpc, composer, stores, t, changed, toast, appLocale } = deps
  const nemotron = stores.nemotron
  const recorder = stores.recorder

  let state = "idle" // idle | starting | listening | stopping
  let streamId
  let generation = 0
  let baseText = ""
  let committed = ""
  let tentative = ""
  let lastRendered = ""
  let lastGhost = ""

  const active = () => state === "starting" || state === "listening"
  const stateNow = () => state
  const snapshot = () => joinText(baseText, committed)

  const render = (force) => {
    const nextText = joinText(baseText, committed)
    const nextGhost = tentative || ""
    if (force || nextText !== lastRendered) {
      lastRendered = nextText
      composer.SetText(nextText)
    }
    if (force || nextGhost !== lastGhost) {
      lastGhost = nextGhost
      if (nextGhost) composer.SetGhostText(nextGhost)
      else composer.ClearGhostText()
    }
    changed.Fire()
  }

  const reset = () => {
    state = "idle"
    streamId = undefined
    changed.Fire()
  }

  const fail = (cause) => {
    const message = cause instanceof Error ? cause.message : String(cause)
    generation++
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

  /** Resolves the human-readable microphone name for the server's device matcher. */
  const resolveDeviceName = async () => {
    try {
      const hostDevices = (await audio.ListInputDevicesAsync()) || []
      const wanted = recorder.get().deviceId
      const match =
        hostDevices.find((device) => device.id === wanted) ||
        hostDevices.find((device) => device.isDefault)
      if (match && match.name) return match.name
    } catch {}
    return ""
  }

  /** Uses the configured language, or the app locale when set to `auto` for faster/steadier recognition. */
  const effectiveLanguage = () => {
    const configured = nemotron.get().language
    if (configured && configured !== "auto") return configured
    const locale = typeof appLocale === "function" ? appLocale() : ""
    return locale || "auto"
  }

  const pollLoop = (gen, id) => {
    task.spawn(async () => {
      while (gen === generation && state === "listening" && streamId === id) {
        await task.wait(0.18)
        if (gen !== generation || state !== "listening" || streamId !== id) break
        try {
          const update = await rpc("nemotronCapturePoll", { id }, { timeout: 30 })
          if (gen !== generation || state !== "listening") break
          if (update && update.error) {
            fail(new Error(update.error))
            return
          }
          if (update) {
            committed = update.committed || committed
            tentative = update.tentative || ""
            render(false)
          }
        } catch (cause) {
          if (gen === generation && state === "listening") {
            fail(cause)
            return
          }
        }
      }
    })
  }

  const start = async () => {
    if (state !== "idle") return false
    state = "starting"
    changed.Fire()
    const gen = ++generation
    baseText = composer.Text()
    committed = ""
    tentative = ""
    lastRendered = baseText
    lastGhost = ""

    try {
      const device = await resolveDeviceName()
      if (gen !== generation) return false

      const started = await rpc(
        "nemotronCaptureStart",
        {
          language: effectiveLanguage(),
          model: nemotron.get().model,
          chunkMs: Number(nemotron.get().chunkMs) || 240,
          device,
        },
        { timeout: 120 },
      )
      streamId = started && typeof started === "object" ? started.id : started
      if (gen !== generation || !streamId) return false

      state = "listening"
      changed.Fire()
      pollLoop(gen, streamId)
      return true
    } catch (cause) {
      if (gen === generation) fail(cause)
      return false
    }
  }

  /** Stops capture, finalizes the stream and writes the full text. */
  const stop = async () => {
    if (!active() && state !== "stopping") return snapshot()
    state = "stopping"
    changed.Fire()
    const gen = ++generation
    const id = streamId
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
      render(true)
      reset()
    }
    return joinText(baseText, text)
  }

  const cancel = () => {
    if (state === "idle") return
    generation++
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
