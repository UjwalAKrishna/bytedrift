/** Decoding and encoding of text stored in a legacy (non-Unicode) encoding. */

/** WHATWG labels, in the order they are tried. */
export const LEGACY_ENCODINGS = [
  "windows-1252",
  "iso-8859-15",
  "windows-1250",
  "iso-8859-2",
  "windows-1251",
  "koi8-r",
  "koi8-u",
  "ibm866",
  "iso-8859-5",
  "windows-1253",
  "windows-1254",
  "windows-1255",
  "windows-1256",
  "windows-1257",
  "windows-1258",
  "macintosh",
  "shift_jis",
  "euc-jp",
  "gbk",
  "big5",
  "euc-kr",
] as const;

const MULTI_BYTE = new Set(["shift_jis", "euc-jp", "gbk", "big5", "euc-kr"]);

// Bytes 0x80 to 0x9F of windows-1252. Some Node.js 22 releases decode them as Latin-1.
const WINDOWS_1252_HIGH =
  "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f" +
  "\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";

/** Returns the canonical name, or null when the encoding is unknown or a Unicode one. */
export function canonicalLegacyName(label: string): string | null {
  try {
    const name = new TextDecoder(label).encoding;
    return (LEGACY_ENCODINGS as readonly string[]).includes(name) ? name : null;
  } catch {
    return null;
  }
}

const tables = new Map<string, (string | null)[]>();

/**
 * Characters of bytes 0x80 to 0xFF in a single-byte encoding. Bytes below 0x80 are
 * ASCII and never go through TextDecoder: Node.js 22 swaps control characters in ibm866.
 */
function highTable(encoding: string): (string | null)[] {
  const cached = tables.get(encoding);
  if (cached !== undefined) return cached;
  const decoder = new TextDecoder(encoding, { fatal: true });
  const table = Array.from({ length: 128 }, (_, index) => {
    if (encoding === "windows-1252" && index < 32) {
      return WINDOWS_1252_HIGH[index] ?? null;
    }
    try {
      return decoder.decode(Uint8Array.of(0x80 + index));
    } catch {
      return null;
    }
  });
  tables.set(encoding, table);
  return table;
}

/** Returns null when the bytes are not valid in the encoding. */
export function decodeLegacy(bytes: Buffer, encoding: string): string | null {
  if (MULTI_BYTE.has(encoding)) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }
  const table = highTable(encoding);
  let valid = true;
  const text = bytes.toString("latin1").replace(/[\x80-\xff]/g, (char) => {
    const decoded = table[char.charCodeAt(0) - 0x80] ?? null;
    if (decoded === null) valid = false;
    return decoded ?? "";
  });
  return valid ? text : null;
}

const encoders = new Map<string, Map<string, Buffer>>();

function encoderFor(encoding: string): Map<string, Buffer> {
  const cached = encoders.get(encoding);
  if (cached !== undefined) return cached;
  const map = new Map<string, Buffer>();
  const add = (...bytes: number[]) => {
    const buffer = Buffer.from(bytes);
    const text = decodeLegacy(buffer, encoding);
    if (text !== null && [...text].length === 1 && !map.has(text)) {
      map.set(text, buffer);
    }
  };
  for (let byte = 0x80; byte <= 0xff; byte++) add(byte);
  if (MULTI_BYTE.has(encoding)) {
    for (let lead = 0x81; lead <= 0xfe; lead++) {
      for (let trail = 0x40; trail <= 0xfe; trail++) add(lead, trail);
    }
  }
  encoders.set(encoding, map);
  return map;
}

/** Returns null when a character has no representation in the encoding. */
export function encodeLegacy(text: string, encoding: string): Buffer | null {
  const map = encoderFor(encoding);
  const parts: Buffer[] = [];
  for (const run of text.match(/[\0-\x7f]+|[^\0-\x7f]/gu) ?? []) {
    if (run.charCodeAt(0) < 0x80) {
      parts.push(Buffer.from(run, "latin1"));
      continue;
    }
    const bytes = map.get(run);
    if (bytes === undefined) return null;
    parts.push(bytes);
  }
  return Buffer.concat(parts);
}

const hasNonAscii = (text: string): boolean => /[^\0-\x7f]/.test(text);
const splitLines = (text: string): string[] => text.split(/\r\n|\n|\r/);

/**
 * Works out which legacy encodings explain the bytes, given a Unicode version of
 * almost the same text: lines with non-ASCII characters that nobody edited must
 * decode to the same line. Returns every encoding that explains the most lines,
 * or an empty list when none explains any.
 */
export function matchLegacyEncodings(
  legacy: Buffer,
  unicodeText: string,
): string[] {
  const known = new Set(splitLines(unicodeText).filter(hasNonAscii));
  let best = 0;
  let names: string[] = [];
  for (const encoding of LEGACY_ENCODINGS) {
    const text = decodeLegacy(legacy, encoding);
    if (text === null) continue;
    const score = splitLines(text).filter((line) => known.has(line)).length;
    if (score > best) {
      best = score;
      names = [encoding];
    } else if (score === best && score > 0) {
      names.push(encoding);
    }
  }
  return names;
}
