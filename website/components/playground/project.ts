import { strFromU8, strToU8, unzlibSync, zlibSync } from 'fflate';

/** What the playground opens, keeps and shares. */
export type Project = {
  /** Where the document comes from. */
  url?: string;
  /** The document. Unset: it is read from the URL. */
  text?: string;
  /** Unset: a first call for the document. */
  code?: string;
};

const STORAGE_KEY = 'openapi-playground';

export function toLink(project: Project): string {
  const bytes = zlibSync(strToU8(JSON.stringify(project)), { level: 9 });
  const text = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
  return `${location.origin}${location.pathname}#p=${text.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;
}

/** The project of a shared link, or undefined when there is none or it was cut. */
function fromLink(hash: string): Project | undefined {
  if (!hash.startsWith('#p=')) return undefined;
  try {
    const text = atob(hash.slice(3).replaceAll('-', '+').replaceAll('_', '/'));
    return toProject(strFromU8(unzlibSync(Uint8Array.from(text, (char) => char.charCodeAt(0)))));
  } catch {
    return undefined;
  }
}

function toProject(json: string): Project | undefined {
  const value: unknown = JSON.parse(json);
  if (!value || typeof value !== 'object') return undefined;
  const { url, text, code } = value as Record<string, unknown>;
  const read = (item: unknown) => (typeof item === 'string' ? item : undefined);
  if (!read(url) && !read(text)) return undefined;
  return { url: read(url), text: read(text), code: read(code) };
}

/** Opens a shared link first, then what this tab had before a reload. */
export function restoreProject(): { project?: Project; isShared: boolean } {
  const shared = fromLink(location.hash);
  if (location.hash.startsWith('#p=')) history.replaceState(null, '', location.pathname);
  if (shared) return { project: shared, isShared: true };
  try {
    return { project: toProject(sessionStorage.getItem(STORAGE_KEY) ?? 'null'), isShared: false };
  } catch {
    return { isShared: false };
  }
}

/** Kept for this tab only, since a document can be private. */
export function keepProject(project: Project) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(project));
  } catch {
    // Storage is full or blocked; the playground works without it.
  }
}

/** What the CLI reads: the URL completes relative servers, so the local file is only for a document without one or with edits. */
export function toSource({ url, isEdited }: { url?: string; isEdited: boolean }): string {
  if (!url || isEdited) return './openapi.yaml';
  // A shared link can hold any URL, and people paste the command into a terminal.
  return /^[\w:/.@%~+=,-]+$/.test(url) ? url : `'${url.replaceAll("'", '%27')}'`;
}

/** Opens a Node.js project with the CLI on StackBlitz, where it runs in the browser through WebAssembly. */
export function openInStackBlitz(source: string, text: string, code: string) {
  const manifest = {
    name: 'openapi-playground',
    private: true,
    type: 'module',
    scripts: {
      generate: `gen-sdk --swagger ${source} --output ./generated`,
      start: 'npm run generate && tsx main.ts',
    },
    devDependencies: { 'swagger-to-typescript-client': 'latest', tsx: 'latest' },
  };
  const compilerOptions = {
    target: 'esnext',
    module: 'esnext',
    moduleResolution: 'bundler',
    strict: true,
    noEmit: true,
  };
  const fields = {
    'project[title]': 'swagger-to-typescript-client playground',
    'project[description]': 'A typed client generated from an OpenAPI document',
    'project[template]': 'node',
    'project[files][package.json]': JSON.stringify(manifest, null, 2),
    'project[files][tsconfig.json]': JSON.stringify({ compilerOptions }, null, 2),
    'project[files][openapi.yaml]': text,
    'project[files][main.ts]': code,
  };
  const form = document.createElement('form');
  Object.assign(form, { method: 'POST', action: 'https://stackblitz.com/run?file=main.ts', target: '_blank' });
  for (const [name, value] of Object.entries(fields)) {
    // A textarea keeps the line breaks.
    form.append(Object.assign(document.createElement('textarea'), { name, value }));
  }
  form.hidden = true;
  document.body.append(form);
  form.submit();
  form.remove();
}
