#!/usr/bin/env node
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const ts = require("typescript")

const root = join(__dirname, "..")

function loadTs(file) {
  const source = readFileSync(file, "utf8")
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
  const module = { exports: {} }
  new Function("exports", "module", "require", output)(module.exports, module, require)
  return module.exports
}

const {
  SPEECH_LANGUAGES,
  LIVE_LANGUAGES,
  LIVE_LOCALES,
  baseLanguage,
  languageLabel,
  preferredLocale,
  uiLocale,
  UI_LOCALES,
} = loadTs(join(root, "src", "languages.ts"))

let failures = 0

function test(name, fn) {
  try {
    fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`FAIL - ${name}: ${error.message}`)
    failures++
  }
}

test("the whisper catalog has 99 unique languages", () => {
  if (SPEECH_LANGUAGES.length !== 99) throw new Error(`count ${SPEECH_LANGUAGES.length}`)
  const codes = new Set(SPEECH_LANGUAGES.map((language) => language.code))
  if (codes.size !== SPEECH_LANGUAGES.length) throw new Error("duplicate code")
  for (const language of SPEECH_LANGUAGES) {
    if (!/^[a-z]{2,3}$/.test(language.code)) throw new Error(`bad code ${language.code}`)
    if (!language.native || !language.english) throw new Error(`missing label ${language.code}`)
  }
})

test("the catalog includes Russian, Chinese and French", () => {
  for (const code of ["ru", "zh", "fr"]) {
    if (!SPEECH_LANGUAGES.some((language) => language.code === code)) {
      throw new Error(`missing ${code}`)
    }
  }
})

test("the live engine exposes its 32 production locales", () => {
  if (LIVE_LOCALES.length !== 32) throw new Error(`locales ${LIVE_LOCALES.length}`)
  for (const locale of ["ru-RU", "zh-CN", "fr-FR"]) {
    if (!LIVE_LOCALES.includes(locale)) throw new Error(`missing ${locale}`)
  }
  const codes = new Set(LIVE_LANGUAGES.map((language) => language.code))
  for (const code of ["ru", "zh", "fr", "es", "en", "pt", "de", "no"]) {
    if (!codes.has(code)) throw new Error(`missing live language ${code}`)
  }
})

test("baseLanguage normalizes auto and regional tags", () => {
  if (baseLanguage("ru-RU") !== "ru") throw new Error("ru-RU")
  if (baseLanguage("zh_CN") !== "zh") throw new Error("zh_CN")
  if (baseLanguage("auto") !== "") throw new Error("auto")
  if (baseLanguage(undefined) !== "") throw new Error("undefined")
})

test("preferredLocale picks the default regional variant", () => {
  if (preferredLocale("ru") !== "ru-RU") throw new Error("ru")
  if (preferredLocale("zh") !== "zh-CN") throw new Error("zh")
  if (preferredLocale("fr") !== "fr-FR") throw new Error("fr")
  if (preferredLocale("no") !== "nb-NO") throw new Error("no")
})

test("languageLabel uses the native name", () => {
  if (languageLabel("ru-RU") !== "Русский") throw new Error(languageLabel("ru-RU"))
  if (languageLabel("zh") !== "中文") throw new Error(languageLabel("zh"))
  if (languageLabel("fr") !== "Français") throw new Error(languageLabel("fr"))
})

test("uiLocale accepts the translated interfaces only", () => {
  for (const code of ["es", "en", "pt", "ru", "zh", "fr"]) {
    if (!UI_LOCALES.includes(code)) throw new Error(`missing ${code}`)
    if (uiLocale(`${code}-XX`) !== code) throw new Error(`uiLocale ${code}`)
  }
  if (uiLocale("de-DE") !== "auto") throw new Error("unknown locale must be auto")
})

if (failures > 0) process.exit(1)
