import assert from "node:assert/strict";
import { test } from "node:test";
import { newInvisibles } from "../src/invisible.ts";

const points = (before: string, after: string) =>
  newInvisibles(before, after).map(({ codePoint }) => codePoint);

test("reports new characters with their place", () => {
  assert.deepEqual(newInvisibles("a\n", "a\nif (x\u200b) {\u202e\n"), [
    {
      codePoint: "U+200B",
      name: "zero width space",
      locations: [{ line: 2, column: 6 }],
    },
    {
      codePoint: "U+202E",
      name: "right-to-left override",
      locations: [{ line: 2, column: 10 }],
    },
  ]);
});

test("ignores characters that were there before", () => {
  assert.deepEqual(points("a\u00a0b\n", "a\u00a0c\nd\n"), []);
  assert.deepEqual(points("x\u200b\n", "y\nx\u200b\n"), []);
  assert.deepEqual(points("x\u200b\n", "x\u200b\nx\u200b\n"), ["U+200B"]);
});

test("accepts characters that do their normal job", () => {
  for (const text of [
    "👩‍💻 family 👨‍👩‍👧 ❤️ ✔️ 1️⃣",
    "👩🏽‍💻",
    "می‌خواهم",
    "क्‍ष",
    "🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}",
    "plain\ttext\f",
  ]) {
    assert.deepEqual(points("", text), [], text);
  }
});

test("reports the same characters out of place", () => {
  assert.deepEqual(points("", "a\u200db"), ["U+200D"]);
  assert.deepEqual(points("", "a\ufe0f"), ["U+FE0F"]);
  assert.deepEqual(points("", "a\u{e0041}"), ["U+E0041"]);
  assert.deepEqual(points("", "a\u{e0101}"), ["U+E0101"]);
  assert.deepEqual(points("", "a\u001b[8m"), ["U+001B"]);
  assert.deepEqual(points("", "x\ufeff"), ["U+FEFF"]);
});
