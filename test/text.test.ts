import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeUnicode, inspect, splitLines } from "../src/text.ts";

const facts = (bytes: Buffer) => {
  const info = inspect(bytes);
  return info === null
    ? null
    : [info.encoding, info.bom, info.eol, info.finalNewline];
};

test("detects encodings and byte order marks", () => {
  assert.deepEqual(facts(Buffer.from("a\n")), ["ascii", false, "lf", true]);
  assert.deepEqual(facts(Buffer.from("é")), ["utf-8", false, "none", false]);
  assert.deepEqual(facts(Buffer.from("\ufeffa\r\n")), [
    "utf-8",
    true,
    "crlf",
    true,
  ]);
  assert.deepEqual(facts(Buffer.from("caf\u00e9\n", "latin1")), [
    "legacy",
    false,
    "lf",
    true,
  ]);
  for (const encoding of ["utf-16le", "utf-16be"] as const) {
    for (const bom of [true, false]) {
      assert.deepEqual(facts(encodeUnicode("héllo\r\n", encoding, bom)), [
        encoding,
        bom,
        "crlf",
        true,
      ]);
    }
  }
});

test("detects line ending styles", () => {
  assert.equal(inspect(Buffer.from("a\r\nb\n"))?.eol, "mixed");
  assert.equal(inspect(Buffer.from("a\rb\r"))?.eol, "cr");
  assert.equal(inspect(Buffer.from("a\rb\n"))?.eol, "lf");
  assert.equal(inspect(Buffer.from(""))?.eol, "none");
});

test("treats data that is not text as binary", () => {
  assert.equal(inspect(Buffer.from([1, 2, 0, 3, 0, 0, 5])), null);
  assert.equal(inspect(Buffer.from([0xff, 0xfe, 0x00])), null);
  // UTF-32 LE starts like UTF-16 LE.
  assert.equal(inspect(Buffer.from([0xff, 0xfe, 0, 0, 0x61, 0, 0, 0])), null);
  assert.equal(
    inspect(Buffer.from([0x89, 0x50, 1, 2, 3, 4, 0xff, 0xd8])),
    null,
  );
  // A lone surrogate.
  assert.equal(inspect(Buffer.from([0xff, 0xfe, 0x00, 0xd8])), null);
});

test("splits lines without losing characters", () => {
  for (const text of ["", "a", "a\n", "a\r\nb", "\n\n", "a\rb\r\nc\n"]) {
    const joined = splitLines(text, "lf")
      .map(({ content, eol }) => content + eol)
      .join("");
    assert.equal(joined, text);
  }
  assert.equal(splitLines("a\rb\r", "cr").length, 2);
});
