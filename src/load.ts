import $RefParser from '@apidevtools/json-schema-ref-parser';

import { type Document, identify, isObject } from './document.ts';

/** Reads a JSON or YAML document from a path or a URL, with the other files that it references in it. */
export async function load(source: string): Promise<unknown> {
  const options = /^https?:/i.test(source) ? { resolve: { sameHost: readerOf(new URL(source).origin) } } : {};
  const document = (await $RefParser.parse(source, options)) as unknown;
  return isObject(document) && hasOtherFiles(document) ? $RefParser.bundle(source, options) : document;
}

/**
 * The host that you name is trusted, also on localhost or a private network.
 * References to another host keep the check of the library against internal addresses.
 */
const readerOf = (origin: string) => ({
  order: 1,
  canRead: ({ url }: { url: string }) => url.startsWith(`${origin}/`),
  async read({ url }: { url: string }) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered with status ${response.status}`);
    return response.text();
  },
});

function hasOtherFiles(document: Document): boolean {
  const { ids } = identify(document);
  const visit = (value: unknown): boolean => {
    if (typeof value !== 'object' || !value) return false;
    const { $ref } = value as { $ref?: unknown };
    if (typeof $ref === 'string' && !$ref.startsWith('#') && !ids.size) return true;
    return Object.values(value).some(visit);
  };
  return visit(document);
}
