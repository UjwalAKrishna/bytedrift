/** Byte conventions of a file: encoding, byte order mark, line endings, final newline. */

export type Encoding = "ascii" | "utf-8" | "utf-16le" | "utf-16be" | "legacy";
export type EolStyle = "none" | "lf" | "crlf" | "cr" | "mixed";

export interface EolCounts {
  lf: number;
  crlf: number;
  cr: number;
}

export interface TextInfo {
  encoding: Encoding;
  bom: boolean;
  /** Text without the BOM. Legacy bytes are mapped one to one to U+0000 to U+00FF. */
  text: string;
  eol: EolStyle;
  counts: EolCounts;
  finalNewline: boolean;
}

export function countEols(text: string): EolCounts {
  const counts = { lf: 0, crlf: 0, cr: 0 };
  for (const [eol] of text.matchAll(/\r\n|\n|\r/g)) {
    if (eol === "\r\n") counts.crlf++;
    else if (eol === "\n") counts.lf++;
    else counts.cr++;
  }
  return counts;
}

/** A lone CR counts as a line ending only in files without any LF. */
export function eolStyle({ lf, crlf, cr }: EolCounts): EolStyle {
  if (lf > 0 && crlf > 0) return "mixed";
  if (lf > 0) return "lf";
  if (crlf > 0) return "crlf";
  return cr > 0 ? "cr" : "none";
}

function describeText(
  encoding: Encoding,
  bom: boolean,
  text: string,
): TextInfo {
  const counts = countEols(text);
  const eol = eolStyle(counts);
  return {
    encoding,
    bom,
    text,
    counts,
    eol,
    finalNewline: text.endsWith(eol === "cr" ? "\r" : "\n"),
  };
}

function decodeUtf16(bytes: Buffer, bigEndian: boolean): string | null {
  if (bytes.length % 2 !== 0) return null;
  const text = (bigEndian ? Buffer.from(bytes).swap16() : bytes).toString(
    "utf16le",
  );
  return text.isWellFormed() && !text.includes("\0") ? text : null;
}

/** Text in a Latin script has a NUL in nearly every other byte of UTF-16. */
function guessUtf16(bytes: Buffer): "utf-16le" | "utf-16be" | null {
  if (bytes.length % 2 !== 0) return null;
  let even = 0;
  let odd = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) i % 2 === 0 ? even++ : odd++;
  }
  const half = bytes.length / 2;
  if (even === 0 && odd / half > 0.4) return "utf-16le";
  if (odd === 0 && even / half > 0.4) return "utf-16be";
  return null;
}

function hasManyControls(bytes: Buffer): boolean {
  let controls = 0;
  for (const byte of bytes) {
    if ((byte < 0x20 && (byte < 0x09 || byte > 0x0d)) || byte === 0x7f) {
      controls++;
    }
  }
  return controls * 100 > bytes.length;
}

/** Returns null for binary data. */
export function inspect(bytes: Buffer): TextInfo | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const body = bytes.subarray(3);
    const text = decodeUtf8(body);
    return text === null || text.includes("\0")
      ? null
      : describeText("utf-8", true, text);
  }
  const marked =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : null;
  if (marked !== null) {
    const text = decodeUtf16(bytes.subarray(2), marked === "utf-16be");
    return text === null ? null : describeText(marked, true, text);
  }
  if (bytes.includes(0)) {
    const guess = guessUtf16(bytes);
    const text =
      guess === null ? null : decodeUtf16(bytes, guess === "utf-16be");
    return guess === null || text === null
      ? null
      : describeText(guess, false, text);
  }
  const text = decodeUtf8(bytes);
  if (text !== null) {
    const ascii = text.length === bytes.length;
    return describeText(ascii ? "ascii" : "utf-8", false, text);
  }
  if (hasManyControls(bytes)) return null;
  return describeText("legacy", false, bytes.toString("latin1"));
}

function decodeUtf8(bytes: Buffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return null;
  }
}

/** Encodes Unicode text. Legacy encodings are handled in legacy.ts. */
export function encodeUnicode(
  text: string,
  encoding: Exclude<Encoding, "legacy">,
  bom: boolean,
): Buffer {
  const full = bom ? `\ufeff${text}` : text;
  if (encoding === "utf-16le") return Buffer.from(full, "utf16le");
  if (encoding === "utf-16be") return Buffer.from(full, "utf16le").swap16();
  return Buffer.from(full, "utf8");
}

export interface Line {
  content: string;
  /** Empty for a last line without a newline. */
  eol: string;
}

/** Splits at LF and CRLF, or at CR when the file uses only CR. */
export function splitLines(text: string, style: EolStyle): Line[] {
  const pattern = style === "cr" ? /\r/g : /\r?\n/g;
  const lines: Line[] = [];
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    lines.push({ content: text.slice(start, match.index), eol: match[0] });
    start = match.index + match[0].length;
  }
  if (start < text.length) lines.push({ content: text.slice(start), eol: "" });
  return lines;
}
