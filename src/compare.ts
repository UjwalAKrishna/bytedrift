/** Compares the byte conventions of two versions of a file. */
import { alignLines } from "./align.ts";
import { type NewCharacter, newInvisibles } from "./invisible.ts";
import {
  countEols,
  type Encoding,
  eolStyle,
  splitLines,
  type TextInfo,
} from "./text.ts";

export const KINDS = [
  "encoding",
  "bom",
  "line-endings",
  "final-newline",
  "mode",
  "invisible",
] as const;

export type Kind = (typeof KINDS)[number];

export interface Finding {
  file: string;
  oldFile?: string;
  kind: Kind;
  /** "checkout" marks a difference that only exists on disk and is not committed. */
  scope?: "checkout";
  from: string;
  to: string;
  detail?: string;
  characters?: NewCharacter[];
  /** Whether --fix can restore the file. Only known for the working tree. */
  fixable?: boolean;
  /** Why it cannot. */
  reason?: string;
}

export type TextFinding = Pick<
  Finding,
  "kind" | "from" | "to" | "detail" | "characters"
>;

const ENCODING_LABEL: Readonly<Record<Encoding, string>> = {
  ascii: "ascii",
  "utf-8": "utf-8",
  "utf-16le": "utf-16le",
  "utf-16be": "utf-16be",
  legacy: "legacy 8-bit",
};

const isUtf8 = (encoding: Encoding): boolean =>
  encoding === "ascii" || encoding === "utf-8";

/** ASCII is valid in UTF-8 and in legacy encodings, so losing the last "é" is not a conversion. */
export function sameEncoding(before: Encoding, after: Encoding): boolean {
  return (
    before === after ||
    (isUtf8(before) && isUtf8(after)) ||
    (before === "legacy" && after === "ascii")
  );
}

/** The version git would store when it converts CRLF to LF. */
export function normaliseEols(info: TextInfo): TextInfo {
  const text = info.text.replaceAll("\r\n", "\n");
  const counts = countEols(text);
  return { ...info, text, counts, eol: eolStyle(counts) };
}

function compareEols(before: TextInfo, after: TextInfo): TextFinding | null {
  if (before.eol === "none" || after.eol === "none") return null;
  const finding = { kind: "line-endings" as const, from: before.eol };
  const total = after.counts.lf + after.counts.crlf;
  if (before.eol !== "mixed") {
    if (before.eol === after.eol) return null;
    const detail =
      after.eol === "mixed" && before.eol !== "cr"
        ? `${total - after.counts[before.eol]} of ${total} lines`
        : undefined;
    return { ...finding, to: after.eol, ...(detail ? { detail } : {}) };
  }

  const oldLines = splitLines(before.text, before.eol);
  const newLines = splitLines(after.text, after.eol);
  const pairs = alignLines(
    oldLines.map(({ content }) => content),
    newLines.map(({ content }) => content),
  );
  // Too large to pair up: a file with one style left is still a clear sign.
  if (pairs === null) {
    return after.eol === "mixed" ? null : { ...finding, to: after.eol };
  }
  const flipped = newLines.filter(({ eol }, index) => {
    const old = oldLines[pairs[index] ?? -1];
    return old !== undefined && old.eol !== "" && eol !== "" && old.eol !== eol;
  }).length;
  if (flipped === 0) return null;
  return {
    ...finding,
    to: after.eol,
    detail: `${flipped} of ${newLines.length} lines`,
  };
}

const newline = (present: boolean): string => (present ? "newline" : "none");
const mark = (present: boolean): string => (present ? "bom" : "none");

/** Empty files have no conventions, so they never produce findings. */
export function compareText(before: TextInfo, after: TextInfo): TextFinding[] {
  if (before.text === "" || after.text === "") return [];
  const findings: TextFinding[] = [];
  if (!sameEncoding(before.encoding, after.encoding)) {
    const label = (info: TextInfo) =>
      ENCODING_LABEL[info.encoding] + (info.bom ? " with bom" : "");
    const lost =
      after.text.split("\ufffd").length - before.text.split("\ufffd").length;
    findings.push({
      kind: "encoding",
      from: label(before),
      to: label(after),
      ...(lost > 0 ? { detail: `${lost} characters lost (U+FFFD)` } : {}),
    });
  } else if (before.bom !== after.bom) {
    findings.push({
      kind: "bom",
      from: mark(before.bom),
      to: mark(after.bom),
    });
  }
  const eols = compareEols(before, after);
  if (eols !== null) findings.push(eols);
  if (before.finalNewline !== after.finalNewline) {
    findings.push({
      kind: "final-newline",
      from: newline(before.finalNewline),
      to: newline(after.finalNewline),
    });
  }
  return [...findings, ...compareInvisibles(before.text, after)];
}

/** Legacy bytes have no reliable Unicode meaning, so they are not checked. */
export function compareInvisibles(
  before: string,
  after: TextInfo,
): TextFinding[] {
  if (after.encoding === "legacy") return [];
  const characters = newInvisibles(before, after.text);
  if (characters.length === 0) return [];
  return [{ kind: "invisible", from: "none", to: "added", characters }];
}
