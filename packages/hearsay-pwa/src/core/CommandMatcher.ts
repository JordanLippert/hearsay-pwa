import type { IntentDefinition, VoiceResult } from "./types.js";

interface CompiledPattern {
  intent: string;
  regex: RegExp;
  paramNames: string[];
}

/**
 * Text folded for matching (lowercase, diacritics removed) plus, for every UTF-16 unit
 * of `folded`, the range of the original character it came from. Folding goes one
 * character at a time so a match in the folded text maps back to the original.
 */
interface FoldedText {
  folded: string;
  starts: number[];
  ends: number[];
}

function foldChar(char: string): string {
  return char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function fold(text: string): FoldedText {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  for (const char of text) {
    const start = index;
    index += char.length;
    const foldedChar = foldChar(char);
    if (foldedChar === "") {
      // A lone combining mark (text in decomposed form) belongs to the character
      // before it: widen that character's range so a param keeps its accent.
      if (ends.length > 0) ends[ends.length - 1] = index;
      continue;
    }
    for (let i = 0; i < foldedChar.length; i++) {
      starts.push(start);
      ends.push(index);
    }
    folded += foldedChar;
  }
  return { folded, starts, ends };
}

// Whitespace and the sentence punctuation Whisper puts around an utterance. Brackets,
// quotes and symbols such as % or # are left alone: they can belong to a param
// ("50%", "maçã (grande)").
const EDGE = String.raw`[\s.,;:!?¿¡…\-–—]`;
// Group 1: what precedes the core, group 2: the core.
const EDGES = new RegExp(`^(${EDGE}*)(.*?)${EDGE}*$`, "su");

function splitEdges(text: string): { leading: number; core: string } {
  const [, lead, core] = EDGES.exec(text)!;
  return { leading: lead.length, core };
}

function compilePattern(intent: string, pattern: string): CompiledPattern {
  const paramNames: string[] = [];
  const source = splitEdges(pattern)
    .core.split(/(\{[a-zA-Z_]+\})/g)
    .map((part) => {
      const match = part.match(/^\{([a-zA-Z_]+)\}$/);
      if (match) {
        paramNames.push(match[1]);
        return "(.+)";
      }
      return fold(part).folded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  // d: param group indices, to cut params from the original text. s: a param may span
  // a line break.
  return { intent, regex: new RegExp(`^${source}$`, "dsu"), paramNames };
}

/**
 * Matches a transcription against intent patterns, in declaration order (first match
 * wins, no fuzzy matching). Case, diacritics, and whitespace or sentence punctuation
 * at the edges are ignored; anything inside is kept. Params are cut from the original
 * transcription, so they keep its accents and capitalisation.
 *
 * Patterns come from developer-authored `IntentDefinition[]` config, never from
 * transcribed voice input — `match()`'s `text` argument is only ever tested against
 * compiled patterns, never compiled into one itself.
 */
export class CommandMatcher {
  private compiled: CompiledPattern[];

  constructor(intents: IntentDefinition[]) {
    this.compiled = intents.flatMap((intent) =>
      intent.patterns.map((pattern) => compilePattern(intent.intent, pattern)),
    );
  }

  match(text: string): VoiceResult {
    const { leading, core } = splitEdges(text);
    if (core.length === 0) {
      return { status: "no_speech" };
    }

    const { folded, starts, ends } = fold(core);
    for (const { intent, regex, paramNames } of this.compiled) {
      const result = regex.exec(folded);
      if (result) {
        const params: Record<string, string> = {};
        paramNames.forEach((name, i) => {
          // Param groups are not optional, so they always have indices.
          const [from, to] = result.indices![i + 1]!;
          params[name] = text.slice(leading + starts[from], leading + ends[to - 1]).trim();
        });
        return { status: "matched", text, intent, params };
      }
    }

    return { status: "no_match", text };
  }
}
