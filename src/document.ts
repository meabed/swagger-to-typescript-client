import { upgrade } from '@scalar/openapi-upgrader';

import { camelCase, isIdentifier, uniqueNames } from './names.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** A JSON Schema of OpenAPI 3.1 and later. `true` allows everything, `false` nothing. */
export type Schema = boolean | SchemaObject;
export interface SchemaObject {
  $ref?: string;
  $dynamicRef?: string;
  type?: string | string[];
  const?: Json;
  enum?: Json[];
  format?: string;
  contentMediaType?: string;
  contentEncoding?: string;
  properties?: Record<string, Schema>;
  patternProperties?: Record<string, Schema>;
  additionalProperties?: Schema;
  unevaluatedProperties?: Schema;
  propertyNames?: Schema;
  required?: string[];
  items?: Schema;
  prefixItems?: Schema[];
  minItems?: number;
  allOf?: Schema[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  discriminator?: { propertyName: string; mapping?: Record<string, string> };
  readOnly?: boolean;
  writeOnly?: boolean;
  deprecated?: boolean;
  title?: string;
  description?: string;
  example?: Json;
  examples?: Json[];
  [keyword: string]: unknown;
}

export interface Ref {
  $ref?: string;
}
export interface MediaType extends Ref {
  example?: unknown;
  schema?: Schema;
  /** One item of a stream, such as `text/event-stream` (OpenAPI 3.2). */
  itemSchema?: Schema;
  encoding?: Record<string, { contentType?: string; style?: string; explode?: boolean; allowReserved?: boolean }>;
}
export interface Parameter extends Ref {
  name: string;
  in: 'path' | 'query' | 'header' | 'cookie' | 'querystring';
  required?: boolean;
  deprecated?: boolean;
  description?: string;
  style?: string;
  explode?: boolean;
  allowReserved?: boolean;
  schema?: Schema;
  content?: Record<string, MediaType>;
}
export interface RequestBody extends Ref {
  required?: boolean;
  description?: string;
  content?: Record<string, MediaType>;
}
export interface Response extends Ref {
  description?: string;
  headers?: Record<string, Ref & { description?: string; deprecated?: boolean }>;
  content?: Record<string, MediaType>;
}
export interface Server {
  url: string;
  name?: string;
  description?: string;
  variables?: Record<string, { default?: string; enum?: string[]; description?: string }>;
}
export interface Operation {
  operationId?: string;
  summary?: string;
  description?: string;
  deprecated?: boolean;
  externalDocs?: { url?: string };
  parameters?: Parameter[];
  requestBody?: RequestBody;
  responses?: Record<string, Response>;
  callbacks?: Record<string, Ref & Record<string, PathItem>>;
  security?: Record<string, string[]>[];
  servers?: Server[];
}
export interface PathItem extends Ref {
  parameters?: Parameter[];
  servers?: Server[];
  additionalOperations?: Record<string, Operation>;
  [method: string]: unknown;
}
export interface SecurityScheme extends Ref {
  type: string;
  scheme?: string;
  in?: string;
  name?: string;
  description?: string;
}
export interface Document {
  info?: { title?: string; version?: string; description?: string };
  servers?: Server[];
  paths?: Record<string, PathItem>;
  webhooks?: Record<string, PathItem>;
  security?: Record<string, string[]>[];
  components?: { schemas?: Record<string, Schema>; securitySchemes?: Record<string, SecurityScheme> };
}

export const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'];

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads any version, 2.0 to 3.2, as the one shape of OpenAPI 3.1 and later. */
export function normalize(input: unknown): Document {
  if (!isObject(input)) throw new Error('This is not an OpenAPI document. Expected a JSON or YAML object.');
  const version = `${(input.swagger ?? input.openapi ?? '') as string}`;
  if (!/^(2\.0|3\.[0-2](\.\d+.*)?)$/.test(version)) {
    throw new Error(
      version
        ? `OpenAPI version "${version}" is not supported. Use 2.0, 3.0, 3.1 or 3.2.`
        : 'This is not an OpenAPI document. It has no "openapi" or "swagger" version field.',
    );
  }
  for (const field of ['paths', 'webhooks', 'components']) {
    if (input[field] != null && !isObject(input[field])) throw new Error(`"${field}" must be an object.`);
  }
  if (!input.paths && !input.webhooks && !input.components) throw new Error('The document has no "paths".');
  for (const path of Object.keys((input.paths as object) ?? {})) {
    if (!path.startsWith('/') && !path.startsWith('x-')) {
      throw new Error(`The path "${path}" must start with "/".`);
    }
  }

  // The upgrade changes its input. A YAML alias becomes its own copy, and a date its text.
  const copy = JSON.parse(JSON.stringify(input));
  if (input.swagger) keepFileResponses(copy);
  return upgrade(copy, '3.1') as Document;
}

/** The upgrade drops the `file` type of a Swagger 2.0 response. */
function keepFileResponses(document: Record<string, unknown>) {
  const pathItems = Object.values((document.paths as Record<string, unknown>) ?? {}).filter(isObject);
  const operations = pathItems.flatMap((item) => Object.values(item).filter(isObject));
  for (const holder of [document, ...operations]) {
    for (const response of Object.values(isObject(holder.responses) ? holder.responses : {})) {
      if (isObject(response) && isObject(response.schema) && response.schema.type === 'file') {
        response.schema = { type: 'string', format: 'binary' };
      }
    }
  }
}

/** Finds what a `$ref` points to. */
export class Resolver {
  private identified?: { ids: Map<string, unknown>; anchors: Map<string, unknown> };

  constructor(private readonly document: Document) {}

  find(ref: string): unknown {
    const [id, fragment = ''] = ref.split('#', 2);
    const root = id ? this.byId(id) : this.document;
    const value = !fragment ? root : fragment.startsWith('/') ? atPointer(root, fragment) : this.byAnchor(fragment);
    if (value === undefined) throw new Error(`The reference "${ref}" points to nothing in the document.`);
    return value;
  }

  /** Follows references of anything but a schema. Fields next to `$ref` win, as OpenAPI 3.1 says. */
  follow<T extends Ref>(value: T, seen: string[] = []): T {
    if (!value?.$ref) return value;
    const { $ref, ...siblings } = value;
    if (seen.includes($ref)) throw new Error(`The reference "${$ref}" points to itself.`);
    return { ...this.follow(this.find($ref) as T, [...seen, $ref]), ...siblings } as T;
  }

  private byAnchor(name: string): unknown {
    return (this.identified ??= identify(this.document)).anchors.get(name);
  }

  private byId(id: string): unknown {
    const { ids } = (this.identified ??= identify(this.document));
    const path = `/${id.replace(/^(\.?\/)+/, '')}`;
    return ids.get(id) ?? [...ids].find(([known]) => known.endsWith(path))?.[1];
  }
}

function atPointer(root: unknown, pointer: string): unknown {
  return pointer
    .slice(1)
    .split('/')
    .map((part) => decode(part).replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce<unknown>(
      (value, key) =>
        typeof value === 'object' && value && Object.hasOwn(value, key) ? value[key as never] : undefined,
      root,
    );
}

/** `$id`, `$anchor` and `$dynamicAnchor` name a schema without its place in the document. */
export function identify(document: Document) {
  const ids = new Map<string, unknown>();
  const anchors = new Map<string, unknown>();
  const visit = (value: unknown) => {
    if (typeof value !== 'object' || !value) return;
    const { $id, $anchor, $dynamicAnchor } = value as Record<string, unknown>;
    if (typeof $id === 'string' && !ids.has($id)) ids.set($id, value);
    for (const name of [$anchor, $dynamicAnchor]) {
      if (typeof name === 'string' && !anchors.has(name)) anchors.set(name, value);
    }
    Object.values(value).forEach(visit);
  };
  // A shared schema comes before the places that use it.
  visit(document.components);
  visit(document);
  return { ids, anchors };
}

function decode(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export interface Endpoint {
  /** The unique name of the method on the client. */
  name: string;
  method: string;
  path: string;
  operation: Operation;
  parameters: Parameter[];
  servers?: Server[];
}

/** Every operation of a path item, with the parameters of its path. */
export function operationsOf(
  resolver: Resolver,
  source: PathItem,
): Pick<Endpoint, 'method' | 'operation' | 'parameters'>[] {
  const item = resolver.follow(source);
  const operations = [
    ...METHODS.filter((method) => isObject(item[method])).map((method) => [method, item[method]] as const),
    ...Object.entries(item.additionalOperations ?? {}),
  ];
  return operations.map(([method, value]) => {
    const operation = value as Operation;
    const parameters = new Map(
      [...(item.parameters ?? []), ...(operation.parameters ?? [])]
        .map((parameter) => resolver.follow(parameter))
        .map((parameter) => [`${parameter.in} ${parameter.name}`, parameter]),
    );
    return { method: method.toUpperCase(), operation, parameters: [...parameters.values()] };
  });
}

/** Lists the endpoints of `paths`, each with a unique method name. */
export function endpointsOf(document: Document, resolver: Resolver): Endpoint[] {
  const unique = uniqueNames();
  const nameOf = ({ operationId }: Operation, method: string, path: string) => {
    const words = path.replace(/\{([^}]*)\}/g, ' by $1 ');
    if (!operationId) return unique(camelCase(`${method.toLowerCase()} ${words}`));
    return unique(isIdentifier(operationId) ? operationId : camelCase(operationId));
  };
  return Object.entries(document.paths ?? {})
    .filter(([path]) => path.startsWith('/'))
    .flatMap(([path, item]) =>
      operationsOf(resolver, item).map((endpoint) => ({
        ...endpoint,
        path,
        name: nameOf(endpoint.operation, endpoint.method, path),
        servers: endpoint.operation.servers ?? resolver.follow(item).servers,
        parameters: withPathParameters(path, endpoint.parameters),
      })),
    );
}

/** A `{name}` in the path without a declared parameter still needs a value. */
function withPathParameters(path: string, parameters: Parameter[]): Parameter[] {
  const declared = new Set(parameters.filter((parameter) => parameter.in === 'path').map(({ name }) => name));
  const missing = [...path.matchAll(/\{([^}]*)\}/g)].map(([, name]) => name).filter((name) => !declared.has(name));
  return [
    ...parameters,
    ...[...new Set(missing)].map((name): Parameter => ({
      name,
      in: 'path',
      required: true,
      schema: { type: 'string' },
    })),
  ];
}
