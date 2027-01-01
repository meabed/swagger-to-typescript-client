/**
 * The part of every generated client that does not depend on the document.
 * It is kept as text, without backticks or template expressions, so that the generator also runs in a browser.
 */
export const CORE = String.raw`
type Json = Record<string, unknown>;
export type Credential<T> = T | (() => T | Promise<T>);
type RequestParameter = {
  key: string;
  name?: string;
  in: string;
  style: string;
  explode: boolean;
  allowReserved?: boolean;
  type?: string;
};
type Encoding = { contentType?: string; style?: string; explode?: boolean; allowReserved?: boolean };
type Operation = {
  method: string;
  path: string;
  server?: string;
  parameters?: RequestParameter[];
  type?: string;
  /** By media type of the body. */
  encodings?: Record<string, Record<string, Encoding>>;
  accept?: string;
  /** How to read the response, by its media type. JSON and text need nothing. */
  reads?: Record<string, string>;
  security?: string[][];
};
type SecurityScheme = { type: string; in?: string; name?: string; scheme?: string };

type Media = { accept: string | undefined; contentType: string | undefined };
type BuiltRequest = { method: string; url: string; headers: Record<string, string>; body: unknown };

async function buildRequest(
  operation: Operation,
  parameters: Json,
  data: unknown,
  { accept = operation.accept, contentType: type = operation.type ?? '' }: Media,
  security: Json,
): Promise<BuiltRequest> {
  const query: string[] = [];
  const headers: Record<string, string> = {};
  const cookies: string[] = [];
  let path = operation.path;

  for (const parameter of operation.parameters ?? []) {
    const value = parameters[parameter.key];
    const name = parameter.name ?? parameter.key;
    if (value === undefined || value === null) {
      if (parameter.in === 'path') throw new TypeError('Missing path parameter "' + name + '" of ' + operation.path);
      continue;
    }
    const whole = parameter.type && !isForm(parameter.type) ? toText(parameter.type, value) : undefined;
    if (parameter.in === 'path') {
      const text = whole === undefined ? joinParts(name, value, parameter, encode) : encode(whole);
      path = path.split('{' + name + '}').join(text);
    } else if (parameter.in === 'query') {
      query.push(...(whole === undefined ? toPairs(name, value, parameter) : [encode(name) + '=' + encode(whole)]));
    } else if (parameter.in === 'querystring') {
      query.push(...(whole === undefined ? toFormPairs(value) : [encode(whole)]));
    } else if (parameter.in === 'header') {
      headers[name] = whole ?? joinParts(name, value, parameter, String);
    } else if (parameter.in === 'cookie') {
      const pairs = whole === undefined ? expand(name, value, parameter, String) : [[name, whole]];
      cookies.push(...pairs.map(([key, item]) => key + '=' + item));
    }
  }

  const credentials = await resolveCredentials(operation.security ?? [], security);
  for (const [scheme, credential] of credentials) {
    if (scheme.type !== 'apiKey') headers['Authorization'] = toAuthorization(scheme, credential);
    else if (scheme.in === 'header') headers[scheme.name!] = String(credential);
    else if (scheme.in === 'query') query.push(encode(scheme.name!) + '=' + encode(credential));
    else cookies.push(scheme.name + '=' + credential);
  }
  // A browser sends its own cookies, and does not let a page set them here.
  if (cookies.length && typeof document === 'undefined') headers['Cookie'] = cookies.join('; ');
  if (accept) headers['Accept'] = accept;

  const body = encodeBody(data, type, operation.encodings?.[type]);
  // The boundary of a multipart body is written when it is sent.
  const isSent = body !== undefined && body !== null && !(body instanceof FormData);
  if (isSent && type && type !== '*/*') headers['Content-Type'] = type;

  const url = (operation.server ?? '') + path;
  return {
    method: operation.method,
    url: query.length ? url + (url.includes('?') ? '&' : '?') + query.join('&') : url,
    headers,
    body,
  };
}

const isForm = (type: string) => /^application\/x-www-form-urlencoded/i.test(type);
const isJson = (type: string) => /[/+]json\b/i.test(type);
const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
const toString = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value);
const toText = (type: string, value: unknown) => (isJson(type) ? JSON.stringify(value) : toString(value));
const encode = (value: unknown) =>
  encodeURIComponent(toString(value)).replace(/[!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase());
/** Keeps reserved characters and what is already encoded. "#" would end the URL. */
const encodeReserved = (value: unknown) =>
  encodeURI(toString(value)).replace(/%25([0-9a-f]{2})/gi, '%$1').replace(/#/g, '%23');

type Style = { style?: string; explode?: boolean; allowReserved?: boolean };
const DELIMITERS: Record<string, string> = { spaceDelimited: '%20', pipeDelimited: '%7C' };

/** Names and values of a parameter, in one of the styles of OpenAPI. */
function expand(name: string, value: unknown, { style = 'form', explode = true }: Style, write: (value: unknown) => string): [string, string][] {
  if (style === 'deepObject' && typeof value === 'object') return expandDeep(name, value, write);
  if (!Array.isArray(value) && !isRecord(value)) return [[name, write(toString(value))]];
  const entries = Object.entries(value).filter(([, item]) => item !== undefined && item !== null);
  const isList = Array.isArray(value);
  if (explode) return entries.map(([key, item]) => [isList ? name : write(key), write(toString(item))]);
  const items = entries.flatMap(([key, item]) => (isList ? [write(toString(item))] : [write(key), write(toString(item))]));
  return items.length ? [[name, items.join(DELIMITERS[style] ?? ',')]] : [];
}

function expandDeep(name: string, value: unknown, write: (value: unknown) => string): [string, string][] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) && !isRecord(value)) return [[name, write(toString(value))]];
  return Object.entries(value).flatMap(([key, item]) => expandDeep(name + '[' + key + ']', item, write));
}

const toPairs = (name: string, value: unknown, style: Style) =>
  expand(name, value, style, style.allowReserved ? encodeReserved : encode).map(
    // The keys of an exploded object are encoded already.
    ([key, item]) => (isRecord(value) && style.explode !== false && style.style !== 'deepObject' ? key : encode(key)) + '=' + item,
  );

const toFormPairs = (value: unknown, encoding: Record<string, Encoding> = {}) =>
  Object.entries(value as Json)
    .filter(([, item]) => item !== undefined && item !== null)
    .flatMap(([key, item]) => {
      const { contentType, ...style } = encoding[key] ?? {};
      if (contentType && isJson(contentType)) return [encode(key) + '=' + encode(JSON.stringify(item))];
      return toPairs(key, item, style);
    });

/** A path or header value: "simple", "label" or "matrix". */
function joinParts(name: string, value: unknown, parameter: Style, write: (value: unknown) => string): string {
  const isMatrix = parameter.style === 'matrix';
  const hasKeys = isMatrix || (parameter.explode && isRecord(value));
  const parts = expand(name, value, parameter, write).map(([key, item]) => (hasKeys ? key + '=' + item : item));
  if (isMatrix) return parts.map((part) => ';' + part).join('');
  return parameter.style === 'label' ? '.' + parts.join('.') : parts.join(',');
}

function encodeBody(data: unknown, type: string, encoding: Record<string, Encoding> = {}): unknown {
  const isPlain = isRecord(data) && [Object.prototype, null].includes(Object.getPrototypeOf(data));
  if (isPlain && isForm(type)) return toFormPairs(data, encoding).join('&');
  if (isPlain && /^multipart\/form-data/i.test(type)) return toFormData(data, encoding);
  return typeof data === 'string' && isJson(type) ? JSON.stringify(data) : data;
}

/** A list is sent as repeated fields, and an object as JSON. */
function toFormData(data: Json, encoding: Record<string, Encoding>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(data)) {
    const type = encoding[name]?.contentType;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === undefined || item === null) continue;
      if (item instanceof Blob) form.append(name, item);
      else if (type && isJson(type)) form.append(name, new Blob([JSON.stringify(item)], { type }));
      else form.append(name, toString(item));
    }
  }
  return form;
}

/** The first alternative that there are credentials for. */
async function resolveCredentials(alternatives: string[][], security: Json): Promise<[SecurityScheme, unknown][]> {
  const names = alternatives.find((schemes) => schemes.every((name) => security[name] !== undefined)) ?? [];
  return Promise.all(
    names.flatMap((name) => {
      const scheme = securitySchemes[name];
      const credential = security[name];
      const read = async (): Promise<[SecurityScheme, unknown][]> =>
        scheme ? [[scheme, typeof credential === 'function' ? await credential() : credential]] : [];
      return read();
    }),
  ).then((found) => found.flat());
}

function toAuthorization({ scheme = 'bearer' }: SecurityScheme, credential: unknown): string {
  if (scheme.toLowerCase() === 'bearer') return 'Bearer ' + credential;
  if (scheme.toLowerCase() !== 'basic') return scheme + ' ' + credential;
  const { username, password } = credential as { username: string; password: string };
  const bytes = new TextEncoder().encode(username + ':' + password);
  return 'Basic ' + btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}

const parseText = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

async function* readChunks(source: any): AsyncGenerator<string> {
  if (!source || typeof source === 'string') return yield source ?? '';
  const decoder = new TextDecoder();
  if (typeof source.getReader !== 'function') {
    for await (const chunk of source) yield typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    return;
  }
  const reader = source.getReader();
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      yield decoder.decode(next.value, { stream: true });
    }
  } finally {
    // Also when the loop over the events ends early.
    await reader.cancel();
  }
}

async function* splitLines(source: unknown): AsyncGenerator<string> {
  let rest = '';
  for await (const chunk of readChunks(source)) {
    const lines = (rest + chunk).split(/\r\n|\n|\r(?!$)/);
    rest = lines.pop() ?? '';
    yield* lines;
  }
  if (rest) yield rest.replace(/\r$/, '');
}

async function* readLines(source: unknown): AsyncGenerator<unknown> {
  for await (const line of splitLines(source)) {
    const text = line.replace(/^\x1e/, '').trim();
    if (text) yield JSON.parse(text);
  }
}

async function* readEvents(source: unknown): AsyncGenerator<ServerSentEvent> {
  let event: Partial<ServerSentEvent> = {};
  for await (const line of splitLines(source)) {
    if (!line) {
      if (event.data !== undefined) yield event as ServerSentEvent;
      event = {};
      continue;
    }
    const [, field, value = ''] = /^([^:]*):? ?(.*)$/s.exec(line) ?? [];
    if (field === 'data') event.data = event.data === undefined ? value : event.data + '\n' + value;
    else if (field === 'retry') event.retry = Number(value);
    else if (field === 'event' || field === 'id') event[field] = value;
  }
  if (event.data !== undefined) yield event as ServerSentEvent;
}

type OperationName = Exclude<keyof Client, '__axiosInstance'>;

/**
 * A key and a function for libraries that cache requests, such as TanStack Query and SWR.
 * The key starts with the name of the operation.
 */
export function toQuery<Name extends OperationName>(client: Client, name: Name, ...args: Parameters<Client[Name]>) {
  const [parameters, data, config] = args as [Json?, unknown?, RequestConfig?];
  const call = client[name] as unknown as (...args: unknown[]) => Promise<{ data: unknown }>;
  return {
    queryKey: [name, parameters ?? {}, ...(data === undefined || data === null ? [] : [data])] as const,
    queryFn: async ({ signal = config?.signal as AbortSignal | undefined }: { signal?: AbortSignal | undefined } = {}) =>
      (await call(parameters, data, { ...config, signal })).data as Awaited<ReturnType<Client[Name]>>['data'],
  };
}
`;

export const FETCH = String.raw`
/** An answer of the API. */
export interface ApiResponse<Data> {
  data: Data;
  status: number;
  headers: Headers;
  /** The original response. Its body is already read. */
  response: Response;
}
/** Headers that complete the names in the document. */
export interface KnownHeaders<Name extends string> extends Headers {
  get(name: Name | (string & {})): string | null;
}
type ErrorResponse<Status extends number, Data> = ApiResponse<Data> & { status: Status };

/** The API answered with an error status. */
export class ApiError extends Error {
  readonly response: ApiResponse<unknown>;
  constructor(response: ApiResponse<unknown>) {
    super('The API answered with status ' + response.status);
    this.name = 'ApiError';
    this.response = response;
  }
}

/**
 * Whether an error is an answer of the API to this operation. Afterwards "error.response.status"
 * tells which type "error.response.data" has.
 */
export function isOperationError<Name extends keyof OperationErrors>(
  _operation: Name,
  error: unknown,
): error is ApiError & { response: OperationErrors[Name] } {
  return error instanceof ApiError;
}

type FetchOptions = Omit<RequestInit, 'method' | 'body'>;

/** Options of one request: those of fetch, such as "signal" and "headers". */
export interface RequestConfig<Accept extends string = string> extends FetchOptions {
  /** The media type of the response, for an operation that has several. */
  accept?: Accept | undefined;
  /** The media type of the body, for an operation that has several. */
  contentType?: string | undefined;
}

/** The server, the credentials, and options of fetch for every request. */
export interface ClientConfig extends FetchOptions {
  /** Defaults to the first server of the API. */
  baseURL?: string | undefined;
  /** Credentials by security scheme. A function runs for each request, so it can return a fresh token. */
  security?: Security | undefined;
  /** Sends the requests. Wrap the global fetch to log or retry, or pass another client that works like it. */
  fetch?: ((url: string, init: RequestInit) => Promise<Response>) | undefined;
}

/** Creates a client. Without a "baseURL" it calls the first server of the API. */
export function createClient({
  baseURL = DEFAULT_SERVER ?? '',
  security = {},
  fetch: send = (url, init) => fetch(url, init),
  ...defaults
}: ClientConfig = {}): Client {
  const call = (operation: Operation) => async (parameters?: Json | null, data?: unknown, config: RequestConfig = {}) => {
    const { accept = operation.accept, contentType, headers: ownHeaders, ...options } = config;
    const own = new Headers(defaults.headers);
    new Headers(ownHeaders).forEach((value, name) => own.set(name, value));
    const media = { accept, contentType: own.get('Content-Type') ?? contentType };
    const { method, url, headers: built, body } = await buildRequest(operation, parameters ?? {}, data, media, security as Json);
    const headers = new Headers(built);
    own.forEach((value, name) => headers.set(name, value));
    if (body instanceof FormData) headers.delete('Content-Type');

    const response = await send(/^([a-z][a-z\d+.-]*:)?\/\//i.test(url) ? url : baseURL.replace(/\/$/, '') + url, {
      ...defaults,
      ...options,
      method,
      headers,
      ...(body !== undefined && body !== null && { body: toBodyInit(body) }),
    });
    const answer = {
      data: await readBody(response, accept, response.ok ? operation.reads?.[accept ?? ''] : undefined),
      status: response.status,
      headers: response.headers,
      response,
    };
    if (!response.ok) throw new ApiError(answer);
    return answer;
  };
  return Object.fromEntries(
    Object.entries(operations).map(([name, operation]) => [name, call(operation)]),
  ) as unknown as Client;
}

// By name, since not every platform has all of these.
const isBodyInit = (body: unknown) =>
  typeof body === 'string' ||
  ArrayBuffer.isView(body) ||
  /^\[object (Blob|File|FormData|URLSearchParams|ArrayBuffer|ReadableStream)\]$/.test(Object.prototype.toString.call(body));
const toBodyInit = (body: unknown) => (isBodyInit(body) ? body : JSON.stringify(body)) as string;

async function readBody(response: Response, accept = '', reads?: string): Promise<unknown> {
  if (reads === 'blob') return response.blob();
  if (reads) return reads === 'events' ? readEvents(response.body) : readLines(response.body);
  const text = await response.text();
  // Some servers send JSON with the wrong type, or without one.
  const isParsed = isJson(response.headers.get('Content-Type') ?? '') || isJson(accept);
  if (!text && (isParsed || response.status === 204)) return undefined;
  return isParsed ? parseText(text) : text;
}
`;

export const AXIOS = String.raw`
/** Axios options of one request. */
export interface RequestConfig<Accept extends string = string> extends AxiosRequestConfig {
  /** The media type of the response, for an operation that has several. */
  accept?: Accept | undefined;
  /** The media type of the body, for an operation that has several. */
  contentType?: string | undefined;
}

type ErrorResponse<Status extends number, Data> = AxiosResponse<Data> & { status: Status };

/**
 * Whether an error is an answer of the API to this operation. Afterwards "error.response.status"
 * tells which type "error.response.data" has.
 */
export function isOperationError<Name extends keyof OperationErrors>(
  _operation: Name,
  error: unknown,
): error is AxiosError & { response: OperationErrors[Name] } {
  return axios.isAxiosError(error) && error.response !== undefined;
}

/** Axios options of every request, and the credentials of the API. */
export interface ClientConfig extends CreateAxiosDefaults {
  /** Credentials by security scheme. A function runs for each request, so it can return a fresh token. */
  security?: Security | undefined;
}

/** Creates a client. Without a "baseURL" it calls the first server of the API. */
export function createClient({ security = {}, ...defaults }: ClientConfig = {}): Client {
  const instance = axios.create({ ...(DEFAULT_SERVER && { baseURL: DEFAULT_SERVER }), ...defaults });
  const call = (operation: Operation) => async (parameters?: Json | null, data?: unknown, options: RequestConfig = {}) => {
    const { accept = operation.accept, contentType, ...config } = options;
    const own = AxiosHeaders.from(config.headers as Record<string, string>);
    const ownType = own.get('Content-Type');
    const media = { accept, contentType: ownType ? String(ownType) : contentType };
    const { body, headers: built, ...target } = await buildRequest(operation, parameters ?? {}, data, media, security as Json);
    const headers = AxiosHeaders.from(built).set(own);
    if (body instanceof FormData) headers.delete('Content-Type');
    const request: AxiosRequestConfig = { ...config, ...target, data: body, headers };

    const reads = operation.reads?.[accept ?? ''];
    if (!reads || config.responseType) return instance.request(request);
    return reads === 'blob' ? requestBlob(instance, request) : requestStream(instance, request, reads);
  };
  return {
    ...Object.fromEntries(Object.entries(operations).map(([name, operation]) => [name, call(operation)])),
    __axiosInstance: instance,
  } as unknown as Client;
}

/** Axios has no blobs in Node.js, so the bytes become one here. An error keeps its parsed body. */
function requestBlob(instance: AxiosInstance, request: AxiosRequestConfig) {
  return instance.request({
    ...request,
    responseType: 'arraybuffer',
    transformResponse: (data, headers, status) => {
      const isBytes = data instanceof ArrayBuffer || ArrayBuffer.isView(data);
      if (!isBytes) return data;
      if (status && status >= 400) return parseText(new TextDecoder().decode(data as ArrayBuffer));
      return new Blob([data as ArrayBuffer], { type: String(headers['content-type'] ?? '') });
    },
  });
}

async function requestStream(instance: AxiosInstance, request: AxiosRequestConfig, format: string) {
  try {
    // Only fetch streams in a browser. An adapter of your own stays.
    const adapter = Array.isArray(instance.defaults.adapter) ? 'fetch' : instance.defaults.adapter;
    const response = await instance.request({ ...(adapter && { adapter }), ...request, responseType: 'stream' });
    return { ...response, data: format === 'events' ? readEvents(response.data) : readLines(response.data) };
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      let text = '';
      for await (const chunk of readChunks(error.response.data)) text += chunk;
      error.response.data = parseText(text);
    }
    throw error;
  }
}
`;
