/** Works out and writes the bytes that restore a file's original conventions. */
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { alignLines } from "./align.ts";
import { compareText, type Kind, normaliseEols } from "./compare.ts";
import { decodeLegacy, encodeLegacy, matchLegacyEncodings } from "./legacy.ts";
import {
  countEols,
  encodeUnicode,
  eolStyle,
  inspect,
  type Line,
  splitLines,
  type TextInfo,
} from "./text.ts";

export type Plan = { bytes: Buffer } | { reason: string };

export interface FixInput {
  before: { bytes: Buffer; info: TextInfo };
  /** The file on disk. */
  disk: { bytes: Buffer; info: TextInfo };
  /** Kinds to restore. */
  kinds: ReadonlySet<Kind>;
  /** Kinds the user does not care about. */
  skip: ReadonlySet<Kind>;
  /** Whether git turns CRLF into LF when a file with this content is added here. */
  normalises: (info: TextInfo) => boolean;
  /** Set to write the line endings that git would check out. */
  checkoutEol: "lf" | "crlf" | null;
  /** From --legacy-encoding. */
  legacyEncoding: string | null;
}

const EOL = { lf: "\n", crlf: "\r\n", cr: "\r" } as const;

class Refusal extends Error {}

/** Legacy names to try: the one given, or every one that explains the file. */
function legacyNames(
  bytes: Buffer,
  unicodeText: string,
  given: string | null,
): string[] {
  const names =
    given === null ? matchLegacyEncodings(bytes, unicodeText) : [given];
  if (names.length === 0) {
    throw new Refusal(
      "cannot tell which legacy encoding it is; pass --legacy-encoding",
    );
  }
  return names;
}

/** All candidates must agree, otherwise the choice would be a guess. */
function agree<T>(
  results: (T | null)[],
  same: (a: T, b: T) => boolean,
  impossible: string,
): T {
  const [first, ...rest] = results.filter((result) => result !== null);
  if (first === undefined) throw new Refusal(impossible);
  if (!rest.every((other) => same(first, other))) {
    throw new Refusal(
      "several legacy encodings are possible; pass --legacy-encoding",
    );
  }
  return first;
}

/** Text of the file on disk, and how to turn new text into bytes in the original encoding. */
function codec({ before, disk, kinds, legacyEncoding }: FixInput): {
  text: string;
  encode: (text: string) => Buffer;
} {
  const from = disk.info;
  if (!kinds.has("encoding")) {
    const { encoding } = from;
    if (encoding === "legacy") {
      return { text: from.text, encode: (t) => Buffer.from(t, "latin1") };
    }
    const bom = kinds.has("bom") ? before.info.bom : from.bom;
    return { text: from.text, encode: (t) => encodeUnicode(t, encoding, bom) };
  }

  const lost =
    from.text.split("\ufffd").length - before.info.text.split("\ufffd").length;
  if (lost > 0) {
    throw new Refusal(
      `${lost} characters were already replaced by U+FFFD; restore them from git`,
    );
  }
  let text = from.text;
  if (from.encoding === "legacy") {
    const names = legacyNames(disk.bytes, before.info.text, legacyEncoding);
    text = agree(
      names.map((name) => decodeLegacy(disk.bytes, name)),
      (a, b) => a === b,
      `the file is not valid ${legacyEncoding}`,
    );
  }
  const { encoding, bom } = before.info;
  if (encoding !== "legacy") {
    return { text, encode: (t) => encodeUnicode(t, encoding, bom) };
  }
  const names = legacyNames(before.bytes, text, legacyEncoding);
  return {
    text,
    encode: (t) =>
      agree(
        names.map((name) => {
          const bytes = encodeLegacy(t, name);
          return bytes !== null && decodeLegacy(bytes, name) === t
            ? bytes
            : null;
        }),
        (a, b) => a.equals(b),
        "the edit added characters that the original encoding cannot store",
      ),
  };
}

/** Gives every line of the base its own ending back; new lines follow the line above. */
function restoreMixedEols(before: TextInfo, lines: Line[]): Line[] {
  const old = splitLines(before.text, before.eol);
  const pairs = alignLines(
    old.map(({ content }) => content),
    lines.map(({ content }) => content),
  );
  if (pairs === null) {
    throw new Refusal("mixed line endings in a file too large to compare");
  }
  let last = old.find(({ eol }) => eol !== "")?.eol ?? "\n";
  return lines.map(({ content, eol }, index) => {
    last = old[pairs[index] ?? -1]?.eol || last;
    return { content, eol: eol === "" ? "" : last };
  });
}

function restoreEols(input: FixInput, lines: Line[]): Line[] {
  const { before, kinds, checkoutEol } = input;
  if (checkoutEol !== null) {
    const target = EOL[checkoutEol];
    return lines.map((line) => ({ ...line, eol: line.eol && target }));
  }
  if (!kinds.has("line-endings")) return lines;
  const { eol } = before.info;
  if (eol === "none") return lines;
  if (eol === "mixed") return restoreMixedEols(before.info, lines);
  return lines.map((line) => ({ ...line, eol: line.eol && EOL[eol] }));
}

function restoreFinalNewline(input: FixInput, lines: Line[]): Line[] {
  const last = lines.at(-1);
  if (!input.kinds.has("final-newline") || last === undefined) return lines;
  if (!input.before.info.finalNewline && last.content === "") {
    throw new Refusal(
      "the original has no final newline, and the file now ends in blank lines",
    );
  }
  const { eol: style } = input.before.info;
  const eol = input.before.info.finalNewline
    ? lines.at(-2)?.eol ||
      EOL[
        input.checkoutEol ?? (style === "crlf" || style === "cr" ? style : "lf")
      ]
    : "";
  return [...lines.slice(0, -1), { ...last, eol }];
}

const contents = (text: string): string =>
  JSON.stringify(
    splitLines(text, eolStyle(countEols(text))).map(({ content }) => content),
  );

function build(input: FixInput): Buffer {
  const { text, encode } = codec(input);
  // Encoding the text on disk must give the bytes on disk, or reading them lost something.
  const { info, bytes: original } = input.disk;
  const again =
    info.encoding === "legacy"
      ? Buffer.from(info.text, "latin1")
      : encodeUnicode(info.text, info.encoding, info.bom);
  if (!again.equals(original)) {
    throw new Refusal("the file does not survive decoding and encoding");
  }

  const lines = restoreFinalNewline(
    input,
    restoreEols(input, splitLines(text, info.eol)),
  );
  const restored = lines.map(({ content, eol }) => content + eol).join("");
  if (contents(restored) !== contents(text)) {
    throw new Refusal("stray carriage returns would change the text");
  }
  const bytes = encode(restored);
  const result = inspect(bytes);
  if (result === null) throw new Refusal("the result would look like binary");
  const converted = input.normalises(result);
  const left = compareText(
    input.before.info,
    converted ? normaliseEols(result) : result,
  ).find(({ kind }) => kind !== "invisible" && !input.skip.has(kind));
  if (left !== undefined) {
    throw new Refusal(
      converted && left.kind === "line-endings"
        ? "git converts its line endings on commit; see .gitattributes and core.autocrlf"
        : `cannot restore the original ${left.kind}`,
    );
  }
  return bytes;
}

/** Pure: returns the restored bytes, or the reason why they cannot be restored losslessly. */
export function planFix(input: FixInput): Plan {
  try {
    return { bytes: build(input) };
  } catch (error) {
    if (error instanceof Refusal) return { reason: error.message };
    throw error;
  }
}

/** Replaces the file in one step, unless something else changed it in the meantime. */
export function writeRestored(
  path: string,
  expected: Buffer,
  bytes: Buffer,
): void {
  const temporary = `${path}.bytedrift-${randomBytes(6).toString("hex")}`;
  try {
    const { mode } = statSync(path);
    writeFileSync(temporary, bytes, { flag: "wx" });
    chmodSync(temporary, mode & 0o7777);
    if (!readFileSync(path).equals(expected)) {
      throw new Error("the file changed while bytedrift was running");
    }
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** Sets or clears the executable bits, following the read bits like git does. */
export function writeExecutable(path: string, executable: boolean): void {
  const { mode } = statSync(path);
  chmodSync(
    path,
    executable ? mode | ((mode & 0o444) >> 2) : mode & ~0o111 & 0o7777,
  );
}
