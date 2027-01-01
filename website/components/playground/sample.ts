import { isObject, type Resolver, type Schema, type SchemaObject } from '../../../src/document';
import { isBinary } from '../../../src/schema';

type Options = {
  /** Skips fields that the other side does not send, and optional ones when they are not wanted. */
  hidden: 'readOnly' | 'writeOnly';
  isRequiredOnly?: boolean;
};

/** How deep objects and lists go. A schema can contain itself. */
const MAX_DEPTH = 4;

/** Made-up data for a schema, the same data every time. An example in the schema wins. */
export function sample(
  resolver: Resolver,
  schema: Schema | undefined,
  options: Options,
  name = 'value',
  seed = 1,
  depth = 0,
  /** The references that led here without an object or list between them. */
  path: unknown[] = [],
): unknown {
  if (typeof schema !== 'object') return schema === undefined ? undefined : name;
  const same = (item: Schema | undefined, from = path) => sample(resolver, item, options, name, seed, depth, from);
  const ref = schema.$ref ?? schema.$dynamicRef;
  if (ref) {
    const target = resolver.find(ref) as Schema;
    return path.includes(target) ? undefined : same(target, [...path, target]);
  }
  if (isBinary(schema) || depth > MAX_DEPTH) return undefined;
  const next = (item: Schema | undefined, key = name, index = seed) =>
    sample(resolver, item, options, key, index, depth + 1);

  if (schema.const !== undefined) return schema.const;
  const example = schema.example ?? schema.examples?.[0] ?? schema.default;
  if (example !== undefined && seed === 1) return example;
  if (schema.enum?.length) return schema.enum[(seed - 1) % schema.enum.length];

  const branches = schema.oneOf ?? schema.anyOf;
  const branch = branches?.[(seed - 1) % branches.length];
  const parts = [...(schema.allOf ?? []), ...(branch ? [branch] : [])].map((item) => same(item));
  const own = ownSample(schema, options, next, name, seed);
  if (!parts.length) return own;
  const objects = [...parts, own].filter(isObject);
  if (!objects.length) return parts.find((part) => part !== undefined) ?? own;
  const merged: Record<string, unknown> = Object.assign({}, ...objects);

  const { propertyName, mapping = {} } = schema.discriminator ?? {};
  const branchRef = typeof branch === 'object' ? branch.$ref : undefined;
  if (propertyName && branchRef) {
    const key = branchRef.split('/').pop()!;
    merged[propertyName] =
      Object.entries(mapping).find(([, value]) => value === branchRef || value === key)?.[0] ?? key;
  }
  return merged;
}

function ownSample(
  schema: SchemaObject,
  { hidden, isRequiredOnly }: Options,
  next: (item: Schema | undefined, key?: string, index?: number) => unknown,
  name: string,
  seed: number,
): unknown {
  const type = [schema.type ?? (schema.properties ? 'object' : schema.items ? 'array' : 'string')].flat()[0];
  switch (type) {
    case 'object': {
      const entries = Object.entries(schema.properties ?? {})
        .filter(([, item]) => typeof item !== 'object' || !item[hidden])
        .filter(([key]) => !isRequiredOnly || schema.required?.includes(key))
        .map(([key, item]) => [key, next(item, key)] as const)
        .filter(([, value]) => value !== undefined);
      if (!entries.length && isObject(schema.additionalProperties))
        return { key: next(schema.additionalProperties, 'value') };
      return Object.fromEntries(entries);
    }
    case 'array': {
      if (schema.prefixItems) return schema.prefixItems.map((item) => next(item));
      const length = isRequiredOnly ? 1 : 2;
      return Array.from({ length }, (_, index) => next(schema.items, name, index + 1)).filter(
        (item) => item !== undefined,
      );
    }
    case 'integer':
      return seed;
    case 'number':
      return seed * 1.5;
    case 'boolean':
      return seed % 2 === 1;
    case 'null':
      return null;
    default:
      return sampleText(schema.format, name, seed);
  }
}

function sampleText(format: string | undefined, name: string, seed: number): string {
  const date = new Date(Date.UTC(2027, 0, seed, 9)).toISOString();
  switch (format) {
    case 'date-time':
      return date;
    case 'date':
      return date.slice(0, 10);
    case 'email':
      return `user${seed}@example.com`;
    case 'uuid':
      return `00000000-0000-4000-8000-${String(seed).padStart(12, '0')}`;
    case 'uri':
    case 'url':
      return `https://example.com/${name}/${seed}`;
    default:
      return `${name} ${seed}`;
  }
}
