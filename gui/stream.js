// Live streaming dictation backed by server-side microphone capture.
//
// Capture runs on the local server. Keep each RPC bound to the location
// where it started, even if the window switches sessions before it resolves.

function joinText(base, text) {
  if (!text) return base
  if (!base) return text
  return /\s$/.test(base) ? base + text : base + " " + text
}

function createStream(deps) {
  const { audio, rpc, composer, stores, t, changed, toast, appLocale, isCurrent, onFailure } = deps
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
  let location = {}

  const active = () => state === "starting" || state === "listening"
  const stateNow = () => state

  // Keep changes to the typed prefix. If the user edits the dictated words
  // themselves, stop updating them and leave the user's edit untouched.
  const syncDraft = () => {
    const current = composer.Text()
    if (current === lastRendered) return true
    if (committed && !current.endsWith(committed)) return false
    baseText = committed ? current.slice(0, -committed.length) : current
    lastRendered = current
    lastGhost = ""
    return true
  }

  const render = () => {
    const nextText = joinText(baseText, committed)
    const nextGhost = tentative || ""
    if (nextText !== lastRendered) {
      lastRendered = nextText
      composer.SetText(nextText)
      lastGhost = ""
    }
    if (nextGhost !== lastGhost) {
      lastGhost = nextGhost
      if (nextGhost) composer.SetGhostText(nextGhost)
      else composer.ClearGhostText()
    }
  }

  const reset = () => {
    generation++
    state = "idle"
    streamId = undefined
    changed.Fire()
  }

  const cancel = (restore = true) => {
    if (state === "idle") return
    if (streamId) void rpc("nemotronCancel", { id: streamId }, location).catch(() => {})
    if (isCurrent()) {
      if (restore && syncDraft() && committed) composer.SetText(baseText)
      composer.ClearGhostText()
    }
    reset()
  }

  const fail = (cause) => {
    const message = cause instanceof Error ? cause.message : String(cause)
    cancel(false)
    onFailure()
    toast.Show({ variant: "error", title: t("pill.title"), description: `${t("error.stream")} ${message}` })
  }

  // Let AVFoundation/PulseAudio open the default at capture time. Listing
  // devices during playback teardown can block, and names need not be unique.
  const resolveDeviceName = async () => {
    const wanted = recorder.get().deviceId
    if (!wanted) return ""
    const hostDevices = (await audio.ListInputDevicesAsync()) || []
    const match = hostDevices.find((device) => device.id === wanted)
    if (!match || !match.name) throw new Error(t("error.mic"))
    return match.name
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
          const update = await rpc("nemotronCapturePoll", { id }, { ...location, timeout: 10 })
          if (gen !== generation || state !== "listening") break
          if (!isCurrent() || !syncDraft()) {
            cancel(false)
            onFailure()
            return
          }
          if (update && update.error) {
            fail(new Error(update.error))
            return
          }
          if (update) {
            committed = update.committed || ""
            tentative = update.tentative || ""
            render()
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

  const start = async (session, directory) => {
    if (state !== "idle") return false
    state = "starting"
    changed.Fire()
    const gen = ++generation
    baseText = composer.Text()
    committed = ""
    tentative = ""
    lastRendered = baseText
    lastGhost = ""
    const scope = { server: "local", directory }
    location = scope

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
          sessionID: session && session.id || undefined,
        },
        { ...scope, timeout: 20 },
      )
      const id = started && typeof started === "object" ? started.id : started
      if (gen !== generation || !isCurrent()) {
        if (id) void rpc("nemotronCancel", { id }, scope).catch(() => {})
        if (gen === generation) reset()
        return false
      }
      if (!id) throw new Error(t("error.mic"))
      streamId = id

      state = "listening"
      changed.Fire()
      pollLoop(gen, streamId)
      return true
    } catch (cause) {
      if (gen === generation) fail(cause)
      return false
    }
  }

  const stop = async (submitted = false) => {
    if (state !== "listening" || !streamId || !isCurrent() || (!submitted && !syncDraft())) {
      cancel(false)
      return false
    }
    state = "stopping"
    changed.Fire()
    const gen = ++generation
    const id = streamId
    try {
      const input = submitted ? { id, submitted: { base: baseText, preview: committed } } : { id }
      const result = await rpc("nemotronStop", input, { ...location, timeout: 40 })
      if (gen !== generation) return false
      if (!isCurrent()) return false
      const text = String(result && result.text || "").trim()
      composer.ClearGhostText()
      if (!text) {
        toast.Show({ variant: "default", title: t("pill.title"), description: t("nemotron.empty") })
        return false
      }
      if (submitted) {
        if (!result.applied) {
          // Older servers, or an already admitted prompt. Never post a second
          // message. Recover only the unsent words into the current draft.
          const tail = text.startsWith(committed) ? text.slice(committed.length).trim() : text
          if (tail) {
            const draft = composer.Text()
            composer.SetText(joinText(draft === lastRendered ? "" : draft, tail))
            toast.Show({ variant: "default", title: t("pill.title"), description: t("send.tail") })
          }
        }
        return false
      }
      if (!syncDraft()) return false
      committed = text
      tentative = ""
      render()
      return true
    } catch (cause) {
      if (gen === generation) fail(cause)
      return false
    } finally {
      if (gen === generation) reset()
    }
  }

  return { start, stop, cancel, active, state: stateNow }
}

module.exports = { createStream, joinText }
