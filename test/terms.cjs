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

const { normalizeTerms, mergeTerms, buildWhisperPrompt, buildHotwords, termCount } = loadTs(
  join(root, "src", "terms.ts"),
)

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

test("normalizeTerms splits, trims and deduplicates", () => {
  const terms = normalizeTerms(" opencode, whisper.cpp ; ffmpeg\nopencode ,  --max-tokens ")
  const expected = ["opencode", "whisper.cpp", "ffmpeg", "--max-tokens"]
  if (JSON.stringify(terms) !== JSON.stringify(expected)) {
    throw new Error(JSON.stringify(terms))
  }
})

test("normalizeTerms ignores empty input", () => {
  if (normalizeTerms("").length !== 0) throw new Error("empty")
  if (normalizeTerms(undefined).length !== 0) throw new Error("undefined")
  if (termCount(" , ; \n ") !== 0) throw new Error("separators")
})

test("normalizeTerms caps the list", () => {
  const input = Array.from({ length: 100 }, (_, index) => `term-${index}`).join(", ")
  const terms = normalizeTerms(input)
  if (terms.length !== 60) throw new Error(`count ${terms.length}`)
})

test("mergeTerms adds project terms after global terms", () => {
  const terms = mergeTerms("opencode, whisper", "whisper, ffmpeg")
  if (JSON.stringify(terms) !== JSON.stringify(["opencode", "whisper", "ffmpeg"])) {
    throw new Error(JSON.stringify(terms))
  }
})

test("buildWhisperPrompt wraps the list", () => {
  if (buildWhisperPrompt("") !== "") throw new Error("empty")
  const prompt = buildWhisperPrompt("opencode, --max-tokens")
  if (prompt !== "Glossary: opencode, --max-tokens.") throw new Error(prompt)
})

test("buildHotwords joins the list", () => {
  if (buildHotwords("") !== "") throw new Error("empty")
  if (buildHotwords("opencode, --max-tokens") !== "opencode, --max-tokens") throw new Error("hotwords")
})

if (failures > 0) process.exit(1)
