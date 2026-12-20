// Desktop's Submitted signal and the server's prompt hook can arrive in
// either order. Only a matching pair may replace the dictated suffix.
export interface SubmittedDraft {
  base: string
  preview: string
}

function join(base: string, speech: string): string {
  return (base + (base && !/\s$/.test(base) ? " " : "") + speech).trim()
}

function latch<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { resolve, promise }
}

async function within<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), ms) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export class VoiceSubmission {
  private notice = latch<SubmittedDraft | undefined>()
  private matched = latch<boolean>()
  private final = latch<string>()
  private claimed = false

  constructor(readonly sessionID: string, private timeout = 750) {}

  cancel() {
    this.claimed = true
    this.notice.resolve(undefined)
    this.matched.resolve(false)
    this.final.resolve("")
  }

  async submit(draft: SubmittedDraft, result: Promise<{ text: string }>) {
    this.notice.resolve(draft)
    try {
      const [{ text }, matched] = await Promise.all([result, within(this.matched.promise, this.timeout)])
      this.claimed = true
      this.final.resolve(matched ? text : "")
      return { text, applied: !!matched && !!text }
    } catch (cause) {
      this.cancel()
      throw cause
    }
  }

  async admit(sessionID: string, prompt: { text: string }) {
    if (sessionID !== this.sessionID || this.claimed || !prompt.text.trim()) return
    const draft = await within(this.notice.promise, this.timeout)
    if (!draft || this.claimed || prompt.text.trim() !== join(draft.base, draft.preview)) return
    this.claimed = true
    this.matched.resolve(true)
    const speech = await this.final.promise
    if (speech) prompt.text = join(draft.base, speech)
  }
}
