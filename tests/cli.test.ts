import { afterAll, describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

const root = mkdtempSync(join(tmpdir(), 'gen-sdk-'));
const fixtures = join(import.meta.dir, 'fixtures');
const petstore = join(fixtures, 'petstore-2.0.json');
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Runs the built CLI in Node.js, as users do. */
function gen(args: string[], input = '') {
  return new Promise<{ code: number | null; text: string }>((resolve) => {
    const child = spawn('node', [join(import.meta.dir, '../dist/cli.js'), ...args], { cwd: root });
    let text = '';
    child.stdout.on('data', (chunk) => (text += chunk));
    child.stderr.on('data', (chunk) => (text += chunk));
    child.on('close', (code) => resolve({ code, text }));
    child.stdin.end(input);
  });
}
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('gen-sdk', () => {
  test('makes a package that builds, works, and keeps your fields when it is generated again', async () => {
    const args = ['-s', petstore, '-o', 'sdk', '-p', '@company/pet-sdk'];
    expect(await gen(args)).toMatchObject({ code: 0 });
    const { createClient, servers } = createRequire(import.meta.url)(join(root, 'sdk/dist/index.js'));
    expect(typeof createClient().getPetById).toBe('function');
    expect(Object.values(servers)).toContain('https://petstore.swagger.io/v2');
    expect(existsSync(join(root, 'sdk/dist/index.d.ts'))).toBe(true);
    expect(JSON.parse(read('sdk/dist/swagger.json')).swagger).toBe('2.0');

    const manifest = JSON.parse(read('sdk/package.json'));
    expect(manifest).toMatchObject({ name: '@company/pet-sdk', version: '1.0.9' });
    writeFileSync(join(root, 'sdk/package.json'), JSON.stringify({ ...manifest, publishConfig: { access: 'public' } }));
    expect(manifest.dependencies).toEqual({});
    expect(await gen([...args, '-e', '2.0.0', '--no-build', '-c', 'axios'])).toMatchObject({ code: 0 });
    expect(JSON.parse(read('sdk/package.json'))).toMatchObject({
      version: '2.0.0',
      publishConfig: { access: 'public' },
      dependencies: { axios: expect.any(String) },
    });
    await gen([...args, '--no-build']);
    expect(JSON.parse(read('sdk/package.json')).dependencies).toEqual({});
  }, 120_000);

  test('writes only index.ts without a package name', async () => {
    expect((await gen(['-s', petstore, '-o', 'api'])).text).toContain('Generated 20 operations');
    expect(read('api/index.ts')).toContain('export function createClient');
    expect(existsSync(join(root, 'api/package.json'))).toBe(false);
  });

  test('--watch follows the document, and survives a mistake in it', async () => {
    const file = join(root, 'watched.json');
    const save = (name: string) =>
      writeFileSync(
        file,
        JSON.stringify({ openapi: '3.1.0', info: {}, paths: { [`/${name}`]: { get: { operationId: name } } } }),
      );
    save('first');
    const cli = join(import.meta.dir, '../dist/cli.js');
    const child = spawn('node', [cli, '-s', file, '-o', 'watched', '--watch'], { cwd: root });
    const printed = async (stream: Readable, part: string) => {
      let text = '';
      while (!text.includes(part)) text += String((await once(stream, 'data'))[0]);
    };
    try {
      await printed(child.stdout, 'Generated');
      expect(read('watched/index.ts')).toContain('first(');
      save('second');
      await printed(child.stdout, 'Generated');
      expect(read('watched/index.ts')).toContain('second(');
      writeFileSync(file, '{ "openapi": ');
      await printed(child.stderr, '✖');
      expect(read('watched/index.ts')).toContain('second(');
      save('third');
      await printed(child.stdout, 'Generated');
      expect(read('watched/index.ts')).toContain('third(');
    } finally {
      child.kill();
    }
  });

  test('reads a URL, and a document in several files', async () => {
    const server = Bun.serve({
      port: 0,
      fetch: ({ url }) => new Response(Bun.file(join(fixtures, 'split', new URL(url).pathname))),
    });
    expect(await gen(['-s', `${server.url}api.yaml`, '-o', 'split'])).toMatchObject({ code: 0 });
    await server.stop();
    expect(read('split/index.ts')).toContain('pets(');
  });

  test('asks for the options with -i', async () => {
    const { code } = await gen(['-i', '-s', petstore, '-p', 'pet-sdk', '-e', '1.0.0', '--no-build'], 'asked\n');
    expect(code).toBe(0);
    expect(JSON.parse(read('asked/package.json')).name).toBe('pet-sdk');
  });

  test('refuses what it cannot do, and changes nothing', async () => {
    mkdirSync(join(root, 'mine'));
    writeFileSync(join(root, 'mine/index.ts'), 'mine');
    const cases: [string[], string][] = [
      [['-o', 'x'], 'path or URL of the document is required'],
      [['-s', petstore], 'output path is required'],
      [['-s', petstore, '-o', 'x', '-p', 'Not Valid'], 'not a valid package name'],
      [['-s', petstore, '-o', 'x', '-p', 'a', '-e', 'one'], 'not a valid version'],
      [['-s', petstore, '-o', 'mine'], 'files that this tool did not generate'],
      [['-s', 'gone.json', '-o', 'x'], 'gone.json'],
      [['-s', join(fixtures, 'missing-paths.json'), '-o', 'x'], 'must start with "/"'],
      [['-s', petstore, '-o', 'x', '--unknown'], 'unknown'],
    ];
    const results = await Promise.all(cases.map(([args]) => gen(args)));
    results.forEach(({ code, text }, index) => {
      expect(code).toBe(1);
      expect(text).toContain(cases[index][1]);
    });
    expect(existsSync(join(root, 'x'))).toBe(false);
    expect(read('mine/index.ts')).toBe('mine');
  });
});
