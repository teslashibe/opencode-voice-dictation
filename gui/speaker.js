const { decode } = require("./base64")
const { errorMessage } = require("./errors")
const { cleanForSpeech, chunkForSpeech } = require("./speech-text")
const { firstVoiceForLanguage, matchesLanguage, resolveVoiceLanguage } = require("./voice-language")
const { baseLanguage } = require("./languages")

/**
 * Read-aloud controller over the host Audio service.
 *
 * Edge voices come from the server RPC as base64 MP3 and play through
 * `Audio.PlayBytesAsync` (with Pause/Resume/Stop). System voices use
 * `Audio.SpeakAsync`, which has no real pause, like the old SAPI path.
 */
function createSpeaker(deps) {
  const { audio, toast, server, sessions, timeline, stores, t, appLocale, changed, rpc } = deps
  const speechStore = stores.speech
  const ttsStore = stores.tts

  let voicesList = []
  let errorText = ""
  let backendName = "none"
  let speakingFlag = false
  let pausedFlag = false
  let generation = 0
  let lastText = ""
  const edgeCache = new Map()

  const engine = () => (ttsStore.get().engine === "edge" ? "edge" : "system")
  const voice = () => ttsStore.get().voice || ""
  const speech = () => speechStore.get()

  const setConfig = (input) => {
    const current = ttsStore.get()
    const patch = {}
    if (input.engine === "edge" || input.engine === "system") {
      if (current.engine !== input.engine) patch.engine = input.engine
    }
    if (input.voice !== undefined && current.voice !== input.voice) patch.voice = input.voice
    if (Object.keys(patch).length > 0) ttsStore.patch(patch)
  }

  const refreshVoices = async () => {
    if (engine() === "edge") {
      try {
        const list = await rpc("edgeVoices", {})
        const mapped = Array.isArray(list)
          ? list.map((item) => ({ id: item.id, label: item.label, locale: item.locale }))
          : []
        if (mapped.length > 0) {
          voicesList = mapped
          errorText = ""
        } else {
          errorText = t("speech.edge.error")
        }
      } catch (cause) {
        errorText = errorMessage(cause, t("speech.edge.error"))
      }
      backendName = "edge"
      changed.Fire()
      return
    }

    errorText = ""
    try {
      const list = await audio.VoicesAsync()
      voicesList = (list || []).map((item) => ({
        id: item.id,
        label: `${item.name} — ${item.locale}`,
        locale: item.locale,
      }))
    } catch {
      voicesList = []
    }
    backendName = voicesList.length > 0 ? "system" : "none"
    changed.Fire()
  }

  const applyVoiceLanguage = async (language) => {
    if (engine() !== "edge") return
    if (voicesList.length === 0) await refreshVoices()
    const picked = firstVoiceForLanguage(voicesList, language)
    if (!picked || picked.id === voice()) return
    ttsStore.patch({ voice: picked.id })
    changed.Fire()
  }

  const cancel = () => {
    // Invalidate pending message and voice lookups even before playback begins.
    generation++
    if (!speakingFlag) return
    try {
      audio.StopSpeaking()
    } catch {}
    try {
      audio.Stop()
    } catch {}
    pausedFlag = false
    speakingFlag = false
    changed.Fire()
  }

  const canPause = () => backendName === "edge"

  const pause = () => {
    if (!speakingFlag || pausedFlag || !canPause()) return
    audio.Pause()
    pausedFlag = true
    changed.Fire()
  }

  const resume = () => {
    if (!speakingFlag || !pausedFlag || !canPause()) return
    audio.Resume()
    pausedFlag = false
    changed.Fire()
  }

  const togglePause = () => {
    if (pausedFlag) resume()
    else pause()
  }

  const restart = () => {
    if (!lastText) return Promise.resolve(false)
    return speak(lastText)
  }

  const speakEdge = (cleaned) => {
    const language = resolveVoiceLanguage(ttsStore.get().language, appLocale())
    const selected = voice() || firstVoiceForLanguage(voicesList, language)?.id || "en-US-AriaNeural"
    const rate = speech().rate
    const blocks = chunkForSpeech(cleaned, 4000)
    const key = `${selected}|${rate}|${cleaned}`
    const cached = edgeCache.get(key) || []
    edgeCache.clear()
    edgeCache.set(key, cached)

    const gen = generation
    speakingFlag = true
    pausedFlag = false
    changed.Fire()

    const play = async (index) => {
      if (gen !== generation) return
      if (index >= blocks.length) {
        pausedFlag = false
        speakingFlag = false
        changed.Fire()
        return
      }

      let encoded = cached[index]
      if (!encoded) {
        try {
          encoded = await rpc("edgeSpeak", { text: blocks[index] || "", voice: selected, rate })
          cached[index] = encoded
        } catch {
          if (gen === generation) {
            pausedFlag = false
            speakingFlag = false
            changed.Fire()
            toast.Show({ variant: "error", title: t("read.title"), description: t("error.edge") })
          }
          return
        }
      }

      if (gen !== generation) return

      let ok = false
      try {
        ok = await audio.PlayBytesAsync(decode(encoded), "audio/mpeg")
      } catch {
        ok = false
      }

      if (gen !== generation) return
      if (!ok) {
        // Some hosts fail MP3 byte playback silently; fall back to the OS
        // voice so Read still speaks instead of dying without a sound.
        try {
          ok = await audio.SpeakAsync(blocks[index] || "", { rate })
        } catch {
          ok = false
        }
        if (gen !== generation) return
        if (!ok) {
          pausedFlag = false
          speakingFlag = false
          changed.Fire()
          toast.Show({ variant: "error", title: t("read.title"), description: t("read.error") })
          return
        }
      }

      return play(index + 1)
    }

    void play(0)
    return true
  }

  const speakSystem = (cleaned) => {
    const language = resolveVoiceLanguage(ttsStore.get().language, appLocale())
    const available = voicesList
    if (available.length === 0) {
      speakingFlag = false
      changed.Fire()
      throw new Error(t("read.noVoices"))
    }

    const matching = available.filter((item) => matchesLanguage(item.locale, language))
    const wanted = speech().voiceURI
    let chosen = wanted ? available.find((item) => item.id === wanted) : undefined
    if (chosen && matching.length > 0 && !matching.includes(chosen)) chosen = undefined
    if (!chosen) chosen = matching[0] || available[0]

    const chunks = chunkForSpeech(cleaned)
    const rate = speech().rate
    const gen = generation
    speakingFlag = true
    pausedFlag = false
    changed.Fire()

    void (async () => {
      try {
        for (const chunk of chunks) {
          if (gen !== generation) return
          let ok = false
          try {
            ok = await audio.SpeakAsync(chunk, { voice: chosen?.id, rate })
          } catch {
            ok = false
          }
          if (gen !== generation) return
          if (!ok) {
            toast.Show({ variant: "error", title: t("read.title"), description: t("read.error") })
            break
          }
        }
      } finally {
        if (gen === generation) {
          pausedFlag = false
          speakingFlag = false
          changed.Fire()
        }
      }
    })()

    return true
  }

  const speak = async (text) => {
    lastText = text
    const cleaned = cleanForSpeech(text, speech().skipCode)
    if (!cleaned) return false

    cancel()
    const gen = generation
    if (backendName !== engine() || voicesList.length === 0) await refreshVoices()
    if (gen !== generation) return undefined

    if (engine() === "edge") return speakEdge(cleaned)
    return speakSystem(cleaned)
  }

  const isAssistantText = (value) => typeof value === "string" && value.trim().length > 0

  const lastAssistantText = async () => {
    const session = sessions.Routed()
    if (!session) return ""

    try {
      const path =
        `/api/session/${server.EncodeUri(session.id)}/message` +
        "?type=assistant&order=desc&limit=1"
      const options = session.serverId ? { server: session.serverId } : undefined
      const res = await server.RequestAsync("GET", path, undefined, options)
      if (res.ok && res.json) {
        const list = Array.isArray(res.json) ? res.json : Array.isArray(res.json.data) ? res.json.data : []
        const message = list[0]
        if (message) {
          if (Array.isArray(message.content)) {
            const text = message.content
              .filter((part) => part && part.type === "text")
              .map((part) => part.text)
              .join("\n")
            if (isAssistantText(text)) return text
          }
          if (Array.isArray(message.parts)) {
            const text = message.parts
              .filter((part) => part && part.type === "text")
              .map((part) => part.text ?? "")
              .join("\n")
            if (isAssistantText(text)) return text
          }
          if (isAssistantText(message.text)) return message.text
        }
      }
    } catch {
      // Fall through to the timeline summary.
    }

    try {
      const turns = timeline.Turns(session.id) || []
      for (let index = turns.length - 1; index >= 0; index--) {
        const turn = turns[index]
        if (turn && turn.role === "assistant" && isAssistantText(turn.text)) return turn.text
      }
    } catch {}

    return ""
  }

  const preview = async () => {
    const started = await speak(t("speech.preview.text"))
    if (started) {
      const detail =
        engine() === "edge"
          ? `Edge · ${voice()}`
          : `${backendName} · ${speech().voiceURI || "auto"}`
      toast.Show({ variant: "default", title: t("read.title"), description: detail })
    }
    return started
  }

  const readLast = async () => {
    const gen = ++generation
    const text = await lastAssistantText()
    if (gen !== generation) return undefined
    if (!text.trim()) return false
    return speak(text)
  }

  return {
    speaking: () => speakingFlag,
    paused: () => pausedFlag,
    backend: () => backendName,
    engine,
    voice,
    error: () => errorText,
    canPause,
    setConfig,
    voices: () => voicesList,
    refreshVoices,
    applyVoiceLanguage,
    readLast,
    cancel,
    pause,
    resume,
    togglePause,
    restart,
    preview,
  }
}

module.exports = { createSpeaker }
