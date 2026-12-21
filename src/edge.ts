type EdgeModule = typeof import("msedge-tts")

let modulePromise: Promise<EdgeModule> | undefined

function load(): Promise<EdgeModule> {
  modulePromise ??= import("msedge-tts")
  return modulePromise
}
export interface EdgeVoiceInfo {
  id: string
  label: string
  locale: string
  gender: string
}

interface RawVoice {
  ShortName: string
  FriendlyName: string
  Locale: string
  Gender: string
}

function shortName(voice: RawVoice): string {
  // "Microsoft Dmitry Online (Natural) - Russian (Russia)" → "Dmitry".
  // The language suffix is dropped with the rest of the "Online…" part.
  const friendly = voice.FriendlyName.replace(/^Microsoft\s+/i, "")
    .replace(/\s+Online.*$/i, "")
    .trim()

  if (friendly) return friendly

  return voice.ShortName.replace(/^[a-z]{2,3}-[A-Z]{2,4}-/, "").replace(/Neural$/, "")
}

export async function listEdgeVoices(): Promise<EdgeVoiceInfo[]> {
  const { MsEdgeTTS } = await load()
  const tts = new MsEdgeTTS()

  try {
    const voices = (await tts.getVoices()) as unknown as RawVoice[]

    return voices
      .map((voice) => ({
        id: voice.ShortName,
        label: `${voice.Locale} · ${shortName(voice)}`,
        locale: voice.Locale,
        gender: voice.Gender,
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
  } finally {
    tts.close()
  }
}

export function escapeEdgeSsml(text: string): string {
  return text
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

async function synthesizeEdgeOnce(input: {
  text: string
  voice: string
  rate: number
}): Promise<string> {
  const { MsEdgeTTS, OUTPUT_FORMAT } = await load()
  const tts = new MsEdgeTTS()

  try {
    await tts.setMetadata(input.voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)

    const { audioStream } = tts.toStream(escapeEdgeSsml(input.text), { rate: input.rate })
    const chunks: Buffer[] = []

    return await new Promise<string>((resolve, reject) => {
      audioStream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
      audioStream.on("end", () => resolve(Buffer.concat(chunks).toString("base64")))
      audioStream.on("error", reject)
    })
  } finally {
    tts.close()
  }
}

export async function synthesizeEdge(input: {
  text: string
  voice: string
  rate: number
}): Promise<string> {
  try {
    return await synthesizeEdgeOnce(input)
  } catch {
    return await synthesizeEdgeOnce(input)
  }
}
