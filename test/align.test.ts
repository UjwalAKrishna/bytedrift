import assert from "node:assert/strict";
import { test } from "node:test";
import { alignLines } from "../src/align.ts";

const align = (before: string, after: string) => [
  ...(alignLines([...before], [...after]) ?? []),
];

test("pairs unchanged lines around edits", () => {
  assert.deepEqual(align("abc", "abc"), [0, 1, 2]);
  assert.deepEqual(align("abc", "aXc"), [0, -1, 2]);
  assert.deepEqual(align("abcd", "bXd"), [1, -1, 3]);
  assert.deepEqual(align("", "ab"), [-1, -1]);
  assert.deepEqual(align("ab", ""), []);
  assert.deepEqual(align("aab", "ab"), [0, 2]);
});

test("gives up on changes that are too large", () => {
  const before = Array.from({ length: 5000 }, (_, i) => `a${i}`);
  const after = Array.from({ length: 5000 }, (_, i) => `b${i}`);
  assert.equal(alignLines(before, after), null);
});
