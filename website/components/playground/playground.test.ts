import { describe as group, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load } from 'js-yaml';

import { answer } from './mock-server';
import { describe, readApi, starterCode, withFreeName } from './operations';
import { toSource } from './project';

const open = (name: string) => readApi(load(readFileSync(join(import.meta.dir, `../../lib/${name}.yaml`), 'utf8')));
const pets = open('pets');
const send = async (api: typeof pets, method: string, url: string, body?: unknown, accept = '') => {
  const response = answer(api, url, { method, headers: { accept }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: await response.text() };
};

group('mock server', () => {
  test('the path and query shape the answer', async () => {
    expect(JSON.parse((await send(pets, 'GET', '/pets/7')).data)).toEqual({
      id: 7,
      kind: 'cat',
      name: 'Miso',
      status: 'available',
      born: '2027-01-01',
      lives: 9,
    });
  });

  test('a list has each member of a union', async () => {
    const list = JSON.parse((await send(pets, 'GET', '/pets')).data) as { kind: string; status: string }[];
    expect(list.map(({ kind, status }) => `${kind} ${status}`)).toEqual(['cat available', 'dog pending']);
  });

  test('a body comes back', async () => {
    const { status, data } = await send(pets, 'POST', '/pets', { kind: 'cat', name: 'Tom', status: 'sold', lives: 3 });
    expect(status).toBe(201);
    expect(JSON.parse(data)).toMatchObject({ name: 'Tom', status: 'sold', lives: 3 });
  });

  test('an unknown path is 404', async () => {
    expect((await send(pets, 'GET', '/nope')).status).toBe(404);
  });

  test('a stream has three events', async () => {
    const { data } = await send(open('assistant'), 'POST', '/replies', { question: 'x' }, 'text/event-stream');
    expect(data).toBe('event: word\ndata: data 1\n\nevent: done\ndata: data 2\n\nevent: word\ndata: data 3\n\n');
  });
});

group('starter code', () => {
  test('starts with an operation that needs nothing', () => {
    expect(starterCode(describe(pets))).toContain('const { data: pets } = await client.listPets();');
  });

  test('fills required values and skips taken names', () => {
    const operation = describe(pets).find(({ name }) => name === 'createPet')!;
    expect(withFreeName(operation, 'const pet = 1;')).toBe(`const { data: pet2 } = await client.createPet(null, {
  kind: 'cat',
  name: 'Miso',
  status: 'available',
  lives: 9,
});
console.log(pet2);
`);
  });

  test('a file field gets a file', () => {
    const operation = describe(pets).find(({ name }) => name === 'uploadPhoto')!;
    expect(operation.call).toContain("{ photo: new File(['contents'], 'photo.txt') }");
  });
});

group('the command for the CLI', () => {
  test('reads the URL, which completes relative servers, and the file after an edit', () => {
    const url = 'https://example.com/v3/openapi.json';
    expect(toSource({ url, isEdited: false })).toBe(url);
    expect(toSource({ url, isEdited: true })).toBe('./openapi.yaml');
    expect(toSource({ isEdited: false })).toBe('./openapi.yaml');
  });

  test('quotes shell characters in a URL', () => {
    expect(toSource({ url: "https://example.com/$(id)?a=1&b='", isEdited: false })).toBe(
      "'https://example.com/$(id)?a=1&b=%27'",
    );
  });
});
