import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  checkoutEol,
  normalisesOnAdd,
  parseEolConfig,
} from "../src/eolrules.ts";
import { listEols, readBlobs } from "../src/git.ts";
import { inspect } from "../src/text.ts";
import { Repo } from "./helpers.ts";

/**
 * Checks the rules against git itself: for each setting, attribute and stored
 * content, what `git add` stores and what `git checkout` writes.
 */
const ATTRIBUTES = [
  "",
  "text",
  "-text",
  "text=auto",
  "text eol=crlf",
  "text=auto eol=lf",
  "eol=crlf",
];

for (const autocrlf of ["false", "true", "input"]) {
  for (const eol of ["lf", "crlf"]) {
    // Git rejects this combination.
    if (autocrlf === "input" && eol === "crlf") continue;
    test(`matches git with autocrlf=${autocrlf} eol=${eol}`, (t) => {
      const repo = new Repo(t);
      const stored = { lf: "a\nb\n", crlf: "a\r\nb\r\n", cr: "a\rb\nc\n" };
      const files = ATTRIBUTES.flatMap((_, i) =>
        Object.entries(stored).map(([kind, content]) => {
          const file = `${i}-${kind}.txt`;
          repo.write(file, content);
          return file;
        }),
      );
      repo.git("add", "-A");
      const tree = repo.git("write-tree").trim();
      repo.write(
        ".gitattributes",
        ATTRIBUTES.map((value, i) => `${i}-* ${value}\n`).join(""),
      );
      repo.git("config", "core.autocrlf", autocrlf);
      repo.git("config", "core.eol", eol);
      const config = parseEolConfig(autocrlf, eol, process.platform);
      const entryOf = (file: string) => {
        const entry = entries.get(file);
        assert.ok(entry, file);
        return entry;
      };

      for (const file of files) rmSync(join(repo.dir, file));
      repo.git("checkout-index", "-f", "-a");
      const entries = listEols(repo.dir, []);
      for (const file of files.filter((name) => name.includes("-lf"))) {
        const written = inspect(repo.read(file))?.eol;
        const expected = checkoutEol(entryOf(file), config) ?? "lf";
        assert.equal(written, expected, `checkout of ${file}`);
      }

      for (const disk of ["x\r\ny\r\n", "x\ry\r\nz\r\n"]) {
        const info = inspect(Buffer.from(disk));
        assert.ok(info);
        for (const file of files) repo.write(file, disk);
        repo.git("add", ...files);
        const oids = new Map(
          repo
            .git("ls-files", "-s")
            .trimEnd()
            .split("\n")
            .map((line) => [line.slice(50), line.slice(7, 47)] as const),
        );
        const blobs = readBlobs(repo.dir, [...oids.values()], 1000);
        repo.git("read-tree", "--reset", tree);
        for (const file of files) {
          const converts = normalisesOnAdd(entryOf(file), config, info);
          const expected = converts ? disk.replaceAll("\r\n", "\n") : disk;
          const added = blobs.get(oids.get(file) ?? "")?.toString();
          assert.equal(
            JSON.stringify(added),
            JSON.stringify(expected),
            `add of ${file}`,
          );
        }
      }
    });
  }
}
