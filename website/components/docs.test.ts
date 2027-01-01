import { expect, test } from 'bun:test';
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { Glob } from 'bun';

import { generate } from '../../src/index';

const root = join(import.meta.dir, '..');
const output = join(root, 'generated/docs');
const clients = {
  api: 'lib/pets.yaml',
  'api-axios': 'lib/pets.yaml',
  assistant: 'lib/assistant.yaml',
  everything: '../tests/fixtures/everything.yaml',
};

test('the code in the docs compiles against generated clients', async () => {
  rmSync(output, { recursive: true, force: true });
  await Promise.all(
    Object.entries(clients).map(([name, file]) =>
      generate({
        swagger: join(root, file),
        output: join(output, name),
        client: name === 'api-axios' ? 'axios' : 'fetch',
      }),
    ),
  );
  mkdirSync(output, { recursive: true });
  let count = 0;
  for (const file of new Glob('content/**/*.mdx').scanSync(root)) {
    const source = await Bun.file(join(root, file)).text();
    for (const [, type, code] of source.matchAll(/^```(tsx?)(?: .*)?\n([\s\S]*?)^```$/gm)) {
      const needsClient = /\bclient\b/.test(code) && !/\bclient = |from '\.\/client'/.test(code);
      const setup = needsClient ? "import { createClient as create } from './api';\nconst client = create();\n" : '';
      const name = `${file.slice('content/'.length, -'.mdx'.length).replaceAll(/[\\/]/g, '-')}-${++count}.${type}`;
      writeFileSync(join(output, name), `${setup}${code}\nexport {};\n`);
    }
  }
  writeFileSync(
    join(output, 'client.ts'),
    "import { createClient } from './api';\nexport const client = createClient();\n",
  );
  expect(count).toBeGreaterThan(20);
  const compilerOptions = {
    strict: true,
    target: 'esnext',
    module: 'esnext',
    moduleResolution: 'bundler',
    types: ['node'],
    jsx: 'react-jsx',
    skipLibCheck: true,
    noEmit: true,
  };
  writeFileSync(join(output, 'tsconfig.json'), JSON.stringify({ compilerOptions, include: ['.'] }));
  const tsc = join(root, '../node_modules/typescript/bin/tsc');
  const problems = await promisify(execFile)('node', [tsc, '-p', output]).then(
    () => '',
    (error: { stdout: string }) => error.stdout,
  );
  expect(problems).toBe('');
}, 20_000);
