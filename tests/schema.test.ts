import { describe, expect, test } from 'bun:test';

import type { Schema } from '../src/document.ts';
import { render } from '../src/render.ts';

/** The declarations of `components.schemas`, on one line each and without comments. */
function typesOf(schemas: Record<string, unknown>, openapi = '3.1.0', extra: object = {}): Record<string, string> {
  const { code } = render({
    openapi,
    info: { title: 't', version: '1' },
    paths: {},
    components: { schemas },
    ...extra,
  });
  const body = /namespace Schemas \{\n(.*?)\n {2}\}\n\}/s.exec(code)![1].replace(/\/\*\*.*?\*\//gs, '');
  return Object.fromEntries(
    body
      .split(/^ {4}(?=type |interface )/m)
      .filter((text) => text.trim())
      .map((text) => {
        const [, name, type] = /^(?:type|interface) (\S+)(?: =)? (.*)$/.exec(text.replace(/\s+/g, ' ').trim())!;
        return [name, type.replace(/;$/, '').replaceAll('Components.Schemas.', '')];
      }),
  );
}
const typeOf = (schema: unknown, openapi?: string) => typesOf({ It: schema }, openapi).It;

describe('a schema', () => {
  const cases: [string, Schema, string][] = [
    ['nothing', {}, 'unknown'],
    ['false', { not: {} }, 'never'],
    ['a list of types', { type: ['string', 'null'] }, 'string | null'],
    ['an enum with its types', { type: ['string', 'null'], enum: ['a', 'b'] }, '"a" | "b" | null'],
    ['a text enum that YAML read as booleans', { type: 'string', enum: [true, 1] }, '"true" | "1"'],
    ['a constant object', { const: { a: [1, null] } }, '{ a: [1, null] }'],
    ['an array of a union', { type: 'array', items: { type: ['string', 'number'] } }, '(string | number)[]'],
    ['an array without items', { type: 'array' }, 'unknown[]'],
    [
      'a tuple with a rest',
      { prefixItems: [{ type: 'string' }, { type: 'number' }], minItems: 1, items: { type: 'boolean' } },
      '[string, number?, ...boolean[]]',
    ],
    ['any object', { type: 'object' }, '{ [key: string]: unknown; }'],
    ['a closed empty object', { type: 'object', additionalProperties: false }, '{ [key: string]: never; }'],
    [
      'extra properties next to declared ones',
      { properties: { id: { type: 'integer' } }, required: ['id'], additionalProperties: { type: 'string' } },
      '{ id: number; [key: string]: string | number; }',
    ],
    ['pattern properties', { patternProperties: { '^x-': { type: 'number' } } }, '{ [key: string]: number; }'],
    [
      'limited property names',
      { type: 'object', propertyNames: { enum: ['a', 'b'] }, additionalProperties: { type: 'number' } },
      '{ [key in "a" | "b"]?: number }',
    ],
    ['a required property that is not declared', { required: ['id'] }, '{ id: unknown; }'],
    [
      'names that are not identifiers',
      { properties: { 'a-b': true, 'c"d': true } },
      '{ "a-b"?: unknown; "c\\"d"?: unknown; }',
    ],
    ['a file', { type: 'string', contentMediaType: 'application/octet-stream' }, 'BinaryData'],
    [
      'an intersection in an array',
      { type: 'array', items: { allOf: [{ properties: { a: {} } }, { properties: { b: {} } }] } },
      '({ a?: unknown; } & { b?: unknown; })[]',
    ],
    ['a union that allows everything', { anyOf: [{ type: 'string' }, {}] }, 'unknown'],
    [
      'a nullable composition',
      { type: ['object', 'null'], allOf: [{ properties: { a: {} } }] },
      '{ a?: unknown; } | null',
    ],
  ];
  test.each(cases)('%s', (_name, schema, expected) => {
    expect(typeOf(schema)).toBe(expected);
  });

  test('OpenAPI 3.0 nullable', () => {
    expect(typeOf({ type: 'string', nullable: true }, '3.0.3')).toBe('string | null');
    expect(
      typesOf({ A: { type: 'string' }, B: { nullable: true, allOf: [{ $ref: '#/components/schemas/A' }] } }, '3.0.3').B,
    ).toBe('A | null');
  });

  test('`required` applies to a property that another part declares', () => {
    const types = typesOf({
      Pet: { type: 'object', properties: { name: { type: 'string' } } },
      Named: { allOf: [{ $ref: '#/components/schemas/Pet' }, { required: ['name'] }] },
      Either: {
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'number' } },
        oneOf: [{ required: ['a'] }, { required: ['b'] }],
      },
    });
    expect(types.Named).toBe('Pet & { name: string; }');
    expect(types.Either).toBe('{ a?: string; b?: number; } & ({ a: string; } | { b: number; })');
  });
});

describe('a discriminator', () => {
  const pets = (kind: object) => ({
    Pet: {
      oneOf: [{ $ref: '#/components/schemas/Cat' }, { $ref: '#/components/schemas/Dog' }],
      discriminator: { propertyName: 'kind' },
    },
    Cat: { type: 'object', properties: { kind } },
    Dog: { type: 'object', properties: { kind } },
  });
  test('gives each branch its literal', () => {
    expect(typesOf(pets({ type: 'string' })).Pet).toBe('(Cat & { kind: "Cat" }) | (Dog & { kind: "Dog" })');
  });
  test('leaves a branch alone that has its own literal', () => {
    expect(typesOf(pets({ const: 'x' })).Pet).toBe('Cat | Dog');
  });
});

describe('a cycle', () => {
  test('between a parent that lists its children and children that extend it', () => {
    const types = typesOf({
      Pet: {
        type: 'object',
        properties: { name: { type: 'string' } },
        oneOf: [{ $ref: '#/components/schemas/Cat' }, { $ref: '#/components/schemas/Dog' }],
      },
      Cat: { allOf: [{ $ref: '#/components/schemas/Pet' }, { properties: { lives: { type: 'number' } } }] },
      Dog: { allOf: [{ $ref: '#/components/schemas/Pet' }, { properties: { tricks: { type: 'number' } } }] },
    });
    expect(types.Pet).toBe('{ name?: string; } & (Cat | Dog)');
    expect(types.Cat).not.toContain('Pet');
    expect(types.Cat).toContain('name?: string');
  });
  test('of unions keeps every other member', () => {
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
    const types = typesOf({
      A: { oneOf: [ref('B'), { type: 'string' }] },
      B: { oneOf: [ref('C'), ref('A'), { type: 'number' }] },
      C: { oneOf: [ref('B'), { type: 'boolean' }] },
    });
    expect(types.A).toBe('boolean | number | string');
    expect(types.C).toBe('string | number | boolean');
  });
  test('through a property', () => {
    expect(typeOf({ properties: { child: { $ref: '#/components/schemas/It' } } })).toBe('{ child?: It; }');
  });
});

describe('a reference', () => {
  test('into another schema gets a type of its own', () => {
    const types = typesOf({
      Order: { properties: { address: { type: 'object', properties: { city: { type: 'string' } } } } },
      Shop: { properties: { address: { $ref: '#/components/schemas/Order/properties/address' } } },
    });
    expect(types.Shop).toBe('{ address?: OrderAddress; }');
    expect(types.OrderAddress).toBe('{ city?: string; }');
  });
  test('by $anchor and $id', () => {
    const types = typesOf({
      A: { $anchor: 'a', type: 'string' },
      B: { $id: 'https://example.com/schemas/b', type: 'number' },
      C: { properties: { a: { $ref: '#a' }, b: { $ref: 'https://example.com/schemas/b' } } },
    });
    expect(types.C).toBe('{ a?: A; b?: B; }');
  });
  test('by $dynamicRef makes a generic schema specific', () => {
    const types = typesOf({
      Page: {
        $defs: { item: { $dynamicAnchor: 'item', not: {} } },
        properties: { data: { type: 'array', items: { $dynamicRef: '#item' } } },
      },
      Pet: { type: 'object' },
      Pets: {
        $defs: { item: { $dynamicAnchor: 'item', $ref: '#/components/schemas/Pet' } },
        $ref: '#/components/schemas/Page',
      },
    });
    expect(types.Pets).toBe('{ data?: Pet[]; }');
  });
  test('to nothing names the reference', () => {
    expect(() => typesOf({ A: { properties: { b: { $ref: '#/components/schemas/Gone' } } } })).toThrow(
      'The reference "#/components/schemas/Gone" points to nothing',
    );
  });
});

describe('readOnly and writeOnly', () => {
  test('make a second type only for schemas that contain them', () => {
    const body = (name: string) => ({
      content: { 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } },
    });
    const post = (name: string) => ({
      post: { requestBody: body(name), responses: { 200: { description: '', ...body(name) } } },
    });
    const types = typesOf(
      {
        User: {
          required: ['id', 'password'],
          properties: { id: { type: 'string', readOnly: true }, password: { type: 'string', writeOnly: true } },
        },
        Team: { properties: { users: { type: 'array', items: { $ref: '#/components/schemas/User' } } } },
        Plain: { properties: { a: { type: 'string' } } },
      },
      '3.1.0',
      { paths: { '/team': post('Team'), '/plain': post('Plain') } },
    );
    expect(types.User).toBe('{ readonly id: string; }');
    expect(types.UserInput).toBe('{ password: string; }');
    expect(types.TeamInput).toBe('{ users?: UserInput[]; }');
    expect(types.PlainInput).toBeUndefined();
  });
});

describe('names', () => {
  test('stay unique and valid', () => {
    const types = typesOf({
      'pet-status': { type: 'string' },
      pet_status: { type: 'number' },
      '2fa': { type: 'boolean' },
    });
    expect(types).toEqual({ PetStatus: 'string', PetStatus2: 'number', _2fa: 'boolean' });
  });
  test('a comment cannot end early', () => {
    const { code } = render({
      openapi: '3.0.0',
      paths: {},
      components: { schemas: { A: { type: 'string', description: 'ends */ alert(1) /*' } } },
    });
    expect(code).toContain('/** ends *\\/ alert(1) /* */');
  });
});

describe('a document', () => {
  test.each([
    ['not an object', 'hello', 'Expected a JSON or YAML object'],
    ['no version', { paths: {} }, 'no "openapi" or "swagger" version'],
    ['an old version', { swagger: '1.2', paths: {} }, '"1.2" is not supported'],
    ['no paths', { openapi: '3.0.0' }, 'has no "paths"'],
    ['a path without a slash', { openapi: '3.0.0', paths: { pets: {} } }, '"pets" must start with "/"'],
  ])('with %s is refused', (_name, document, message) => {
    expect(() => render(document)).toThrow(message);
  });

  test('relative servers start at its URL', () => {
    const document = { openapi: '3.0.0', paths: {}, servers: [{ url: '/v{n}', variables: { n: { default: '2' } } }] };
    const { code } = render(document, { sourceUrl: 'https://api.example.com/docs/openapi.json' });
    expect(code).toContain('DEFAULT_SERVER: string | undefined = "https://api.example.com/v2"');
  });
});
