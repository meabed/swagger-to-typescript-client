import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';

import { isObject } from '../../../src/document';
import { isBinary } from '../../../src/schema';
import type { Api } from './operations';
import { sample } from './sample';

/** Answers a request with made-up data for its operation. What the request sends comes back where the names match. */
export function answer({ resolver, endpoints }: Api, config: InternalAxiosRequestConfig): AxiosResponse {
  const respond = (status: number, statusText: string, data: unknown, type = 'application/json') =>
    ({ status, statusText, data, config, headers: { 'content-type': type }, request: undefined }) as AxiosResponse;

  const [path, query = ''] = (config.url ?? '').split('?');
  const found = endpoints
    .filter(({ method }) => method === config.method?.toUpperCase())
    .map((endpoint) => ({ endpoint, values: match(endpoint.path.split(/[?#]/)[0], path) }))
    .find(({ values }) => values);
  if (!found?.values) return respond(404, 'Not Found', JSON.stringify({ message: 'No operation has this path.' }));

  const responses = Object.entries(found.endpoint.operation.responses ?? {});
  const [status, source] = responses.find(([key]) => key.startsWith('2')) ??
    responses.find(([key]) => key === 'default') ?? ['200', {}];
  const { content = {} } = resolver.follow(source);
  const accept = String(config.headers.Accept ?? '');
  const type = content[accept] ? accept : Object.keys(content)[0];
  const code = Number(status) || 200;
  if (!type) return respond(code, 'OK', '');

  const media = resolver.follow(content[type]);
  const schema = media.itemSchema ?? media.schema;
  const values = (seed: number) => sample(resolver, schema, { hidden: 'writeOnly' }, 'value', seed);
  const items = [1, 2, 3].map(values);
  if (/event-stream/.test(type)) return respond(code, 'OK', items.map(toEvent).join(''), type);
  if (/jsonl|ndjson|json-seq/.test(type))
    return respond(code, 'OK', items.map((item) => `${JSON.stringify(item)}\n`).join(''), type);
  if (isBinary(schema) || config.responseType === 'arraybuffer')
    return respond(code, 'OK', new TextEncoder().encode('made-up file'), type);

  const sent = { ...Object.fromEntries(new URLSearchParams(query)), ...found.values, ...bodyOf(config.data) };
  const data = media.example ?? echo(values(1), sent);
  return respond(code, 'OK', /json|\*/.test(type) ? JSON.stringify(data ?? null) : textOf(data), type);
}

const textOf = (data: unknown) => (typeof data === 'string' ? data : JSON.stringify(data));

function toEvent(item: unknown): string {
  const event = isObject(item) ? item : { data: item };
  return `${['event', 'id', 'data'].map((key) => (event[key] === undefined ? '' : `${key}: ${textOf(event[key])}\n`)).join('')}\n`;
}

function match(template: string, path: string): Record<string, string> | undefined {
  const names = [...template.matchAll(/\{([^}]*)\}/g)].map(([, name]) => name);
  const pattern = template
    .split(/\{[^}]*\}/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('([^/]*)');
  const values = new RegExp(`${pattern}$`).exec(path);
  return values
    ? Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(values[index + 1])]))
    : undefined;
}

function bodyOf(data: unknown): Record<string, unknown> {
  if (typeof data !== 'string') return {};
  try {
    const body: unknown = JSON.parse(data);
    return isObject(body) ? body : {};
  } catch {
    return {};
  }
}

/** `getPet({ petId: 7 })` is another pet than `getPet({ petId: 1 })`. */
function echo(data: unknown, sent: Record<string, unknown>): unknown {
  if (!isObject(data)) return data;
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => {
      const isIdOfPath = key === 'id' && Object.keys(sent).filter((name) => /id$/i.test(name)).length === 1;
      const given = sent[key] ?? (isIdOfPath ? sent[Object.keys(sent).find((name) => /id$/i.test(name))!] : undefined);
      if (given === undefined) return [key, value];
      if (typeof value === 'number') return [key, Number.isNaN(Number(given)) ? value : Number(given)];
      return [key, given];
    }),
  );
}
