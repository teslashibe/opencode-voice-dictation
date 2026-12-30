"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.UI_LOCALE_LABELS = exports.UI_LOCALES = exports.WHISPER_LANGUAGES = exports.LIVE_LANGUAGES = exports.LIVE_LOCALES = exports.PREFERRED_LOCALE = exports.SPEECH_LANGUAGE_BY_CODE = exports.SPEECH_LANGUAGES = void 0;
exports.baseLanguage = baseLanguage;
exports.speechLanguage = speechLanguage;
exports.languageLabel = languageLabel;
exports.preferredLocale = preferredLocale;
exports.uiLocale = uiLocale;
/** Every language whisper.cpp and WhisperX can transcribe. */
exports.SPEECH_LANGUAGES = [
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
];
exports.SPEECH_LANGUAGE_BY_CODE = new Map(exports.SPEECH_LANGUAGES.map((language) => [language.code, language]));
/**
 * Default locale for each base code. Used when an engine wants a locale
 * instead of a base code (live transcription) and to pick a voice.
 */
exports.PREFERRED_LOCALE = {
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
};
/** Locales the live engine transcribes out of the box (19 + 13). */
exports.LIVE_LOCALES = [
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
];
/** Normalizes `auto`, `ru-RU`, `RU_ru` and similar values to a base code. */
function baseLanguage(tag) {
    if (!tag || tag === "auto")
        return "";
    const base = tag.replace(/_/g, "-").split("-")[0]?.trim().toLowerCase();
    return base ?? "";
}
function speechLanguage(code) {
    return exports.SPEECH_LANGUAGE_BY_CODE.get(baseLanguage(code));
}
/** Native label for a base code, or the code itself when it is unknown. */
function languageLabel(code) {
    const base = baseLanguage(code);
    return exports.SPEECH_LANGUAGE_BY_CODE.get(base)?.native ?? base;
}
function preferredLocale(code) {
    const base = baseLanguage(code);
    return exports.PREFERRED_LOCALE[base] ?? exports.LIVE_LOCALES.find((locale) => baseLanguage(locale) === base);
}
const liveAliases = { nb: "no" };
const liveCodes = new Set(exports.LIVE_LOCALES.map((locale) => {
    const base = baseLanguage(locale);
    return liveAliases[base] ?? base;
}));
/** Speech languages the live engine supports. */
exports.LIVE_LANGUAGES = exports.SPEECH_LANGUAGES.filter((language) => liveCodes.has(language.code));
/** Speech languages supported by whisper.cpp and WhisperX. */
exports.WHISPER_LANGUAGES = exports.SPEECH_LANGUAGES;
/** Languages the plugin interface itself is translated into. */
exports.UI_LOCALES = ["auto", "es", "en", "pt", "ru", "zh", "fr"];
/** Native name of each interface language, shown in the selector. */
exports.UI_LOCALE_LABELS = {
    es: "Español",
    en: "English",
    pt: "Português",
    ru: "Русский",
    zh: "中文",
    fr: "Français",
};
function uiLocale(tag) {
    const base = baseLanguage(tag);
    return exports.UI_LOCALES.includes(base) ? base : "auto";
}
