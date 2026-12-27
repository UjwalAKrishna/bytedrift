import assert from "node:assert/strict";
import { chmodSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { encodeLegacy } from "../src/legacy.ts";
import { crlf, latin1, Repo, utf16 } from "./helpers.ts";

const CODE = "Título: função\nstart\n\n  naïve “x”\nmiddle\nend\n";
const EDITED = CODE.replace("middle", "middle edited\nadded é");
const cp1252 = (text: string) => {
  const bytes = encodeLegacy(text, "windows-1252");
  assert.ok(bytes);
  return bytes;
};
const be = (text: string) => utf16(text).swap16();

/** Encodings a file can start in, and what an editor or agent can turn it into. */
const FORMS: Record<string, (text: string) => Buffer> = {
  "utf-8": (text) => Buffer.from(text),
  "utf-8 bom": (text) => Buffer.from(`\ufeff${text}`),
  "utf-16le": utf16,
  "utf-16be": be,
  "windows-1252": cp1252,
};
const EOLS: Record<string, (text: string) => string> = {
  lf: (text) => text,
  crlf,
  cr: (text) => text.replaceAll("\n", "\r"),
};
const ENDS: Record<string, (text: string) => string> = {
  newline: (text) => text,
  none: (text) => text.replace(/(\r\n|\n|\r)$/, ""),
};

for (const autocrlf of ["false", "true"]) {
  test(`round trip of every combination with autocrlf=${autocrlf}`, (t) => {
    const repo = new Repo(t, { "core.autocrlf": autocrlf });
    const expected = new Map<string, Buffer>();
    const damaged = new Map<string, Buffer>();
    const names = Object.keys(FORMS).flatMap((form) =>
      Object.keys(EOLS).flatMap((eol) =>
        Object.keys(ENDS).map((end) => ({ form, eol, end })),
      ),
    );
    const render = (text: string, name: (typeof names)[number]) =>
      FORMS[name.form]?.(
        ENDS[name.end]?.(EOLS[name.eol]?.(text) ?? "") ?? "",
      ) as Buffer;
    const id = ({ form, eol, end }: (typeof names)[number]) =>
      `${form} ${eol} ${end}`;
    for (const from of names) {
      for (const to of names) {
        const file = `${id(from)}/${id(to)}.txt`;
        repo.write(file, render(CODE, from));
        expected.set(file, render(EDITED, from));
        damaged.set(file, render(EDITED, to));
      }
    }
    // Stored as they are, whatever autocrlf says.
    repo.git("-c", "core.autocrlf=false", "add", "-A");
    repo.git("commit", "-q", "-m", "base");
    for (const [file, bytes] of damaged) repo.write(file, bytes);

    const { fixes, findings } = repo.json("--fix");
    assert.deepEqual(findings, []);
    assert.ok(fixes.every(({ status }) => status === "fixed"));
    for (const [file, bytes] of expected) {
      const actual = repo.read(file);
      const stored = (text: Buffer) =>
        autocrlf === "true"
          ? Buffer.from(
              text.toString("latin1").replaceAll("\r\n", "\n"),
              "latin1",
            )
          : text;
      // With autocrlf an LF file may stay CRLF on disk; git stores the same bytes.
      assert.ok(stored(actual).equals(stored(bytes)), file);
    }
    assert.deepEqual(repo.found(), []);
    assert.equal(repo.json("--fix").fixes.length, 0);
  });
}

test("restores other legacy encodings from unchanged lines", (t) => {
  const repo = new Repo(t);
  const samples = {
    "windows-1251": "// Привет\n// ещё строка\nx\n",
    shift_jis: "// こんにちは\n// テスト\nx\n",
    gbk: "// 你好世界\n// 中文\nx\n",
  };
  for (const [encoding, text] of Object.entries(samples)) {
    repo.write(encoding, encodeLegacy(text, encoding) ?? "");
  }
  repo.commit();
  for (const [encoding, text] of Object.entries(samples)) {
    repo.write(encoding, text.replace("x", "y"));
  }
  assert.equal(repo.run(["--fix"]).status, 0);
  for (const [encoding, text] of Object.entries(samples)) {
    assert.deepEqual(
      repo.read(encoding),
      encodeLegacy(text.replace("x", "y"), encoding),
    );
  }
});

test("gives lines of a mixed file their own ending back", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\r\nb\nc\r\nd\ne" });
  repo.write("a.txt", "a\nb\nC\nnew\nd\ne");
  const [finding] = repo.json().findings;
  assert.equal(finding?.from, "mixed");
  assert.equal(finding?.detail, "1 of 6 lines");
  assert.equal(repo.run(["--fix"]).status, 0);
  assert.equal(repo.read("a.txt").toString(), "a\r\nb\nC\nnew\nd\ne");
});

test("keeps the edit and invisible characters", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\r\nb\r\n" });
  repo.write("a.txt", "a\nb\u200b\n");
  const { fixes, findings, summary } = repo.json("--fix");
  assert.deepEqual(
    fixes.map(({ status }) => status),
    ["fixed"],
  );
  assert.deepEqual(
    findings.map(({ kind }) => kind),
    ["invisible"],
  );
  assert.equal(summary.fixed, 1);
  assert.equal(repo.read("a.txt").toString(), "a\r\nb\u200b\r\n");
});

test("leaves files alone that it cannot restore losslessly", (t) => {
  const repo = new Repo(t);
  const plain = latin1("caf\u00e9\nx\n");
  const files: Record<string, [Buffer | string, Buffer | string, RegExp]> = {
    "lossy.txt": [plain, "caf\ufffd\nx\n", /U\+FFFD/],
    "unstorable.txt": [plain, "café\nx 日\n", /cannot store/],
    "unknown.txt": [plain, "cafés\nx\n", /cannot tell/],
    "new-legacy.txt": ["a\nb\n", latin1("a\nb\u00e9\n"), /cannot tell/],
    "stray.txt": ["a\nb\n", "a\r\r\nb\r\n", /stray/],
    "blank.txt": ["a\nb", "a\nb\n\n", /blank lines/],
  };
  for (const [file, [before]] of Object.entries(files)) {
    repo.write(file, before);
  }
  repo.commit();
  for (const [file, [, after]] of Object.entries(files)) {
    repo.write(file, after);
  }
  const checked = repo.json();
  assert.ok(checked.findings.every(({ fixable }) => fixable === false));
  const { status, stdout } = repo.run(["--fix", "--json"]);
  assert.equal(status, 1);
  const { fixes } = JSON.parse(stdout) as ReturnType<typeof repo.json>;
  for (const [file, [, after, reason]] of Object.entries(files)) {
    assert.deepEqual(repo.read(file), Buffer.from(after as string), file);
    const fix = fixes.find((entry) => entry.file === file);
    assert.equal(fix?.status, "refused", file);
    assert.match(fix?.reason ?? "", reason);
  }
});

test("--legacy-encoding settles what cannot be worked out", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": latin1("caf\u00e9\nx\n") });
  repo.write("a.txt", "cafés\nx\n");
  assert.equal(repo.run(["--fix"]).status, 1);
  assert.equal(repo.run(["--fix", "--legacy-encoding", "latin1"]).status, 0);
  assert.deepEqual(repo.read("a.txt"), latin1("caf\u00e9s\nx\n"));
});

test("never writes to binary files", (t) => {
  const repo = new Repo(t);
  const binary = Buffer.from([0, 1, 2, 13, 10, 0, 0, 255]);
  repo.commit({ "a.bin": binary, "b.txt": "text\r\n" });
  const changed = Buffer.from([0, 1, 2, 10, 0, 0, 255]);
  repo.write("a.bin", changed);
  repo.write("b.txt", binary);
  assert.equal(repo.run(["--fix"]).status, 0);
  assert.deepEqual(repo.read("a.bin"), changed);
  assert.deepEqual(repo.read("b.txt"), binary);
});

test("does not fight git over files it normalises", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\r\nb\r\n" });
  repo.write(".gitattributes", "* text\n");
  repo.write("a.txt", "a\nB\n");
  const [finding] = repo.json().findings;
  assert.equal(finding?.kind, "line-endings");
  assert.match(finding?.reason ?? "", /git converts/);
  repo.run(["--fix"]);
  assert.equal(repo.read("a.txt").toString(), "a\nB\n");
});

test("restores files with a working-tree-encoding", (t) => {
  const repo = new Repo(t);
  repo.commit({
    ".gitattributes": "*.rc text working-tree-encoding=UTF-16 eol=crlf\n",
    "a.rc": utf16("é\r\nb\r\n"),
  });
  repo.git("rm", "-q", "--cached", "a.rc");
  repo.git("reset", "-q", "--hard");
  const original = repo.read("a.rc");
  assert.equal(repo.run().status, 0);
  repo.write("a.rc", "é\nb\n");
  assert.equal(repo.found().length, 2);
  assert.equal(repo.run(["--fix"]).status, 0);
  assert.deepEqual(repo.read("a.rc"), original);
});

test("leaves no temporary files and keeps the file mode", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.sh": "a\nb\n" });
  const path = join(repo.dir, "a.sh");
  chmodSync(path, 0o600);
  const { mode } = statSync(path);
  repo.write("a.sh", "a\r\nb\r\n");
  assert.equal(repo.run(["--fix"]).status, 0);
  assert.equal(statSync(path).mode, mode);
  assert.deepEqual(readdirSync(repo.dir).sort(), [".git", "a.sh"]);
});

test("restores the executable bit", {
  skip: process.platform === "win32" && "needs POSIX file modes",
}, (t) => {
  const repo = new Repo(t);
  repo.write("run.sh", "#!/bin/sh\n");
  repo.write("doc.txt", "x\n");
  chmodSync(join(repo.dir, "run.sh"), 0o755);
  repo.commit();
  chmodSync(join(repo.dir, "run.sh"), 0o644);
  chmodSync(join(repo.dir, "doc.txt"), 0o755);
  assert.deepEqual(repo.found(), [
    "doc.txt mode 644>755 (executable)",
    "run.sh mode 755 (executable)>644",
  ]);
  assert.equal(repo.run(["--fix"]).status, 0);
  assert.equal(statSync(join(repo.dir, "run.sh")).mode & 0o777, 0o755);
  assert.equal(statSync(join(repo.dir, "doc.txt")).mode & 0o777, 0o644);
});

test("names the git command when the mode lives only in the index", (t) => {
  const repo = new Repo(t, { "core.fileMode": "false" });
  repo.commit({ "run.sh": "#!/bin/sh\n" });
  repo.git("update-index", "--chmod=+x", "run.sh");
  const { fixes } = repo.json("--fix");
  assert.match(fixes[0]?.reason ?? "", /update-index --chmod=-x/);
});
