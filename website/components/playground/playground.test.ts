import { describe as group, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { load } from 'js-yaml';

import { answer } from './mock-server';
import { describe, readApi, starterCode, withFreeName } from './operations';

const open = (name: string) => readApi(load(readFileSync(join(import.meta.dir, `../../lib/${name}.yaml`), 'utf8')));
const pets = open('pets');
const send = (api: typeof pets, method: string, url: string, data?: unknown, accept?: string) =>
  answer(api, {
    method,
    url,
    data: data && JSON.stringify(data),
    headers: new AxiosHeaders(accept ? { Accept: accept } : {}),
  } as InternalAxiosRequestConfig);

group('mock server', () => {
  test('the path and query shape the answer', () => {
    expect(JSON.parse(send(pets, 'GET', '/pets/7').data)).toEqual({
      id: 7,
      kind: 'cat',
      name: 'Miso',
      status: 'available',
      born: '2027-01-01',
      lives: 9,
    });
  });

  test('a list has each member of a union', () => {
    const list = JSON.parse(send(pets, 'GET', '/pets').data) as { kind: string; status: string }[];
    expect(list.map(({ kind, status }) => `${kind} ${status}`)).toEqual(['cat available', 'dog pending']);
  });

  test('a body comes back', () => {
    const { status, data } = send(pets, 'POST', '/pets', { kind: 'cat', name: 'Tom', status: 'sold', lives: 3 });
    expect(status).toBe(201);
    expect(JSON.parse(data)).toMatchObject({ name: 'Tom', status: 'sold', lives: 3 });
  });

  test('an unknown path is 404', () => {
    expect(send(pets, 'GET', '/nope').status).toBe(404);
  });

  test('a stream has three events', () => {
    const { data } = send(open('assistant'), 'POST', '/replies', { question: 'x' }, 'text/event-stream');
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
