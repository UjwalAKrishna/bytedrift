import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { hooksDirectory } from "./git.ts";

const HOOK = `#!/bin/sh
# Stops a commit that changes encoding, BOM, line endings, final newline or mode,
# or adds invisible characters. Skip it once with: git commit --no-verify
if command -v bytedrift >/dev/null 2>&1; then
  exec bytedrift --staged
fi
exec npx --yes bytedrift@1 --staged
`;

/** Writes the pre-commit hook and returns its path. An existing hook is never replaced. */
export function installHook(root: string): string {
  const directory = resolve(root, hooksDirectory(root));
  const path = join(directory, "pre-commit");
  mkdirSync(directory, { recursive: true });
  try {
    writeFileSync(path, HOOK, { flag: "wx", mode: 0o755 });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new Error(
        `${path} already exists. Add this line to it: npx --yes bytedrift@1 --staged`,
        { cause: error },
      );
    }
    throw error;
  }
  return path;
}
