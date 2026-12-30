/**
 * Speech languages shared by dictation, read-aloud and both interfaces.
 *
 * The canonical value is always the ISO 639-1 base code (`ru`, `zh`, `fr`).
 * Each engine translates it to its own format:
 *
 * - whisper.cpp, WhisperX and the live engine accept the base code directly.
 * - `preferredLocale` holds the default locale (`ru-RU`) for each base code.
 * - Edge TTS and System.Speech are filtered by base code and show the exact
 *   locale of each voice.
 */
export interface SpeechLanguage {
  readonly code: string
  readonly native: string
  readonly english: string
}

/** Every language whisper.cpp and WhisperX can transcribe. */
export const SPEECH_LANGUAGES: readonly SpeechLanguage[] = [
  { code: "af", native: "Afrikaans", english: "Afrikaans" },
  { code: "am", native: "አማርኛ", english: "Amharic" },
  { code: "ar", native: "العربية", english: "Arabic" },
  { code: "as", native: "অসমীয়া", english: "Assamese" },
  { code: "az", native: "Azərbaycan dili", english: "Azerbaijani" },
  { code: "ba", native: "Башҡорт теле", english: "Bashkir" },
  { code: "be", native: "Беларуская", english: "Belarusian" },
  { code: "bg", native: "Български", english: "Bulgarian" },
  { code: "bn", native: "বাংলা", english: "Bengali" },
  { code: "bo", native: "བོད་སྐད།", english: "Tibetan" },
  { code: "br", native: "Brezhoneg", english: "Breton" },
  { code: "bs", native: "Bosanski", english: "Bosnian" },
  { code: "ca", native: "Català", english: "Catalan" },
  { code: "cs", native: "Čeština", english: "Czech" },
  { code: "cy", native: "Cymraeg", english: "Welsh" },
  { code: "da", native: "Dansk", english: "Danish" },
  { code: "de", native: "Deutsch", english: "German" },
  { code: "el", native: "Ελληνικά", english: "Greek" },
  { code: "en", native: "English", english: "English" },
  { code: "es", native: "Español", english: "Spanish" },
  { code: "et", native: "Eesti", english: "Estonian" },
  { code: "eu", native: "Euskara", english: "Basque" },
  { code: "fa", native: "فارسی", english: "Persian" },
  { code: "fi", native: "Suomi", english: "Finnish" },
  { code: "fo", native: "Føroyskt", english: "Faroese" },
  { code: "fr", native: "Français", english: "French" },
  { code: "gl", native: "Galego", english: "Galician" },
  { code: "gu", native: "ગુજરાતી", english: "Gujarati" },
  { code: "ha", native: "Hausa", english: "Hausa" },
  { code: "haw", native: "ʻŌlelo Hawaiʻi", english: "Hawaiian" },
  { code: "he", native: "עברית", english: "Hebrew" },
  { code: "hi", native: "हिन्दी", english: "Hindi" },
  { code: "hr", native: "Hrvatski", english: "Croatian" },
  { code: "ht", native: "Kreyòl ayisyen", english: "Haitian Creole" },
  { code: "hu", native: "Magyar", english: "Hungarian" },
  { code: "hy", native: "Հայերեն", english: "Armenian" },
  { code: "id", native: "Bahasa Indonesia", english: "Indonesian" },
  { code: "is", native: "Íslenska", english: "Icelandic" },
  { code: "it", native: "Italiano", english: "Italian" },
  { code: "ja", native: "日本語", english: "Japanese" },
  { code: "jw", native: "Basa Jawa", english: "Javanese" },
  { code: "ka", native: "ქართული", english: "Georgian" },
  { code: "kk", native: "Қазақша", english: "Kazakh" },
  { code: "km", native: "ខ្មែរ", english: "Khmer" },
  { code: "kn", native: "ಕನ್ನಡ", english: "Kannada" },
  { code: "ko", native: "한국어", english: "Korean" },
  { code: "la", native: "Latina", english: "Latin" },
  { code: "lb", native: "Lëtzebuergesch", english: "Luxembourgish" },
  { code: "ln", native: "Lingála", english: "Lingala" },
  { code: "lo", native: "ລາວ", english: "Lao" },
  { code: "lt", native: "Lietuvių", english: "Lithuanian" },
  { code: "lv", native: "Latviešu", english: "Latvian" },
  { code: "mg", native: "Malagasy", english: "Malagasy" },
  { code: "mi", native: "Māori", english: "Maori" },
  { code: "mk", native: "Македонски", english: "Macedonian" },
  { code: "ml", native: "മലയാളം", english: "Malayalam" },
  { code: "mn", native: "Монгол", english: "Mongolian" },
  { code: "mr", native: "मराठी", english: "Marathi" },
  { code: "ms", native: "Bahasa Melayu", english: "Malay" },
  { code: "mt", native: "Malti", english: "Maltese" },
  { code: "my", native: "မြန်မာ", english: "Burmese" },
  { code: "ne", native: "नेपाली", english: "Nepali" },
  { code: "nl", native: "Nederlands", english: "Dutch" },
  { code: "nn", native: "Nynorsk", english: "Norwegian Nynorsk" },
  { code: "no", native: "Norsk", english: "Norwegian" },
  { code: "oc", native: "Occitan", english: "Occitan" },
  { code: "pa", native: "ਪੰਜਾਬੀ", english: "Punjabi" },
  { code: "pl", native: "Polski", english: "Polish" },
  { code: "ps", native: "پښتو", english: "Pashto" },
  { code: "pt", native: "Português", english: "Portuguese" },
  { code: "ro", native: "Română", english: "Romanian" },
  { code: "ru", native: "Русский", english: "Russian" },
  { code: "sa", native: "संस्कृतम्", english: "Sanskrit" },
  { code: "sd", native: "سنڌي", english: "Sindhi" },
  { code: "si", native: "සිංහල", english: "Sinhala" },
  { code: "sk", native: "Slovenčina", english: "Slovak" },
  { code: "sl", native: "Slovenščina", english: "Slovenian" },
  { code: "sn", native: "ChiShona", english: "Shona" },
  { code: "so", native: "Soomaali", english: "Somali" },
  { code: "sq", native: "Shqip", english: "Albanian" },
  { code: "sr", native: "Српски", english: "Serbian" },
  { code: "su", native: "Basa Sunda", english: "Sundanese" },
  { code: "sv", native: "Svenska", english: "Swedish" },
  { code: "sw", native: "Kiswahili", english: "Swahili" },
  { code: "ta", native: "தமிழ்", english: "Tamil" },
  { code: "te", native: "తెలుగు", english: "Telugu" },
  { code: "tg", native: "Тоҷикӣ", english: "Tajik" },
  { code: "th", native: "ไทย", english: "Thai" },
  { code: "tk", native: "Türkmen", english: "Turkmen" },
  { code: "tl", native: "Tagalog", english: "Tagalog" },
  { code: "tr", native: "Türkçe", english: "Turkish" },
  { code: "tt", native: "Татарча", english: "Tatar" },
  { code: "uk", native: "Українська", english: "Ukrainian" },
  { code: "ur", native: "اردو", english: "Urdu" },
  { code: "uz", native: "Oʻzbek", english: "Uzbek" },
  { code: "vi", native: "Tiếng Việt", english: "Vietnamese" },
  { code: "yi", native: "ייִדיש", english: "Yiddish" },
  { code: "yo", native: "Yorùbá", english: "Yoruba" },
  { code: "zh", native: "中文", english: "Chinese" },
]

export const SPEECH_LANGUAGE_BY_CODE: ReadonlyMap<string, SpeechLanguage> = new Map(
  SPEECH_LANGUAGES.map((language) => [language.code, language]),
)

/**
 * Default locale for each base code. Used when a consumer wants a locale
 * instead of a base code and to pick a voice.
 */
export const PREFERRED_LOCALE: Readonly<Record<string, string>> = {
  ar: "ar-AR",
  bg: "bg-BG",
  cs: "cs-CZ",
  da: "da-DK",
  de: "de-DE",
  en: "en-US",
  es: "es-ES",
  et: "et-EE",
  fi: "fi-FI",
  fr: "fr-FR",
  hi: "hi-IN",
  hr: "hr-HR",
  hu: "hu-HU",
  it: "it-IT",
  ja: "ja-JP",
  ko: "ko-KR",
  nb: "nb-NO",
  no: "nb-NO",
  nl: "nl-NL",
  pl: "pl-PL",
  pt: "pt-BR",
  ro: "ro-RO",
  ru: "ru-RU",
  sk: "sk-SK",
  sv: "sv-SE",
  tr: "tr-TR",
  uk: "uk-UA",
  vi: "vi-VN",
  zh: "zh-CN",
}

/** Locales the live dictation engine is configured for (19 + 13). */
export const LIVE_LOCALES: readonly string[] = [
  "en-US",
  "en-GB",
  "es-US",
  "es-ES",
  "fr-FR",
  "fr-CA",
  "it-IT",
  "pt-BR",
  "pt-PT",
  "nl-NL",
  "de-DE",
  "tr-TR",
  "ru-RU",
  "ar-AR",
  "hi-IN",
  "ja-JP",
  "ko-KR",
  "vi-VN",
  "uk-UA",
  "pl-PL",
  "sv-SE",
  "cs-CZ",
  "nb-NO",
  "da-DK",
  "bg-BG",
  "fi-FI",
  "hr-HR",
  "sk-SK",
  "zh-CN",
  "hu-HU",
  "ro-RO",
  "et-EE",
]

/** Normalizes `auto`, `ru-RU`, `RU_ru` and similar values to a base code. */
export function baseLanguage(tag: string | undefined): string {
  if (!tag || tag === "auto") return ""
  const base = tag.replace(/_/g, "-").split("-")[0]?.trim().toLowerCase()
  return base ?? ""
}

export function speechLanguage(code: string | undefined): SpeechLanguage | undefined {
  return SPEECH_LANGUAGE_BY_CODE.get(baseLanguage(code))
}

/** Native label for a base code, or the code itself when it is unknown. */
export function languageLabel(code: string | undefined): string {
  const base = baseLanguage(code)
  return SPEECH_LANGUAGE_BY_CODE.get(base)?.native ?? base
}

export function preferredLocale(code: string | undefined): string | undefined {
  const base = baseLanguage(code)
  return PREFERRED_LOCALE[base] ?? LIVE_LOCALES.find((locale) => baseLanguage(locale) === base)
}

/**
 * Resolves a base code or locale to one of `supported`, falling back to
 * `LIVE_LOCALES`. `auto` omits the hint.
 */
export function resolveLiveLanguage(
  value: string | undefined,
  supported: readonly string[] = LIVE_LOCALES,
): string | undefined {
  if (!value || value === "auto") return undefined

  const pool = supported.length > 0 ? supported : LIVE_LOCALES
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

  throw new Error(`Live dictation does not support the language "${value}".`)
}

const liveAliases: Readonly<Record<string, string>> = { nb: "no" }
const liveCodes = new Set(
  LIVE_LOCALES.map((locale) => {
    const base = baseLanguage(locale)
    return liveAliases[base] ?? base
  }),
)

/** Speech languages covered by `LIVE_LOCALES`. */
export const LIVE_LANGUAGES: readonly SpeechLanguage[] = SPEECH_LANGUAGES.filter((language) =>
  liveCodes.has(language.code),
)

/** Speech languages supported by whisper.cpp and WhisperX. */
export const WHISPER_LANGUAGES: readonly SpeechLanguage[] = SPEECH_LANGUAGES

/** Languages the plugin interface itself is translated into. */
export const UI_LOCALES = ["auto", "es", "en", "pt", "ru", "zh", "fr"] as const

export type UiLocale = (typeof UI_LOCALES)[number]

/** Native name of each interface language, shown in the selector. */
export const UI_LOCALE_LABELS: Readonly<Record<string, string>> = {
  es: "Español",
  en: "English",
  pt: "Português",
  ru: "Русский",
  zh: "中文",
  fr: "Français",
}

export function uiLocale(tag: string | undefined): UiLocale {
  const base = baseLanguage(tag)
  return (UI_LOCALES as readonly string[]).includes(base) ? (base as UiLocale) : "auto"
}
