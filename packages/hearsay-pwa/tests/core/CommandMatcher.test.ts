import { test, expect } from "bun:test";
import { CommandMatcher } from "../../src/core/CommandMatcher";

const matcher = new CommandMatcher([
  { intent: "add_item", patterns: ["adicionar {item}", "add {item}"] },
  { intent: "remove_item", patterns: ["remover {item}"] },
  { intent: "confirm", patterns: ["confirmar", "confirm"] },
]);

test("matches a pattern with a captured param", () => {
  const result = matcher.match("adicionar três maçãs");
  expect(result).toEqual({
    status: "matched",
    text: "adicionar três maçãs",
    intent: "add_item",
    params: { item: "três maçãs" },
  });
});

test("is case-insensitive and trims whitespace", () => {
  const result = matcher.match("  ADICIONAR Pão  ");
  expect(result).toEqual({
    status: "matched",
    text: "  ADICIONAR Pão  ",
    intent: "add_item",
    params: { item: "Pão" },
  });
});

test("matches a pattern with no placeholder", () => {
  const result = matcher.match("confirmar");
  expect(result).toEqual({
    status: "matched",
    text: "confirmar",
    intent: "confirm",
    params: {},
  });
});

test("returns no_match when nothing fits", () => {
  const result = matcher.match("que horas são");
  expect(result).toEqual({ status: "no_match", text: "que horas são" });
});

test("returns no_speech for empty text", () => {
  expect(matcher.match("")).toEqual({ status: "no_speech" });
  expect(matcher.match("   ")).toEqual({ status: "no_speech" });
});

test("ignores case and accents in both the pattern and the transcription", () => {
  const music = new CommandMatcher([{ intent: "next_track", patterns: ["proxima musica"] }]);
  expect(music.match("Próxima Música")).toEqual({
    status: "matched",
    text: "Próxima Música",
    intent: "next_track",
    params: {},
  });
});

test("strips punctuation and whitespace at the edges of the transcription", () => {
  expect(matcher.match(" Adicionar três maçãs.")).toEqual({
    status: "matched",
    text: " Adicionar três maçãs.",
    intent: "add_item",
    params: { item: "três maçãs" },
  });
  expect(matcher.match("¡Confirmar!")).toMatchObject({ status: "matched", intent: "confirm" });
});

test("keeps punctuation inside the transcription", () => {
  expect(matcher.match("adicionar arroz, feijão e pão.")).toMatchObject({
    status: "matched",
    params: { item: "arroz, feijão e pão" },
  });
});

test("params keep the original accents and capitalisation", () => {
  expect(matcher.match("ADICIONAR Três Maçãs")).toMatchObject({
    status: "matched",
    params: { item: "Três Maçãs" },
  });
});

test("a param ending in a decomposed accent keeps the accent", () => {
  // "maçã" written with combining marks (NFD), as some keyboards and engines emit it.
  const decomposed = "adicionar maçã";
  expect(matcher.match(decomposed)).toMatchObject({
    status: "matched",
    params: { item: "maçã" },
  });
});

test("a pattern written with edge punctuation still matches", () => {
  const time = new CommandMatcher([{ intent: "time", patterns: ["Que horas são?"] }]);
  expect(time.match("que horas sao")).toMatchObject({ status: "matched", intent: "time" });
});

test("a transcription that is only punctuation is no_speech", () => {
  expect(matcher.match(".")).toEqual({ status: "no_speech" });
  expect(matcher.match(" ... ")).toEqual({ status: "no_speech" });
});

test("intents are tried in declaration order and the first match wins", () => {
  const ordered = new CommandMatcher([
    { intent: "specific", patterns: ["tocar musica {name}"] },
    { intent: "generic", patterns: ["tocar {anything}"] },
  ]);
  expect(ordered.match("Tocar música Garota de Ipanema")).toMatchObject({
    intent: "specific",
    params: { name: "Garota de Ipanema" },
  });
});

test("brackets, quotes and symbols at the edges stay part of the param", () => {
  const settings = new CommandMatcher([
    { intent: "volume", patterns: ["volume {level}"] },
    { intent: "add_item", patterns: ["adicionar {item}"] },
  ]);
  expect(settings.match("Volume 50%.")).toMatchObject({ params: { level: "50%" } });
  expect(settings.match("adicionar maçã (grande)")).toMatchObject({ params: { item: "maçã (grande)" } });
  expect(settings.match('adicionar "pão de queijo"')).toMatchObject({ params: { item: '"pão de queijo"' } });
});

test("maps several params, astral characters and a line break back to the original text", () => {
  const move = new CommandMatcher([{ intent: "move", patterns: ["mover {what} para {where}"] }]);
  expect(move.match("Mover 😀\nCafé para Área ß!")).toMatchObject({
    status: "matched",
    params: { what: "😀\nCafé", where: "Área ß" },
  });
});
