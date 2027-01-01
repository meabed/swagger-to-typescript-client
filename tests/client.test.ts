import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { generate } from '../src/index.ts';

const outputs = {
  fetch: join(import.meta.dir, 'output/everything'),
  axios: join(import.meta.dir, 'output/everything-axios'),
};
const fixture = join(import.meta.dir, 'fixtures/everything.yaml');

// The server answers with what it received.
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.searchParams.has('fail')) return Response.json({ title: 'Gone' }, { status: 404 });
    if (url.pathname === '/file')
      return new Response(new Uint8Array([137, 80, 255]), { headers: { 'content-type': 'image/png' } });
    if (url.pathname === '/lines') return new Response(inPieces('{"n":1}\n{"n', '":2}\r\n\n', '{"n":3}'));
    if (url.pathname === '/events' && request.headers.get('accept') === 'text/event-stream') {
      return new Response(inPieces(': hi\n\nevent: tick\nda', 'ta: é', '\ndata: b\nid: 1\n\n', 'data: last'));
    }
    if (request.method === 'PURGE') return new Response(null, { status: 204 });
    return Response.json({
      method: request.method,
      url: request.url.slice(url.origin.length),
      headers: Object.fromEntries(request.headers),
      body: await request.text(),
    });
  },
});
const baseURL = server.url.origin;

function inPieces(...pieces: string[]) {
  return new ReadableStream({
    async start(controller) {
      for (const piece of pieces) {
        controller.enqueue(new TextEncoder().encode(piece));
        await Bun.sleep(5);
      }
      controller.close();
    },
  });
}

type Module = typeof import('./output/everything/index.ts');
type AxiosModule = typeof import('./output/everything-axios/index.ts');

beforeAll(async () => {
  await generate({ swagger: fixture, output: outputs.fetch });
  await generate({ swagger: fixture, output: outputs.axios, client: 'axios' });
});
afterAll(() => server.stop(true));

// Both clients send the same requests and read the same answers. Only their options differ.
describe.each(['fetch', 'axios'] as const)('%s', (kind) => {
  let api: Module;
  let client: ReturnType<Module['createClient']>;
  beforeAll(async () => {
    api = await import(`${outputs[kind]}/index.ts`);
    client = api.createClient({ baseURL });
  });

  describe('parameters', () => {
    const required = { simple: ['a'], label: { k: 'v' }, matrix: [1] };
    const queryOf = async (parameters: object) => {
      const { data } = await client.styles({ ...required, ...parameters });
      return data.url.split(/\?(.*)/)[1];
    };

    test('path styles', async () => {
      const { data } = await client.styles({ simple: ['a/b', "c'"], label: { x: '1', y: '2' }, matrix: [1, 2] });
      expect(data.url).toBe('/styles/a%2Fb,c%27/.x=1.y=2/;matrix=1,2');
    });
    test.each([
      ['form', { form: ['a', 'b&c'] }, 'form=a&form=b%26c'],
      ['not exploded', { csv: ['a', 'b,c'] }, 'csv=a,b%2Cc'],
      ['space', { space: ['a', 'b'] }, 'space=a%20b'],
      ['pipe', { pipe: ['a', 'b'] }, 'pipe=a%7Cb'],
      ['deep object', { deep: { a: { b: 1 }, c: ['x'] } }, 'deep%5Ba%5D%5Bb%5D=1&deep%5Bc%5D%5B0%5D=x'],
      ['exploded object', { exploded: { 'a b': 1, c: null } }, 'a%20b=1'],
      ['reserved', { reserved: 'a/b?c#d%20' }, 'reserved=a/b?c%23d%20'],
      ['JSON content', { json: { a: [1] } }, 'json=%7B%22a%22%3A%5B1%5D%7D'],
      ['the same name in the path and the query', { query_simple: 'q' }, 'simple=q'],
      ['nothing', { form: undefined, csv: [] }, undefined],
    ])('query: %s', async (_name, parameters, expected) => {
      expect(await queryOf(parameters)).toBe(expected as string);
    });
    test('headers and cookies', async () => {
      const { data } = await client.styles({ ...required, 'X-List': [1, 2], session: 's1' });
      expect(data.headers).toMatchObject({ 'x-list': '1,2', cookie: 'session=s1' });
    });
    test('a whole query string', async () => {
      const { data } = await client.querystring({ filter: { a: 'x y', b: [1, 2] } });
      expect(data.url).toBe('/querystring?a=x%20y&b=1&b=2');
    });
    test('a missing path parameter stops the request', async () => {
      await expect(client.styles({ ...required, simple: undefined as never })).rejects.toThrow(
        'Missing path parameter "simple"',
      );
    });
    test('headers of the client and of one request', async () => {
      const own = api.createClient({ baseURL, headers: { 'X-App': 'a', 'X-Own': 'no' } });
      const { data } = await own.querystring({ filter: { a: '1' } }, null, { headers: { 'x-own': 'yes' } });
      expect(data.headers).toMatchObject({ 'x-app': 'a', 'x-own': 'yes' });
    });
  });

  describe('methods', () => {
    test('QUERY with a body', async () => {
      const { data } = await client.search(null, { term: 'x' });
      expect(data).toMatchObject({ method: 'QUERY', body: '{"term":"x"}' });
    });
    test('additionalOperations', async () => {
      expect((await client.purgeSearch()).status).toBe(204);
    });
  });

  describe('bodies', () => {
    test('a form, with the encoding of each field', async () => {
      const { data } = await client.form(null, { a: 'x y', list: [1, 2], many: [1, 2] });
      expect(data.body).toBe('a=x%20y&list=1%7C2&many=1&many=2');
      expect(data.headers['content-type']).toStartWith('application/x-www-form-urlencoded');
    });
    test('multipart', async () => {
      const { data } = await client.upload(null, {
        file: new File(['hello'], 'a.txt', { type: 'text/plain' }),
        tags: ['x', 'y'],
        meta: { a: 1 },
        typed: { b: 2 },
      });
      expect(data.body).toMatch(/name="typed"[^\n]*\r\nContent-Type: application\/json\S*\r\n\r\n\{"b":2\}/);
      const form = await new Response(data.body, {
        headers: { 'content-type': data.headers['content-type'] },
      }).formData();
      expect((form.get('file') as File).name).toBe('a.txt');
      expect(await (form.get('file') as File).text()).toBe('hello');
      expect(form.getAll('tags')).toEqual(['x', 'y']);
      expect(form.get('meta')).toBe('{"a":1}');
    });
    test('a text is JSON, or plain when asked', async () => {
      expect((await client.text(null, '12')).data.body).toBe('"12"');
      const { data } = await client.text(null, '12', { contentType: 'text/plain' });
      expect(data).toMatchObject({ body: '12', headers: { 'content-type': 'text/plain' } });
    });
  });

  describe('responses', () => {
    test('a file is a Blob with every byte', async () => {
      const { data } = await client.download();
      expect(data).toBeInstanceOf(Blob);
      expect(data.type).toBe('image/png');
      expect([...new Uint8Array(await data.arrayBuffer())]).toEqual([137, 80, 255]);
    });
    test('server-sent events', async () => {
      const { data } = await client.events(null, null, { accept: 'text/event-stream' });
      expect(await Array.fromAsync(data)).toEqual([
        { event: 'tick', data: 'é\nb', id: '1' },
        { data: 'last' },
      ] as never);
    });
    test('JSON lines', async () => {
      expect(await Array.fromAsync((await client.lines()).data)).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    });
    test('an error has its parsed body, also of a file or a stream', async () => {
      const errors = await Promise.all([
        client.download({ fail: true }).catch((error) => error),
        client.events({ fail: true }, null, { accept: 'text/event-stream' }).catch((error) => error),
      ]);
      for (const error of errors) {
        expect(api.isOperationError('download', error) && error.response.data).toEqual({ title: 'Gone' });
      }
      expect(api.isOperationError('download', new Error('offline'))).toBe(false);
    });
  });

  describe('security', () => {
    const headersWith = async (security: Parameters<Module['createClient']>[0]) =>
      (await api.createClient({ baseURL, ...security }).secure({ kind: 'x' })).data;

    test('uses the first alternative that has all its credentials', async () => {
      const both = await headersWith({ security: { key: 'k', cookie: 'c', query: 'q' } });
      expect(both.headers).toMatchObject({ 'x-key': 'k', cookie: 'sid=c' });
      expect(both.url).toBe('/secure/x');
      expect((await headersWith({ security: { key: 'k', query: 'q&' } })).url).toBe('/secure/x?token=q%26');
    });
    test('basic and other schemes', async () => {
      const basic = await headersWith({ security: { basic: { username: 'é', password: 'p' } } });
      expect(basic.headers.authorization).toBe(`Basic ${Buffer.from('é:p').toString('base64')}`);
      expect((await headersWith({ security: { digest: 'abc' } })).headers.authorization).toBe('Digest abc');
    });
    test('the security of the document applies, with a fresh token for each request', async () => {
      let count = 0;
      const own = api.createClient({ baseURL, security: { bearer: async () => `t${++count}` } });
      await own.getDefaultSecurity();
      expect((await own.getDefaultSecurity()).data.headers.authorization).toBe('Bearer t2');
      expect((await own.text(null, 'x')).data.headers.authorization).toBeUndefined();
    });
  });

  describe('toQuery', () => {
    test('gives a key and a function that returns the data', async () => {
      const { queryKey, queryFn } = api.toQuery(client, 'search', null, { term: 'x' });
      expect(queryKey).toEqual(['search', {}, { term: 'x' }]);
      expect(await queryFn()).toMatchObject({ method: 'QUERY', body: '{"term":"x"}' });
      expect(api.toQuery(client, 'download').queryKey).toEqual(['download', {}]);
    });
    test('stops with the signal of the library', async () => {
      const { queryFn } = api.toQuery(client, 'download');
      await expect(queryFn({ signal: AbortSignal.abort() })).rejects.toThrow();
    });
  });
});

const pet = { kind: 'cat', name: 'Tom', lives: 9 } as const;

describe('options of fetch', () => {
  const load = (): Promise<Module> => import(`${outputs.fetch}/index.ts`);

  test('your own function sends the requests, to the server of the operation', async () => {
    const { createClient } = await load();
    const sent: [string, RequestInit][] = [];
    const client = createClient({
      credentials: 'include',
      fetch: async (url, init) => {
        sent.push([url, init]);
        return new Response(null, { status: 200 });
      },
    });
    await client.createPet(null, pet);
    await client.search(null, { term: 'x' }, { cache: 'no-store' });
    expect(sent.map(([url]) => url)).toEqual(['http://localhost:2/other/pets', 'http://localhost:1/base/search']);
    expect(sent[1]?.[1]).toMatchObject({ credentials: 'include', cache: 'no-store', method: 'QUERY' });
  });
  test('an error status rejects with an ApiError', async () => {
    const { ApiError, createClient } = await load();
    const error = await createClient({ baseURL })
      .download({ fail: true })
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ message: 'The API answered with status 404', response: { status: 404 } });
  });
  test.each([
    ['a text stays a text', '12', 'text/plain', '12'],
    ['JSON with the wrong type is parsed', '{"a":1}', 'application/json', { a: 1 }],
    ['an empty answer has no data', '', 'application/json', undefined],
  ])('%s', async (_name, body, accept, expected) => {
    const { createClient } = await load();
    const client = createClient({ baseURL, fetch: async () => new Response(body) });
    const { data } = await client.search(null, { term: 'x' }, { accept });
    expect(data as unknown).toEqual(expected);
  });
});

test('axios keeps its options and its instance', async () => {
  const { createClient }: AxiosModule = await import(`${outputs.axios}/index.ts`);
  expect(createClient().__axiosInstance.defaults.baseURL).toBe('http://localhost:1/base');
  const { config } = await createClient().createPet(null, pet, {
    params: { z: 1 },
    adapter: async (config) => ({ config, data: null, status: 200, statusText: '', headers: {} }),
  });
  expect(config).toMatchObject({ url: 'http://localhost:2/other/pets', params: { z: 1 } });
});

test('servers with variables are functions', async () => {
  const { servers }: Module = await import(`${outputs.fetch}/index.ts`);
  expect(servers.regional({ region: 'us' })).toBe('https://us.example.com/v1');
});

test('the types accept right code and refuse wrong code, for both clients', () => {
  const usage = readFileSync(join(import.meta.dir, 'usage.ts'), 'utf8');
  writeFileSync(
    join(import.meta.dir, 'output/usage-axios.ts'),
    usage.replace('./output/everything/', './everything-axios/'),
  );
  const tsc = join(import.meta.dir, '../node_modules/typescript/bin/tsc');
  const run = () =>
    execFileSync('node', [tsc, '-p', join(import.meta.dir, 'tsconfig.usage.json')], { encoding: 'utf8' });
  expect(run()).toBe('');
});
