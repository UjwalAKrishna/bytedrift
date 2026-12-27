/** Git's rules for converting line endings, from gitattributes(5) and git-config(1). */
import type { EolStyle, TextInfo } from "./text.ts";

export interface EolConfig {
  autocrlf: "true" | "input" | "false";
  /** core.eol with "native" resolved. */
  eol: "lf" | "crlf";
}

/** One line of `git ls-files --eol`. */
export interface EolEntry {
  /** Line endings in the index: lf, crlf, mixed, none, -text, or empty. */
  index: string;
  /** The same for the file on disk. */
  disk: string;
  /** Attributes, such as "text=auto eol=lf", "-text" or empty. */
  attributes: string;
}

export function parseEolConfig(
  autocrlf: string,
  eol: string,
  platform: NodeJS.Platform,
): EolConfig {
  const value = autocrlf.trim().toLowerCase();
  const native = platform === "win32" ? "crlf" : "lf";
  const wanted = eol.trim().toLowerCase();
  return {
    autocrlf:
      value === "input"
        ? "input"
        : ["true", "yes", "on", "1"].includes(value)
          ? "true"
          : "false",
    eol: wanted === "crlf" || wanted === "lf" ? wanted : native,
  };
}

type Mode = "off" | "auto" | "text";

function conversionMode(attributes: string, config: EolConfig): Mode {
  const [text = ""] = attributes.split(" ");
  if (text === "-text") return "off";
  if (text === "text=auto") return "auto";
  if (text === "text" || attributes.includes("eol=")) return "text";
  return config.autocrlf === "false" ? "off" : "auto";
}

/** Git leaves "auto" files alone when they look binary, which includes any lone CR. */
function looksBinaryToGit(info: TextInfo): boolean {
  return info.text.replaceAll("\r\n", "").includes("\r");
}

/**
 * Whether git turns CRLF into LF when this file is added. UTF-16 is binary to git,
 * so nothing is converted; but when a text file was turned into UTF-16, the answer is
 * given for the text, because the encoding is reported on its own.
 */
export function normalisesOnAdd(
  entry: EolEntry,
  config: EolConfig,
  disk: TextInfo,
): boolean {
  const mode = conversionMode(entry.attributes, config);
  if (disk.encoding === "utf-16le" || disk.encoding === "utf-16be") {
    return mode !== "off" && (entry.index === "lf" || entry.index === "none");
  }
  if (mode !== "auto") return mode === "text";
  // Files already stored with CRLF are not converted. "mixed" also contains CRLF.
  return (
    entry.index !== "crlf" && entry.index !== "mixed" && !looksBinaryToGit(disk)
  );
}

/** Line ending that git writes on checkout for a file stored with LF, or null if it converts nothing. */
export function checkoutEol(
  { attributes }: Pick<EolEntry, "attributes">,
  config: EolConfig,
): "lf" | "crlf" | null {
  if (conversionMode(attributes, config) === "off") return null;
  if (attributes.includes("eol=crlf")) return "crlf";
  if (attributes.includes("eol=lf")) return "lf";
  if (config.autocrlf === "true") return "crlf";
  if (config.autocrlf === "input") return "lf";
  return config.eol;
}

/** The line ending the file should have on disk when that differs from what it has. */
export function checkoutMismatch(
  entry: EolEntry,
  config: EolConfig,
): { expected: "lf" | "crlf"; actual: EolStyle } | null {
  if (entry.index !== "lf") return null;
  const expected = checkoutEol(entry, config);
  const { disk } = entry;
  if (expected === null || disk === expected) return null;
  if (disk !== "lf" && disk !== "crlf" && disk !== "mixed") return null;
  return { expected, actual: disk };
}
