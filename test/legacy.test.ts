import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalLegacyName,
  decodeLegacy,
  encodeLegacy,
  LEGACY_ENCODINGS,
  matchLegacyEncodings,
} from "../src/legacy.ts";

test("every single-byte encoding round-trips all of its characters", () => {
  const multiByte = ["shift_jis", "euc-jp", "gbk", "big5", "euc-kr"];
  for (const encoding of LEGACY_ENCODINGS) {
    if (multiByte.includes(encoding)) continue;
    let checked = 0;
    for (let byte = 0; byte < 256; byte++) {
      const bytes = Buffer.from([byte]);
      const text = decodeLegacy(bytes, encoding);
      if (text === null) continue;
      assert.deepEqual(encodeLegacy(text, encoding), bytes, encoding);
      checked++;
    }
    assert.ok(checked > 200, `${encoding}: ${checked}`);
  }
});

test("decodes the upper control range of windows-1252", () => {
  const bytes = Buffer.from([0x80, 0x93, 0x94, 0x99, 0xe9]);
  assert.equal(decodeLegacy(bytes, "windows-1252"), "€“”™é");
  assert.deepEqual(encodeLegacy("€“”™é", "windows-1252"), bytes);
});

test("round-trips multi-byte encodings", () => {
  const samples = {
    shift_jis: "日本語テスト",
    "euc-jp": "日本語テスト",
    gbk: "中文测试",
    big5: "中文測試",
    "euc-kr": "한국어",
  };
  for (const [encoding, text] of Object.entries(samples)) {
    const bytes = encodeLegacy(`x ${text}\n`, encoding);
    assert.ok(bytes !== null, encoding);
    assert.equal(decodeLegacy(bytes, encoding), `x ${text}\n`);
  }
});

test("refuses characters the encoding cannot store", () => {
  assert.equal(encodeLegacy("日", "windows-1252"), null);
  assert.equal(encodeLegacy("😀", "shift_jis"), null);
});

test("finds the encoding from lines nobody edited", () => {
  const text = "// Привет\n// строка\nx = 1\n";
  const bytes = encodeLegacy(text, "windows-1251");
  assert.ok(bytes !== null);
  assert.deepEqual(matchLegacyEncodings(bytes, `${text}// новая\n`), [
    "windows-1251",
  ]);
  assert.deepEqual(matchLegacyEncodings(bytes, "nothing alike é\n"), []);
});

test("accepts aliases and rejects Unicode encodings", () => {
  assert.equal(canonicalLegacyName("latin1"), "windows-1252");
  assert.equal(canonicalLegacyName("cp1251"), "windows-1251");
  assert.equal(canonicalLegacyName("utf-8"), null);
  assert.equal(canonicalLegacyName("nonsense"), null);
});
