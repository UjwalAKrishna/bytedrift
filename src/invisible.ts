/** Finds invisible, bidirectional and look-alike space characters that are new in a file. */

export interface CharLocation {
  line: number;
  /** Counted in characters (code points), starting at 1. */
  column: number;
}

export interface NewCharacter {
  codePoint: string;
  name: string;
  locations: CharLocation[];
}

const NAMES: ReadonlyMap<number, string> = new Map([
  [0x00a0, "no-break space"],
  [0x00ad, "soft hyphen"],
  [0x034f, "combining grapheme joiner"],
  [0x061c, "arabic letter mark"],
  [0x115f, "hangul choseong filler"],
  [0x1160, "hangul jungseong filler"],
  [0x180e, "mongolian vowel separator"],
  [0x200b, "zero width space"],
  [0x200c, "zero width non-joiner"],
  [0x200d, "zero width joiner"],
  [0x200e, "left-to-right mark"],
  [0x200f, "right-to-left mark"],
  [0x2028, "line separator"],
  [0x2029, "paragraph separator"],
  [0x202a, "left-to-right embedding"],
  [0x202b, "right-to-left embedding"],
  [0x202c, "pop directional formatting"],
  [0x202d, "left-to-right override"],
  [0x202e, "right-to-left override"],
  [0x202f, "narrow no-break space"],
  [0x205f, "medium mathematical space"],
  [0x2060, "word joiner"],
  [0x2061, "function application"],
  [0x2062, "invisible times"],
  [0x2063, "invisible separator"],
  [0x2064, "invisible plus"],
  [0x2066, "left-to-right isolate"],
  [0x2067, "right-to-left isolate"],
  [0x2068, "first strong isolate"],
  [0x2069, "pop directional isolate"],
  [0x3164, "hangul filler"],
  [0xfeff, "zero width no-break space"],
  [0xffa0, "halfwidth hangul filler"],
]);

/** Returns null for ordinary characters. */
export function invisibleName(code: number): string | null {
  const name = NAMES.get(code);
  if (name !== undefined) return name;
  if (code < 0x20) return code >= 0x09 && code <= 0x0d ? null : "control";
  if (code >= 0x7f && code <= 0x9f) return "control";
  if (code >= 0x2000 && code <= 0x200a) return "typographic space";
  if (code >= 0xfe00 && code <= 0xfe0f) return "variation selector";
  if (code >= 0xe0000 && code <= 0xe007f) return "tag character";
  if (code >= 0xe0100 && code <= 0xe01ef) return "variation selector";
  return null;
}

// Scripts in which joiners change how letters connect.
const JOINING_SCRIPT =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const EMOJI = /(?:\p{Emoji}|\u20e3)/u;
const PICTOGRAPH = /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\ufe0f)/u;
const IDEOGRAPH = /\p{Ideographic}/u;

/** True when the character does its normal job, such as joining an emoji sequence. */
function isExpected(chars: readonly string[], index: number): boolean {
  const code = chars[index]?.codePointAt(0) ?? 0;
  const before = chars[index - 1] ?? "";
  const after = chars[index + 1] ?? "";
  if (code === 0x200d && PICTOGRAPH.test(before)) {
    return /\p{Extended_Pictographic}/u.test(after);
  }
  if (code === 0x200c || code === 0x200d) return JOINING_SCRIPT.test(before);
  if (code === 0xfe0e || code === 0xfe0f) {
    return EMOJI.test(before) || /\p{Extended_Pictographic}/u.test(before);
  }
  if (code >= 0xfe00 && code <= 0xfe0d) {
    return IDEOGRAPH.test(before) || /\p{Sm}/u.test(before);
  }
  if (code >= 0xe0100 && code <= 0xe01ef) return IDEOGRAPH.test(before);
  if (code >= 0xe0020 && code <= 0xe007f) {
    // Flags of regions: a black flag followed by tag characters.
    let start = index - 1;
    while (/^[\u{e0020}-\u{e007e}]$/u.test(chars[start] ?? "")) start--;
    return chars[start] === "\u{1f3f4}";
  }
  return false;
}

interface Occurrence extends CharLocation {
  code: number;
}

function* occurrences(lines: readonly string[]): Generator<Occurrence> {
  for (const [index, line] of lines.entries()) {
    // Printable ASCII and tabs only: the common case.
    if (/^[\t\x20-\x7e]*$/.test(line)) continue;
    const chars = [...line];
    for (const [position, char] of chars.entries()) {
      const code = char.codePointAt(0) ?? 0;
      if (invisibleName(code) === null || isExpected(chars, position)) continue;
      yield { code, line: index + 1, column: position + 1 };
    }
  }
}

const toLines = (text: string): string[] => text.split(/\r\n|\n|\r/);

/**
 * A character is new when the file has more of it than before. The reported
 * places are on lines that the old file did not have.
 */
export function newInvisibles(before: string, after: string): NewCharacter[] {
  const oldLines = toLines(before);
  const newLines = toLines(after);
  const balance = new Map<number, number>();
  for (const { code } of occurrences(oldLines)) {
    balance.set(code, (balance.get(code) ?? 0) - 1);
  }
  const known = new Set(oldLines);
  const found = new Map<number, CharLocation[]>();
  const all = new Map<number, CharLocation[]>();
  const push = (
    map: Map<number, CharLocation[]>,
    { code, line, column }: Occurrence,
  ) => {
    const list = map.get(code) ?? [];
    list.push({ line, column });
    map.set(code, list);
  };
  for (const occurrence of occurrences(newLines)) {
    const { code, line } = occurrence;
    balance.set(code, (balance.get(code) ?? 0) + 1);
    push(all, occurrence);
    if (!known.has(newLines[line - 1] ?? "")) push(found, occurrence);
  }
  return [...all]
    .filter(([code]) => (balance.get(code) ?? 0) > 0)
    .map(([code, everywhere]) => ({
      codePoint: `U+${code.toString(16).toUpperCase().padStart(4, "0")}`,
      name: invisibleName(code) ?? "",
      locations: found.get(code) ?? everywhere,
    }));
}
