// Generates clients and runs playground code away from the page, so neither can freeze it.
import { load as parseYaml, YAMLException } from 'js-yaml';

import { load } from '../../../src/load';
import { render } from '../../../src/render';
import type { Generated, GenerateJob, LoadJob, RunEvent, RunJob } from './engine';
import { answer } from './mock-server';
import { type Api, describe, readApi } from './operations';

const scope = globalThis as unknown as {
  postMessage: (message: unknown) => void;
  addEventListener: (type: string, listener: (event: MessageEvent & PromiseRejectionEvent) => void) => void;
  __playground: unknown;
  fetch: () => Promise<Response>;
};

let emit: (event: RunEvent) => void = () => {};

scope.addEventListener('message', async ({ data }) => {
  const { id, job } = data as { id: number; job: GenerateJob | LoadJob | RunJob };
  try {
    emit = (event) => scope.postMessage({ id, event });
    scope.postMessage({ id, result: await perform(job) });
  } catch (error) {
    const line = error instanceof YAMLException ? (error.mark?.line ?? 0) + 1 : undefined;
    const message =
      error instanceof YAMLException ? error.reason : error instanceof Error ? error.message : String(error);
    scope.postMessage({ id, error: message, line });
  }
});

scope.addEventListener('unhandledrejection', (event) => {
  event.preventDefault();
  emit({ type: 'log', level: 'error', text: toText(event.reason) });
});

async function perform(job: GenerateJob | LoadJob | RunJob): Promise<unknown> {
  if (job.type === 'generate') return generate(job);
  if (job.type === 'load') return loadText(job.url);
  await run(job);
  return true;
}

function generate({ text, sourceUrl }: GenerateJob): Generated {
  const input = parseYaml(text);
  const { code, schemaCount } = render(input, { sourceUrl });
  const server = /DEFAULT_SERVER: string \| undefined = "([^"]+)"/.exec(code)?.[1];
  return { code, schemaCount, server, operations: describe(readApi(input)) };
}

/** Keeps the text of the document, unless it is spread over several files. */
async function loadText(url: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error(
      'This page cannot read that URL. Its server may not allow other sites (CORS). Paste the document instead, or run the CLI.',
    );
  }
  if (!response.ok) throw new Error(`The URL answered with status ${response.status}.`);
  const text = await response.text();
  return /["']?\$ref["']?\s*:\s*["']?[^"'#\s]/.test(text) ? JSON.stringify(await load(url), null, 2) : text;
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (value instanceof Blob) return `Blob { type: "${value.type}", size: ${value.size} }`;
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Runs compiled code against the generated client, the same file that a user gets. */
async function run({ client, code, text, isLive }: RunJob): Promise<void> {
  const api = isLive ? undefined : readApi(parseYaml(text));
  const log =
    (level: 'log' | 'warn' | 'error') =>
    (...values: unknown[]) =>
      emit({ type: 'log', level, text: values.map(toText).join(' ') });
  scope.__playground = {
    fetch: sender(api),
    console: {
      ...console,
      log: log('log'),
      info: log('log'),
      table: log('log'),
      warn: log('warn'),
      error: log('error'),
    },
  };
  // Code is checked on every edit. Only Run may reach the network.
  if (!isLive) scope.fetch = () => new Promise(() => {});
  await importCode(client, code);
}

/** Shows each request and its response, and sends it or makes an answer up. */
function sender(api?: Api) {
  const send = globalThis.fetch;
  return async (url: string, init: RequestInit): Promise<Response> => {
    // The browser writes the boundary when it sends a form.
    const own = init.body instanceof FormData ? [['content-type', 'multipart/form-data'] as [string, string]] : [];
    emit({
      type: 'request',
      method: init.method ?? 'GET',
      url,
      headers: [...new Headers(init.headers), ...own],
      body: await bodyText(init.body),
    });
    const start = performance.now();
    let response: Response;
    try {
      response = api ? answer(api, url, init) : await send(url, init);
    } catch (error) {
      const text = 'The server did not answer, or does not allow requests from other sites (CORS).';
      emit({ type: 'log', level: 'warn', text });
      throw error;
    }
    const ms = api ? undefined : Math.round(performance.now() - start);
    emit({ type: 'response', status: response.status, text: await preview(response), ms });
    return response;
  };
}

async function preview(response: Response): Promise<string> {
  const type = response.headers.get('content-type') ?? '';
  if (/event-stream|jsonl|ndjson|json-seq/.test(type)) return 'A stream. Its items appear as the code reads them.';
  const copy = response.clone();
  if (/json|text|xml/.test(type)) return prettyText(await copy.text());
  return type ? `${(await copy.arrayBuffer()).byteLength} bytes` : '';
}

async function bodyText(data: unknown): Promise<string | undefined> {
  if (data === undefined || data === null) return undefined;
  if (data instanceof FormData) {
    return [...data]
      .map(([name, value]) => `${name}: ${value instanceof File ? `(file ${value.name})` : value}`)
      .join('\n');
  }
  return data instanceof Blob ? data.text() : prettyText(data);
}

function prettyText(data: unknown): string {
  if (typeof data !== 'string') return toText(data);
  try {
    return JSON.stringify(JSON.parse(data), null, 2);
  } catch {
    return data;
  }
}

async function importCode(client: string, code: string) {
  const urls: string[] = [];
  const toModule = (source: string, imports: Record<string, string> = {}) => {
    const linked = source.replace(/(from\s*|import\s*)(['"])([^'"\n]+)\2/g, (found, keyword, quote, name) =>
      imports[name] ? `${keyword}${quote}${imports[name]}${quote}` : found,
    );
    const url = URL.createObjectURL(new Blob([linked], { type: 'text/javascript' }));
    urls.push(url);
    return url;
  };
  const entry = toModule(`const { console } = globalThis.__playground;\n${code}`, {
    './generated': toModule(`const { fetch } = globalThis.__playground;\n${client}`),
  });
  try {
    await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ entry);
  } finally {
    urls.forEach((url) => URL.revokeObjectURL(url));
  }
}
