import type { Finding, Kind } from "./compare.ts";
import type { Skipped } from "./drift.ts";
import type { Target } from "./git.ts";
import { invisibleName } from "./invisible.ts";

export interface FixResult {
  file: string;
  status: "fixed" | "refused";
  kinds: Kind[];
  reason?: string;
}

export interface Report {
  root: string;
  base: string;
  target: Target["kind"];
  commit?: string;
  compared: number;
  /** What is still there, after fixing if that was asked for. */
  findings: Finding[];
  fixes: FixResult[];
  skipped: Skipped[];
  checkoutOnly: number;
}

type Style = "bold" | "dim" | "red" | "yellow" | "green";

const ANSI: Readonly<Record<Style, number>> = {
  bold: 1,
  dim: 2,
  red: 31,
  green: 32,
  yellow: 33,
};

const TARGET_LABEL: Readonly<Record<Target["kind"], string>> = {
  worktree: "working tree",
  index: "index",
  commit: "commit",
};

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** File names can hold escape sequences and invisible characters too. */
export function printable(text: string): string {
  return [...text]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code < 0x20 || invisibleName(code) !== null
        ? `\\u{${code.toString(16)}}`
        : char;
    })
    .join("");
}

function countFiles(findings: readonly { file: string }[]): number {
  return new Set(findings.map(({ file }) => file)).size;
}

function describe(finding: Finding): string[] {
  if (finding.characters !== undefined) {
    return finding.characters.map(({ codePoint, name, locations }) => {
      const [first] = locations;
      const more = locations.length - 1;
      return (
        `${codePoint} ${name} at ${first?.line}:${first?.column}` +
        (more > 0 ? ` +${more} more` : "")
      );
    });
  }
  const notes = [
    finding.detail,
    finding.scope === "checkout" ? "on disk only" : undefined,
  ].filter((note) => note !== undefined);
  return [finding.to + (notes.length > 0 ? ` (${notes.join(", ")})` : "")];
}

export function renderText(
  report: Report,
  options: { color: boolean; fix: boolean },
): string {
  const paint = (style: Style, text: string): string =>
    options.color ? `\u001b[${ANSI[style]}m${text}\u001b[0m` : text;
  const { findings, fixes } = report;
  const lines: string[] = [];

  for (const { file, status, kinds, reason } of fixes) {
    lines.push(
      status === "fixed"
        ? ` ${paint("green", "✓")} ${paint("bold", printable(file))}  restored ${kinds.join(", ")}`
        : ` ${paint("yellow", "!")} ${paint("bold", printable(file))}  left alone: ${reason}`,
    );
  }
  if (fixes.length > 0 && findings.length > 0) lines.push("");

  const rows = findings.flatMap((finding) =>
    describe(finding).map((now) => ({
      file: printable(finding.file),
      kind: finding.kind,
      was: finding.kind === "invisible" ? "-" : finding.from,
      now,
    })),
  );
  if (rows.length > 0) {
    const width = (header: string, cells: string[]): number =>
      Math.max(header.length, ...cells.map((cell) => cell.length)) + 2;
    const file = width(
      "FILE",
      rows.map((row) => row.file),
    );
    const kind = width(
      "CHANGE",
      rows.map((row) => row.kind),
    );
    const was = width(
      "WAS",
      rows.map((row) => row.was),
    );
    lines.push(
      paint(
        "dim",
        `   ${"FILE".padEnd(file)}${"CHANGE".padEnd(kind)}${"WAS".padEnd(was)}NOW`,
      ),
    );
    for (const row of rows) {
      lines.push(
        ` ${paint("red", "✗")} ${paint("bold", row.file.padEnd(file))}` +
          row.kind.padEnd(kind) +
          paint("dim", row.was.padEnd(was)) +
          row.now,
      );
    }
    lines.push("");
  }

  const files = plural(report.compared, "file");
  if (findings.length === 0) {
    const fixed = fixes.filter(({ status }) => status === "fixed").length;
    lines.push(
      fixed > 0
        ? `${paint("green", "✓")} ${plural(fixed, "file")} restored, no hidden changes left`
        : `${paint("green", "✓")} No hidden changes in ${files} compared`,
    );
  } else {
    const count = `${plural(findings.length, "hidden change")}${options.fix ? " left" : ""}`;
    lines.push(
      `${paint("red", count)} in ${countFiles(findings)} of ${files} compared`,
    );
    if (!options.fix) lines.push(...hints(report));
  }
  if (report.checkoutOnly > 0) {
    lines.push(
      paint(
        "dim",
        `${plural(report.checkoutOnly, "file")} on disk with other line endings than git would check out; not committed. See --checkout`,
      ),
    );
  }
  return `${lines.join("\n")}\n`;
}

function hints({ target, findings }: Report): string[] {
  if (target === "commit") return [];
  if (target === "index") {
    return findings.some(({ kind }) => kind !== "invisible")
      ? ["To restore: bytedrift --fix, then git add the files again"]
      : [];
  }
  const fixable = findings.filter((finding) => finding.fixable);
  return fixable.length > 0
    ? [`${fixable.length} can be restored with --fix`]
    : [];
}

export function renderJson(report: Report): string {
  const { fixes, findings } = report;
  const count = (status: FixResult["status"]) =>
    fixes.filter((fix) => fix.status === status).length;
  return `${JSON.stringify(
    {
      version: 1,
      root: report.root,
      base: report.base,
      target: TARGET_LABEL[report.target],
      ...(report.commit === undefined ? {} : { commit: report.commit }),
      summary: {
        compared: report.compared,
        findings: findings.length,
        files: countFiles(findings),
        fixed: count("fixed"),
        refused: count("refused"),
        checkoutOnly: report.checkoutOnly,
      },
      findings,
      fixes,
      skipped: report.skipped,
    },
    null,
    2,
  )}\n`;
}
