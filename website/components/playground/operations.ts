import { type Document, type Endpoint, endpointsOf, normalize, type Parameter, Resolver } from '../../../src/document';
import { propertyKey } from '../../../src/names';
import { isBinary } from '../../../src/schema';
import { sample } from './sample';

/** What the operation list shows, and the code that it adds. */
export type OperationInfo = {
  name: string;
  method: string;
  path: string;
  tag: string;
  summary?: string;
  parameters: { name: string; place: string; isRequired: boolean; description?: string }[];
  body: string[];
  responses: { status: string; description?: string; types: string[] }[];
  isDeprecated: boolean;
  call: string;
};

export type Api = { document: Document; resolver: Resolver; endpoints: Endpoint[] };

export function readApi(input: unknown): Api {
  const document = normalize(input);
  const resolver = new Resolver(document);
  return { document, resolver, endpoints: endpointsOf(document, resolver) };
}

export function describe(api: Api): OperationInfo[] {
  const { resolver } = api;
  return api.endpoints.map((endpoint) => {
    const { name, method, path, operation, parameters } = endpoint;
    const body = operation.requestBody && resolver.follow(operation.requestBody);
    return {
      name,
      method,
      path,
      tag: (operation as { tags?: string[] }).tags?.[0] ?? 'operations',
      summary: operation.summary ?? operation.description?.split('\n')[0],
      parameters: parameters.map((item) => ({
        name: item.name,
        place: item.in,
        isRequired: Boolean(item.required),
        description: item.description,
      })),
      body: Object.keys(body?.content ?? {}),
      responses: Object.entries(operation.responses ?? {}).map(([status, source]) => {
        const response = resolver.follow(source);
        return { status, description: response.description, types: Object.keys(response.content ?? {}) };
      }),
      isDeprecated: Boolean(operation.deprecated),
      call: callOf(api, endpoint),
    };
  });
}

/** Code that calls an operation with a value for everything that it requires. */
function callOf({ resolver }: Api, { name, operation, parameters }: Endpoint): string {
  const options = { hidden: 'readOnly', isRequiredOnly: true } as const;
  const valueOf = (parameter: Parameter) => {
    const schema = parameter.schema ?? Object.values(parameter.content ?? {})[0]?.schema;
    return sample(resolver, schema, options, parameter.name) ?? 'text';
  };
  const required = parameters.filter((parameter) => parameter.required);
  const given = Object.fromEntries(required.map((parameter) => [parameter.name, valueOf(parameter)]));
  const args = [required.length ? toCode(given) : 'null'];

  const body = operation.requestBody && resolver.follow(operation.requestBody);
  if (body?.content) {
    const [type, media] =
      Object.entries(body.content).find(([key]) => /json/.test(key)) ?? Object.entries(body.content)[0];
    const schema = resolver.follow(media).schema;
    const files = fileFields(resolver, schema);
    const value = sample(resolver, schema, options);
    const hasOnlyText = !/json|form/.test(type);
    if (isBinary(schema) || (hasOnlyText && value === undefined)) args.push("new Blob(['contents'])");
    else if (hasOnlyText) args.push(JSON.stringify(typeof value === 'string' ? value : 'text'));
    else args.push(toCode(value ?? {}, files));
  } else if (!required.length) args.pop();

  const response = Object.entries(operation.responses ?? {}).find(([status]) => status.startsWith('2'))?.[1];
  const [type = ''] = Object.keys((response && resolver.follow(response).content) ?? {});
  const call = `client${/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`}(${args.join(', ')})`;
  if (/event-stream|jsonl|ndjson|json-seq/.test(type)) {
    return `const { data: {{name}} } = await ${call};\nfor await (const item of {{name}}) console.log(item);\n`;
  }
  return `const { data: {{name}} } = await ${call};\nconsole.log({{name}});\n`;
}

/** The required fields of a form that hold a file. */
function fileFields(resolver: Resolver, schema: unknown): string[] {
  const {
    $ref,
    properties = {},
    required = [],
  } = (schema ?? {}) as { $ref?: string; properties?: object; required?: string[] };
  if ($ref) return fileFields(resolver, resolver.find($ref));
  return Object.entries(properties)
    .filter(([name, item]) => required.includes(name) && isBinary(item))
    .map(([name]) => name);
}

function toCode(value: unknown, files: string[] = [], indent = ''): string {
  if (typeof value === 'string')
    return `'${JSON.stringify(value).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
  if (Array.isArray(value)) return `[${value.map((item) => toCode(item, [], indent)).join(', ')}]`;
  if (typeof value !== 'object' || !value) return JSON.stringify(value);
  const fields = [
    ...Object.entries(value).map(([key, item]) => `${propertyKey(key)}: ${toCode(item, [], `${indent}  `)}`),
    ...files.map((key) => `${propertyKey(key)}: new File(['contents'], '${key}.txt')`),
  ];
  const line = `{ ${fields.join(', ')} }`;
  if (!fields.length) return '{}';
  return line.length < 60 && !line.includes('\n')
    ? line
    : `{\n${fields.map((field) => `${indent}  ${field},\n`).join('')}${indent}}`;
}

export const SETUP_CODE = `import { createClient } from './generated';

const client = createClient();
`;

/** Gives the result of a call a name that the code does not use yet. */
export function withFreeName({ name, call }: Pick<OperationInfo, 'name' | 'call'>, code: string): string {
  const words = name.replace(/^(get|list|find|create|add|update|delete|fetch|post|put|patch)(?=[A-Z])/, '');
  const base = words.charAt(0).toLowerCase() + words.slice(1).replace(/[^\w$]/g, '') || 'result';
  let free = ['client', 'delete', 'default', 'new', 'import', 'export'].includes(base) ? 'result' : base;
  const stem = free;
  for (let count = 2; new RegExp(`\\b${free}\\b`).test(code); count++) free = `${stem}${count}`;
  return call.replaceAll('{{name}}', free);
}

/** A first program for any document: an operation that needs little, and returns something. */
export function starterCode(operations: OperationInfo[]): string {
  const score = ({ method, parameters, responses, isDeprecated }: OperationInfo) =>
    (method === 'GET' ? 0 : 10) +
    parameters.filter(({ isRequired }) => isRequired).length +
    (responses.some(({ status, types }) => status.startsWith('2') && types.some((type) => type.includes('json')))
      ? 0
      : 5) +
    (isDeprecated ? 20 : 0);
  const [first] = operations.toSorted((a, b) => score(a) - score(b));
  return first ? `${SETUP_CODE}\n${withFreeName(first, SETUP_CODE)}` : SETUP_CODE;
}
