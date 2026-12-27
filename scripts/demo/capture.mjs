// Builds a sample repository in a temporary folder, runs git and the built CLI in it and
// writes website/demo-data.json. All terminal output in the demo comes from these runs.
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand, writeDemoData } from './capture-helpers.mjs';

const fromRepo = (file) => fileURLToPath(new URL(`../../${file}`, import.meta.url));
const work = await mkdtemp(path.join(os.tmpdir(), 'bytedrift-demo-'));
const repo = path.join(work, 'shop');
const bin = path.join(work, 'bin');

// Nothing from this machine's git settings may show up in the output.
const env = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: path.join(work, 'none'),
  GIT_AUTHOR_NAME: 'dev',
  GIT_AUTHOR_EMAIL: 'dev@example.com',
  GIT_COMMITTER_NAME: 'dev',
  GIT_COMMITTER_EMAIL: 'dev@example.com',
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
};

async function run(expected, cmd, ...args) {
  const result = await runCommand(cmd, args, { cwd: repo, env });
  if (result.code !== expected) {
    throw new Error(`${cmd} ${args.join(' ')}: expected exit code ${expected}, got ${result.code}\n${result.output}`);
  }
  return result;
}
const git = (...args) => run(0, 'git', ...args);
const bytedrift = (expected, ...args) => run(expected, process.execPath, fromRepo('dist/cli.js'), ...args);

const crlf = (lines) => `${lines.join('\r\n')}\r\n`;
const latin1 = (text) => Buffer.from(text, 'latin1');
const numbered = (count, line) => Array.from({ length: count }, (_, i) => line(i + 1));

const pascal = (fee) => [
  '{ Configuração: opções de cobrança }',
  'unit Billing;',
  ...numbered(24, (i) => `const Rate${i} = ${i * 5};`),
  `const LateFee = ${fee};`,
  'end.',
];
const batch = (flag) => ['@echo off', ...numbered(14, (i) => `call step${i}.cmd`), `node build.js${flag}`];
const labels = (last) => `[labels]\n${numbered(6, (i) => `item${i}=Item ${i}`).join('\n')}\ntotal=${last}\n`;
const auth = (check) => `export function canRefund(user) {\n  return ${check};\n}\n`;

try {
  await mkdir(path.join(repo, 'src'), { recursive: true });
  await mkdir(bin);
  // The installed hook finds this command on PATH, like a global install.
  const shim = `#!/bin/sh\nexec "${process.execPath.replaceAll('\\', '/')}" "${fromRepo('dist/cli.js').replaceAll('\\', '/')}" "$@"\n`;
  await writeFile(path.join(bin, 'bytedrift'), shim);
  await chmod(path.join(bin, 'bytedrift'), 0o755);

  const write = (file, content) => writeFile(path.join(repo, file), content);
  await git('init', '-q', '-b', 'main');
  await git('config', 'core.autocrlf', 'false');
  await write('src/Billing.pas', latin1(crlf(pascal(10))));
  await write('build.cmd', crlf(batch('')));
  await write('labels.ini', `\ufeff${labels('Total')}`);
  await write('src/auth.js', auth('user.role === "admin"'));
  await git('add', '-A');
  await git('commit', '-q', '-m', 'base');

  // Four one-line edits, saved the way a careless tool saves them.
  await write('src/Billing.pas', `${pascal(12).join('\n')}\n`);
  await write('build.cmd', crlf(batch(' --release')).replaceAll('step7.cmd\r\n', 'step7.cmd\n'));
  await write('labels.ini', labels('Total due'));
  await write('src/auth.js', auth('user.role === "admin\u200b"'));

  const statBefore = await git('diff', '--stat');
  const found = await bytedrift(1);
  const json = await bytedrift(1, '--json', '--', 'build.cmd');
  const fixed = await bytedrift(1, '--fix');
  const statAfter = await git('diff', '--stat');
  await bytedrift(0, '--', 'src/Billing.pas', 'build.cmd', 'labels.ini');
  const billing = await readFile(path.join(repo, 'src/Billing.pas'));
  if (!billing.equals(latin1(crlf(pascal(12))))) throw new Error('Billing.pas was not restored');
  const installed = await bytedrift(0, '--install-hook');
  const blocked = await run(1, 'git', 'commit', '-am', 'raise late fee');

  const command = (text) => ({ type: 'command', text });
  const output = (text) => ({ type: 'output', text });
  const pause = (ms) => ({ type: 'pause', ms });
  const [finding] = JSON.parse(json.stdout).findings;

  await writeDemoData(fromRepo('website/demo-data.json'), {
    product: 'bytedrift',
    tagline: 'See the byte changes your diff hides, and put them back.',
    install: 'npx bytedrift',
    url: 'https://bytedrift.pages.dev',
    accent: '#a3e635',
    og: { command: 'npx bytedrift', text: found.output },
    scenes: [
      {
        title: 'Four one-line edits',
        caption: 'An agent changed one line in each file. The diff says otherwise, but not why.',
        hold: 5000,
        steps: [command('git diff --stat'), output(statBefore.output)],
      },
      {
        title: 'What really changed',
        caption: 'Encoding, line endings, a BOM and an invisible character in an access check.',
        hold: 7500,
        steps: [command('npx bytedrift'), output(found.output)],
      },
      {
        title: 'Put the bytes back',
        caption: '--fix restores the original conventions and keeps the edits. Text is never touched.',
        hold: 7000,
        steps: [
          command('npx bytedrift --fix'),
          output(fixed.output),
          pause(1500),
          command('git diff --stat'),
          output(statAfter.output),
        ],
      },
      {
        title: 'Stop it at the commit',
        caption: 'The pre-commit hook blocks what is left: the zero width space.',
        hold: 5500,
        steps: [
          command('npx bytedrift --install-hook'),
          output(installed.output),
          pause(600),
          command('git commit -am "raise late fee"'),
          output(blocked.output),
        ],
      },
      {
        title: 'Use it in scripts',
        caption: '--json prints every finding. Exit code 1 means there is something to look at.',
        hold: 4000,
        steps: [
          command("npx bytedrift --json -- build.cmd | jq '.findings[0]'"),
          output(`${JSON.stringify(finding, null, 2)}\n`),
        ],
      },
    ],
  });
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5 });
}
