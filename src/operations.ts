import {
  type Document,
  type Endpoint,
  isObject,
  type MediaType,
  operationsOf,
  type Parameter,
  type PathItem,
  type RequestBody,
  type Resolver,
  type Response,
  type Schema,
  type Server,
} from './document.ts';
import { comment, indent, pascalCase, propertyKey, uniqueNames } from './names.ts';
import { isBinary, type Mode, type SchemaRenderer } from './schema.ts';

const isJson = (type: string) => /[/+]json\b/i.test(type) || type === '*/*';
const isForm = (type: string) => /^(multipart\/|application\/x-www-form-urlencoded)/i.test(type);
const isFile = (type: string) =>
  /^(image|audio|video|font)\/|^application\/(octet-stream|pdf|zip|gzip|x-tar|vnd\.(ms-|openxmlformats))/i.test(type);
const STREAMS: [RegExp, 'events' | 'lines'][] = [
  [/^text\/event-stream/i, 'events'],
  [/^application\/(jsonl|x-ndjson|json-seq|x-jsonlines)|\+json-seq/i, 'lines'],
];
const streamOf = (type: string) => STREAMS.find(([pattern]) => pattern.test(type))?.[1];

/** The media type a client prefers: JSON, unless there is none. */
const preferred = (content: Record<string, MediaType> = {}) => {
  const types = Object.keys(content);
  return types.find((type) => isJson(type) && !streamOf(type)) ?? types[0];
};

interface Body {
  text: string;
  /** How the client reads the response. */
  reads?: 'blob' | 'events' | 'lines';
}

interface Result {
  status: string;
  name: string;
  response: Response;
  /** One per media type, the preferred one first. */
  bodies: (Body & { type: string })[];
  text: string;
}

/** What sends the requests of a generated client. */
export type ClientKind = 'fetch' | 'axios';

/** Renders types and the request table of operations. */
export class OperationRenderer {
  constructor(
    private readonly document: Document,
    private readonly resolver: Resolver,
    private readonly schemas: SchemaRenderer,
    private readonly client: ClientKind,
  ) {}

  /** What a media type holds once the client has read or before it has sent it. */
  private body(type: string, source: MediaType, mode: Mode): Body {
    const media = this.resolver.follow(source);
    const schema = media.schema;
    const stream = streamOf(type);
    if (stream) {
      const fallback = stream === 'events' ? 'ServerSentEvent' : 'unknown';
      const item = media.itemSchema === undefined ? fallback : this.schemas.render(media.itemSchema, mode);
      return mode === 'read' ? { text: `AsyncIterable<${item}>`, reads: stream } : { text: 'string | BinaryData' };
    }
    if (isBinary(this.resolved(schema)) || (isFile(type) && !isJson(type)))
      return { text: 'BinaryData', reads: 'blob' };
    if (isJson(type) || isForm(type)) return { text: this.schemas.render(schema, mode) };
    // Nothing parses XML and other text, so an object in the schema still arrives as text.
    return { text: 'string' };
  }

  private resolved(schema?: Schema): Schema | undefined {
    return typeof schema === 'object' && schema.$ref ? (this.resolver.find(schema.$ref) as Schema) : schema;
  }

  private requestBody(source: RequestBody | undefined, mode: Mode) {
    if (!source) return undefined;
    const body = this.resolver.follow(source);
    const types = Object.entries(body.content ?? {}).map(([type, media]) => this.body(type, media, mode).text);
    return { ...body, text: [...new Set(types)].join(' | ') || 'unknown' };
  }

  private responses(source: Record<string, Response> = {}, mode: Mode): Result[] {
    return Object.entries(source)
      .filter(([status]) => !status.startsWith('x-'))
      .map(([status, value]) => {
        const response = this.resolver.follow(value);
        const content = response.content ?? {};
        const first = preferred(content);
        const bodies = Object.entries(content)
          .map(([type, media]) => ({ type, ...this.body(type, media, mode) }))
          .sort((a, b) => Number(b.type === first) - Number(a.type === first));
        return { status, name: statusName(status), response, bodies, text: bodies[0]?.text ?? 'void' };
      });
  }

  /** Header names in lower case, as clients list them. */
  private headers({ headers = {} }: Response): string {
    const fields = Object.entries(headers)
      .filter(([name]) => name.toLowerCase() !== 'content-type')
      .map(([name, source]) => {
        const { description, deprecated } = this.resolver.follow(source);
        return `${comment([description, deprecated && '@deprecated'])}${propertyKey(name.toLowerCase())}?: string;`;
      });
    return fields.length ? `{\n${indent(fields.join('\n'))}\n}` : '';
  }

  /** The type of a parameter. Inside `content` it is JSON, or text. */
  private parameterType(parameter: Parameter, mode: Mode): string {
    const [media] = Object.values(parameter.content ?? {});
    const schema = media ? this.resolver.follow(media).schema : parameter.schema;
    const text = this.schemas.render(schema, mode);
    return text === 'unknown' ? 'any' : text;
  }

  /** Types of one operation, also of a webhook or a callback, where the server makes the request. */
  private namespace(
    name: string,
    { operation, parameters }: Pick<Endpoint, 'operation' | 'parameters'>,
    isIncoming: boolean,
  ): string {
    const [sent, received]: Mode[] = isIncoming ? ['read', 'write'] : ['write', 'read'];
    const blocks: string[] = [];
    if (parameters.length) {
      const fields = keysOf(parameters).map(([key, parameter]) => {
        const doc = comment([parameter.description, parameter.deprecated && '@deprecated']);
        return `${doc}${propertyKey(key)}${parameter.required ? '' : '?'}: ${this.parameterType(parameter, sent)};`;
      });
      blocks.push(`interface Parameters {\n${indent(fields.join('\n'))}\n}`);
    }
    const body = this.requestBody(operation.requestBody, sent);
    if (body) blocks.push(`${comment([body.description])}type RequestBody = ${body.text};`);

    const responses = this.responses(operation.responses, received).flatMap(({ name: status, text, response }) => {
      const headers = this.headers(response);
      return [
        `${comment([response.description])}type ${status} = ${text};`,
        ...(headers ? [`interface ${status}Headers ${headers}`] : []),
      ];
    });
    if (responses.length) blocks.push(`namespace Responses {\n${indent(responses.join('\n'))}\n}`);

    const callbacks = Object.entries(operation.callbacks ?? {}).filter(([, callback]) => isObject(callback));
    if (callbacks.length) {
      const items = callbacks.flatMap(([key, callback]) =>
        Object.values(this.resolver.follow(callback))
          .filter(isObject)
          .map((item) => [key, item as PathItem] as const),
      );
      blocks.push(`namespace Callbacks {\n${indent(this.incoming(items))}\n}`);
    }
    return `namespace ${name} {\n${indent(blocks.join('\n'))}\n}`;
  }

  /** Requests that the server makes: webhooks and callbacks. */
  incoming(items: (readonly [string, PathItem])[]): string {
    const unique = uniqueNames(RESERVED);
    return items
      .flatMap(([key, item]) =>
        operationsOf(this.resolver, item).map((endpoint) => this.namespace(unique(pascalCase(key)), endpoint, true)),
      )
      .join('\n');
  }

  /** The types, the method and the request table entry of each endpoint. */
  endpoints(endpoints: Endpoint[]) {
    const unique = uniqueNames(RESERVED);
    return endpoints.map((endpoint) => {
      const { name, method, path, operation, parameters } = endpoint;
      const typeName = unique(pascalCase(name));
      const body = operation.requestBody && this.resolver.follow(operation.requestBody);
      const responses = this.responses(operation.responses, 'read');
      const successes = responses.filter(({ status }) => status.startsWith('2'));
      const results = successes.length ? successes : responses.filter(({ status }) => status === 'default');
      const main = results.find(({ bodies }) => bodies.length)?.bodies ?? [];

      const needsBody = Boolean(body?.required);
      const needsParameters = parameters.some((parameter) => parameter.required);
      const parametersType = parameters.length ? `Paths.${typeName}.Parameters` : 'Record<string, never>';
      const signature = [
        needsParameters
          ? `parameters: ${parametersType}`
          : `parameters${needsBody ? '' : '?'}: ${parametersType} | null${needsBody ? ' | undefined' : ''}`,
        body
          ? `data${needsBody ? '' : '?'}: ${needsBody ? '' : 'null | '}Paths.${typeName}.RequestBody`
          : 'data?: null',
      ];
      const responsesOf = `Paths.${typeName}.Responses`;
      const responseType = this.client === 'axios' ? 'AxiosResponse' : 'ApiResponse';
      const resultOf = (texts: string[]) =>
        results
          .map((result, index) => {
            const names = `${responsesOf}.${result.name}Headers`;
            const headers =
              this.headers(result.response) &&
              `{ headers: ${this.client === 'axios' ? names : `KnownHeaders<keyof ${names}>`} }`;
            const status = results.length > 1 && /^\d+$/.test(result.status) && `{ status: ${result.status} }`;
            return [`${responseType}<${texts[index]}>`, headers, status].filter(Boolean).join(' & ');
          })
          .map((text, _, all) => (all.length > 1 && text.includes(' & ') ? `(${text})` : text))
          .join(' | ') || `${responseType}<unknown>`;
      // With several media types, `accept` picks the type of the response.
      const texts = new Map(
        main.map(({ type }) => [
          type,
          resultOf(
            results.map(({ bodies, name: key }) => {
              const body = bodies.find((item) => item.type === type);
              return !body || body === bodies[0] ? `${responsesOf}.${key}` : body.text;
            }),
          ),
        ]),
      );
      const hasChoice = new Set(main.map(({ text }) => text)).size > 1;
      const choices = [...texts].map(([type, text]) => `${JSON.stringify(type)}: ${text};`);
      const generic = hasChoice
        ? `<Accept extends ${main.map(({ type }) => JSON.stringify(type)).join(' | ')} = ${JSON.stringify(main[0].type)}>`
        : '';
      const result = hasChoice
        ? `{\n${indent(choices.join('\n'))}\n}[Accept]`
        : resultOf(results.map(({ name: key }) => `${responsesOf}.${key}`));
      signature.push(`config?: RequestConfig${hasChoice ? '<Accept>' : ''}`);
      const doc = comment([
        operation.summary,
        operation.description !== operation.summary && operation.description,
        `\`${method} ${path}\``,
        operation.externalDocs?.url && `@see ${operation.externalDocs.url}`,
        operation.deprecated && '@deprecated',
      ]);
      const errors = responses.filter((response) => !results.includes(response));
      return {
        types: this.namespace(typeName, endpoint, false),
        method: `${doc}${propertyKey(name)}${generic}(\n  ${signature.join(',\n  ')},\n): Promise<${result}>;`,
        errors: errors.length
          ? `${propertyKey(name)}: ${errors
              .map(
                ({ status, name: key }) =>
                  `ErrorResponse<${/^\d+$/.test(status) ? status : 'number'}, ${responsesOf}.${key}>`,
              )
              .join(' | ')};`
          : '',
        entry: `${propertyKey(name)}: ${JSON.stringify(this.request(endpoint, body, main))},`,
      };
    });
  }

  /** What the client needs at run time to make the request. Defaults are left out. */
  private request(endpoint: Endpoint, body: RequestBody | undefined, main: Result['bodies']) {
    const { method, path, parameters, servers, operation } = endpoint;
    const encodings = Object.entries(body?.content ?? {})
      .map(([type, media]) => [type, this.resolver.follow(media).encoding] as const)
      .filter(([, encoding]) => encoding && Object.keys(encoding).length);
    const reads = main.filter((item) => item.reads).map((item) => [item.type, item.reads]);
    const security = (operation.security ?? this.document.security ?? []).filter((item) => Object.keys(item).length);
    return {
      method,
      path: path.replace(/#.*$/, ''),
      server: servers?.[0] && urlOf(servers[0]),
      parameters: parameters.length
        ? keysOf(parameters).map(([key, parameter]) => this.parameter(key, parameter))
        : undefined,
      type: preferred(body?.content),
      encodings: encodings.length ? Object.fromEntries(encodings) : undefined,
      accept: main[0]?.type,
      reads: reads.length ? Object.fromEntries(reads) : undefined,
      security: security.length ? security.map((item) => Object.keys(item)) : undefined,
    };
  }

  private parameter(key: string, parameter: Parameter) {
    const [type] = Object.keys(parameter.content ?? {});
    const style = parameter.style ?? (['path', 'header'].includes(parameter.in) ? 'simple' : 'form');
    return {
      key,
      name: parameter.name === key ? undefined : parameter.name,
      in: parameter.in,
      style,
      explode: parameter.explode ?? ['form', 'cookie', 'deepObject'].includes(style),
      allowReserved: parameter.allowReserved || undefined,
      type,
    };
  }
}

const RESERVED = ['Components', 'Paths', 'BinaryData', 'ServerSentEvent', 'AsyncIterable'];

const statusName = (status: string) => `$${status === 'default' ? 'Default' : status.toUpperCase()}`;

/** Parameters share one object. A name that is used in two places gets its place in front: `query_id`. */
function keysOf(parameters: Parameter[]): [string, Parameter][] {
  const taken = new Set<string>();
  const byPlace = [...parameters].sort((a, b) => Number(b.in === 'path') - Number(a.in === 'path'));
  return byPlace
    .filter(({ in: place, name }) => place !== 'header' || !/^(accept|content-type|authorization)$/i.test(name))
    .map((parameter) => {
      const key = taken.has(parameter.name) ? `${parameter.in}_${parameter.name}` : parameter.name;
      taken.add(key);
      return [key, parameter];
    });
}

/** The URL of a server with the defaults of its variables. */
export const urlOf = ({ url, variables }: Server) =>
  url.replace(/\{([^}]+)\}/g, (match, name: string) => String(variables?.[name]?.default ?? match)).replace(/\/$/, '');
