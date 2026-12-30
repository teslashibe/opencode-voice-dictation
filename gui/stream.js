// Live streaming dictation backed by server-side microphone capture.
//
// Capture runs on the local server. Keep each RPC bound to the location
// where it started, even if the window switches sessions before it resolves.

function joinText(base, text) {
  if (!text) return base
  if (!base) return text
  return /\s$/.test(base) ? base + text : base + " " + text
}

// A final pass may repunctuate the preview. Don't put the same sentence
// (or just a period) back in the composer after a native submission.
function unsentSpeech(preview, final) {
  if (!preview.trim()) return final
  const normalize = word => word.toLowerCase().replace(/[。，！？；：“”«»]/g, "").replace(/^["¿¡]+|[.,!?;:…"]+$/g, "")
  const tokens = text => text.trim().split(/\s+/).filter(word => normalize(word))
  const sent = tokens(preview)
  const words = tokens(final)
  if (sent.every((word, i) => i < words.length && normalize(word) === normalize(words[i]))) {
    return words.slice(sent.length).join(" ")
  }
  return final.startsWith(preview) ? final.slice(preview.length).trim() : final
}

function createStream(deps) {
  const { audio, rpc, composer, stores, t, changed, toast, appLocale, isCurrent, onFailure } = deps
  const live = stores.live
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

  const cancel = (action = "restore") => {
    if (state === "idle") return
    if (streamId) void rpc("liveCancel", { id: streamId }, location).catch(() => {})
    if (isCurrent()) {
      if (action === "submitted") {
        if (lastRendered && composer.Text() === lastRendered) composer.SetText("")
      } else if (action === "restore" && syncDraft() && committed) composer.SetText(baseText)
      composer.ClearGhostText()
    }
    reset()
  }

  const fail = (cause, action = "keep") => {
    const message = cause instanceof Error ? cause.message : String(cause)
    cancel(action)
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
    const configured = live.get().language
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
          const update = await rpc("liveCapturePoll", { id }, { ...location, timeout: 10 })
          if (gen !== generation || state !== "listening") break
          if (!isCurrent() || !syncDraft()) {
            cancel("keep")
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
      const status = await rpc("liveStatus", {}, { ...scope, timeout: 60 })
      if (gen !== generation) return false
      if (status && status.available === false) {
        throw new Error((status.error && String(status.error)) || t("error.live.unavailable"))
      }

      const device = await resolveDeviceName()
      if (gen !== generation) return false

      const started = await rpc(
        "liveCaptureStart",
        {
          language: effectiveLanguage(),
          device,
          sessionID: session && session.id || undefined,
        },
        { ...scope, timeout: 20 },
      )
      const id = started && typeof started === "object" ? started.id : started
      if (gen !== generation || !isCurrent()) {
        if (id) void rpc("liveCancel", { id }, scope).catch(() => {})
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

  const stop = async (action = "keep") => {
    const submitted = action === "submitted"
    if (state !== "listening" || !streamId || !isCurrent() || (!submitted && !syncDraft())) {
      cancel("keep")
      return false
    }
    state = "stopping"
    changed.Fire()
    const gen = ++generation
    const id = streamId
    try {
      const input = submitted ? { id, submitted: { base: baseText, preview: committed } } : { id }
      const result = await rpc("liveStop", input, { ...location, timeout: 40 })
      if (gen !== generation) return false
      if (!isCurrent()) return false
      const text = String(result && result.text || "").trim()
      composer.ClearGhostText()
      if (submitted) {
        const draft = composer.Text()
        const tail = !text || result.applied ? "" : unsentSpeech(committed, text)
        const next = joinText(draft === lastRendered ? "" : draft, tail)
        if (next !== draft) composer.SetText(next)
        if (tail) toast.Show({ variant: "default", title: t("pill.title"), description: t("send.tail") })
        return false
      }
      if (!text) {
        toast.Show({ variant: "default", title: t("pill.title"), description: t("live.empty") })
        return false
      }
      // Desktop may apply SetText on the next frame. Send the final result
      // directly instead of writing it to the editor and reading it back.
      if (action === "send") return { draft: lastRendered, text: joinText(baseText, text) }
      if (!syncDraft()) return false
      committed = text
      tentative = ""
      render()
      return true
    } catch (cause) {
      if (gen === generation) fail(cause, submitted ? "submitted" : "keep")
      return false
    } finally {
      if (gen === generation) reset()
    }
  }

  return { start, stop, cancel, active, state: stateNow }
}

module.exports = { createStream, joinText }
