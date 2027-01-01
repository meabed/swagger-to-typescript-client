import { type Document, isObject, type Json, type Resolver, type Schema, type SchemaObject } from './document.ts';
import { comment, indent, pascalCase, propertyKey, uniqueNames } from './names.ts';

/** Reading is what the server sends, writing is what it receives. `readOnly` and `writeOnly` fields differ. */
export type Mode = 'read' | 'write';

interface Type {
  text: string;
  /** What joins the text at its top level, so that it gets parentheses where it needs them. */
  joint?: '|' | '&';
  parts?: string[];
}
type Known = Map<string, Schema>;

const UNKNOWN: Type = { text: 'unknown' };
const NEVER: Type = { text: 'never' };
const NULL: Type = { text: 'null' };
const COMPONENT = '#/components/schemas/';
const PRIMITIVES: Record<string, string> = {
  string: 'string',
  number: 'number',
  integer: 'number',
  boolean: 'boolean',
  null: 'null',
};
const OBJECT_KEYWORDS = [
  'properties',
  'patternProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'required',
];
/** Keywords that say something about the type, next to a reference or a composition. */
const isPlain = (schema: SchemaObject) =>
  !['enum', 'const', 'items', 'prefixItems', ...OBJECT_KEYWORDS].some((keyword) => schema[keyword] !== undefined);

export const isBinary = (schema?: Schema): boolean =>
  typeof schema === 'object' &&
  (schema.format === 'binary' || (schema.contentMediaType === 'application/octet-stream' && !schema.contentEncoding));

const escapePointer = (name: string) => encodeURIComponent(name.replaceAll('~', '~0').replaceAll('/', '~1'));
const refOf = (schema: Schema) => (typeof schema === 'object' ? (schema.$ref ?? schema.$dynamicRef) : undefined);

/** The `$dynamicAnchor`s that a schema gives to what it references, such as the item type of a generic list. */
function dynamicAnchorsOf(schema: SchemaObject): [string, Schema][] {
  return [schema, ...Object.values((schema.$defs as Record<string, SchemaObject>) ?? {})]
    .filter((item) => typeof item?.$dynamicAnchor === 'string')
    .map((item) => [`#${item.$dynamicAnchor as string}`, item]);
}

const wrap = (type: Type, joint?: '|' | '&') => (type.joint && type.joint !== joint ? `(${type.text})` : type.text);

function join(types: Type[], joint: '|' | '&'): Type {
  const parts = [...new Set(types.flatMap((type) => (type.joint === joint ? type.parts! : [wrap(type, joint)])))];
  if (parts.length === 1) return types[0];
  const isLong = parts.join('').length > 90 && parts.every((part) => !part.includes('\n'));
  const text = isLong ? parts.map((part) => `\n  ${joint} ${part}`).join('') : parts.join(` ${joint} `);
  return { text, joint, parts };
}

function union(types: Type[]): Type {
  if (types.some(({ text }) => text === 'unknown')) return UNKNOWN;
  const known = types.filter(({ text }) => text !== 'never');
  return known.length ? join(known, '|') : NEVER;
}

function intersection(types: Type[]): Type {
  const known = types.filter(({ text }) => text !== 'unknown');
  return known.length ? join(known, '&') : UNKNOWN;
}

function literal(value: Json): Type {
  if (Array.isArray(value)) return { text: `[${value.map((item) => literal(item).text).join(', ')}]` };
  if (typeof value !== 'object' || !value) return { text: JSON.stringify(value) };
  const fields = Object.entries(value).map(([key, item]) => `${propertyKey(key)}: ${literal(item).text}`);
  return { text: fields.length ? `{ ${fields.join('; ')} }` : '{}' };
}

function docOf(schema: Schema): string {
  if (typeof schema === 'boolean') return '';
  const example = schema.example ?? schema.examples?.[0];
  const tags = { ...schema, example };
  return comment([
    schema.description,
    schema.deprecated && '@deprecated',
    ...['format', 'default', 'example', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern'].map((name) => {
      const value = tags[name as keyof typeof tags];
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      return value != null && text.length <= 200 && `@${name} ${text}`;
    }),
  ]);
}

/** Turns JSON Schema into TypeScript, and collects the named schemas on the way. */
export class SchemaRenderer {
  /** Name of each referenced schema, by its resolved value. */
  private readonly names = new Map<unknown, string>();
  private readonly inputNames = new Map<unknown, string>();
  private readonly unique = uniqueNames(['Components', 'BinaryData', 'ServerSentEvent']);
  /** Filled while rendering, since a reference can point anywhere in the document. */
  private readonly queue: { schema: Schema; name: string; mode: Mode }[] = [];
  private readonly splitCache = new Map<unknown, boolean>();
  /** What each `$dynamicRef` means while a generic schema is rendered for one use. */
  private bindings = new Map<string, Schema>();
  /** The schemas that are being written into the type of another one. */
  private readonly inlined = new Set<Schema>();

  constructor(
    document: Document,
    private readonly resolver: Resolver,
  ) {
    for (const key of Object.keys(document.components?.schemas ?? {})) {
      const schema = this.find(COMPONENT + escapePointer(key));
      this.nameOf(schema, key, 'read');
    }
  }

  /** The type of a schema where it is used. */
  render(schema: Schema | undefined, mode: Mode): string {
    return this.type(schema, mode).text;
  }

  /** The declarations of every named schema that was used. Call it last. */
  declarations(): { name: string; text: string }[] {
    const done: { name: string; text: string }[] = [];
    for (let next = this.queue.shift(); next; next = this.queue.shift()) {
      const { schema, name, mode } = next;
      const { text } = this.type(schema, mode, undefined, schema);
      const isInterface = text.startsWith('{') && isObjectOnly(schema);
      done.push({
        name,
        text: `${docOf(schema)}${isInterface ? `interface ${name} ${text}` : `type ${name} = ${text};`}`,
      });
    }
    return done.sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  private find(ref: string): Schema {
    return this.bindings.get(ref) ?? (this.resolver.find(ref) as Schema);
  }

  /** Renders a generic schema in place, with the types that this use gives to it. */
  private specialize(schema: SchemaObject, ref: string, mode: Mode, known: Known, owner?: Schema): Type | undefined {
    const added = dynamicAnchorsOf(schema).filter(([anchor]) => !this.bindings.has(anchor));
    if (!added.length) return undefined;
    const target = this.find(ref);
    if (!JSON.stringify(target).includes('"$dynamicRef"')) return undefined;
    const outer = this.bindings;
    this.bindings = new Map([...outer, ...added]);
    try {
      return this.type(target, mode, known, owner);
    } finally {
      this.bindings = outer;
    }
  }

  private nameOf(schema: Schema, key: string, mode: Mode): string {
    const isInput = mode === 'write' && this.hasTwoViews(schema);
    const names = isInput ? this.inputNames : this.names;
    const known = names.get(schema);
    if (known) return known;
    const name = this.unique(isInput ? `${this.nameOf(schema, key, 'read')}Input` : pascalCase(key));
    names.set(schema, name);
    this.queue.push({ schema, name, mode: isInput ? 'write' : 'read' });
    return name;
  }

  private reference(ref: string, mode: Mode): Type {
    const schema = this.find(ref);
    if (typeof schema === 'boolean') return this.type(schema, mode);
    // What a `$dynamicAnchor` binds is often only a reference to the actual type.
    if (schema.$dynamicAnchor && schema.$ref && !this.names.has(schema)) return this.reference(schema.$ref, mode);
    return { text: `Components.Schemas.${this.nameOf(schema, schema.title ?? keyOfPointer(ref), mode)}` };
  }

  /** Whether `readOnly` or `writeOnly` appears anywhere in a schema, so that it needs a type for each direction. */
  private hasTwoViews(schema: Schema): boolean {
    const cached = this.splitCache.get(schema);
    if (cached !== undefined) return cached;
    const seen = new Set<Schema>();
    const stack = [schema];
    let isSplit = false;
    for (let next = stack.pop(); next !== undefined && !isSplit; next = stack.pop()) {
      if (typeof next === 'boolean' || seen.has(next)) continue;
      seen.add(next);
      if (this.splitCache.get(next)) isSplit = true;
      const ref = refOf(next);
      if (ref) stack.push(this.find(ref));
      const properties = Object.values(next.properties ?? {});
      isSplit ||= properties.some((item) => typeof item === 'object' && Boolean(item.readOnly || item.writeOnly));
      stack.push(
        ...properties,
        ...Object.values(next.patternProperties ?? {}),
        ...[next.allOf, next.anyOf, next.oneOf, next.prefixItems].flatMap((list) => list ?? []),
        ...[next.items, next.additionalProperties, next.unevaluatedProperties].filter((item) => item !== undefined),
      );
    }
    this.splitCache.set(schema, isSplit);
    // Everything that was searched without a find is free of them as well.
    if (!isSplit) for (const item of seen) this.splitCache.set(item, false);
    return isSplit;
  }

  /**
   * @param known properties that the surrounding composition declares, for a branch that only says `required`
   * @param owner the named schema being declared, which cannot contain itself at its top level
   */
  private type(schema: Schema | undefined, mode: Mode, known: Known = new Map(), owner?: Schema): Type {
    if (schema === undefined || schema === true) return UNKNOWN;
    if (schema === false) return NEVER;
    if (isBinary(schema)) return { text: 'BinaryData' };
    if (schema.not === true || (isObject(schema.not) && !Object.keys(schema.not).length)) return NEVER;

    const ref = refOf(schema);
    const isComposed = Boolean(ref || schema.allOf || schema.anyOf || schema.oneOf);
    if (!isComposed) return this.ownType(schema, mode, known);

    const declared = new Map([...known, ...this.declaredBy(schema)]);
    const member = (item: Schema) => this.member(item, mode, declared, owner);
    const parts: Type[] = [];
    if (!isPlain(schema)) parts.push(this.ownType(schema, mode, declared, true));
    if (ref) parts.push(this.specialize(schema, ref, mode, declared, owner) ?? member({ $ref: ref }));
    parts.push(...(schema.allOf ?? []).map(member));
    for (const list of [schema.oneOf, schema.anyOf]) {
      if (!list) continue;
      const branches = list.filter((item) => !owner || !this.leadsBack(item, owner));
      if (!branches.length) continue;
      const branchOf = (item: Schema) => {
        const branchRef = refOf(item);
        // A child that extends its parent inlines it, so the parent can name the child.
        const isNamed = branchRef && !(owner && this.contains(item, owner, true));
        return isNamed ? this.reference(branchRef, mode) : member(item);
      };
      parts.push(
        union(branches.map((item) => intersection([branchOf(item), this.discriminatorOf(schema, item) ?? UNKNOWN]))),
      );
    }
    const whole = intersection(parts);
    if (whole === UNKNOWN && isPlain(schema)) return this.ownType(schema, mode, declared);
    return [schema.type].flat().includes('null') ? union([whole, NULL]) : whole;
  }

  /** A part of a composition. A parent that lists its own children is inlined without them, or the types would be circular. */
  private member(item: Schema, mode: Mode, known: Known, owner?: Schema): Type {
    const ref = refOf(item);
    if (!ref) return this.type(item, mode, known, owner);
    const target = this.find(ref);
    if (!owner || !this.contains(target, owner)) return this.reference(ref, mode);
    if (target === owner) return UNKNOWN;
    this.inlined.add(target);
    try {
      return this.type(target, mode, known, owner);
    } finally {
      this.inlined.delete(target);
    }
  }

  /** Whether a branch of a union adds nothing but the schema that is being declared. */
  private leadsBack(branch: Schema, owner: Schema): boolean {
    const ref = refOf(branch);
    const target = ref ? this.find(ref) : branch;
    if (target === owner || this.inlined.has(target)) return true;
    return this.inlined.size > 0 && this.contains(target, owner) && !this.contains(target, owner, true);
  }

  /** Whether a schema is, at its top level, made of another one. */
  private contains(schema: Schema, target: Schema, byUnion = false, seen = new Set<Schema>()): boolean {
    if (schema === target) return true;
    if (typeof schema === 'boolean' || seen.has(schema)) return false;
    seen.add(schema);
    const ref = refOf(schema);
    const parts = [
      // The reference of a branch leads to the branch itself.
      ...(ref ? [this.find(ref)] : []),
      ...(byUnion ? [] : (schema.allOf ?? [])),
      ...(schema.anyOf ?? []),
      ...(schema.oneOf ?? []),
    ];
    return parts.some((item) => this.contains(item, target, byUnion, seen));
  }

  /** The properties that a schema declares itself, by reference or through `allOf`. */
  private declaredBy(schema: Schema, seen = new Set<Schema>()): Known {
    if (typeof schema === 'boolean' || seen.has(schema)) return new Map();
    seen.add(schema);
    const ref = refOf(schema);
    return new Map([
      ...[...(ref ? [this.find(ref)] : []), ...(schema.allOf ?? [])].flatMap((item) => [
        ...this.declaredBy(item, seen),
      ]),
      ...Object.entries(schema.properties ?? {}),
    ]);
  }

  /** `{ kind: 'cat' }` for a branch whose own schema only says that `kind` is a string. */
  private discriminatorOf({ discriminator }: SchemaObject, branch: Schema): Type | undefined {
    const ref = refOf(branch);
    if (!discriminator?.propertyName || !ref) return undefined;
    const target = this.find(ref);
    const mapping = Object.entries(discriminator.mapping ?? {});
    const values = mapping
      .filter(([, value]) => value === ref || COMPONENT + escapePointer(value) === ref || value === keyOfPointer(ref))
      .map(([value]) => value);
    if (!values.length && (mapping.length || !ref.startsWith(COMPONENT))) return undefined;

    let property = this.declaredBy(target).get(discriminator.propertyName);
    const propertyRef = property && refOf(property);
    if (propertyRef) property = this.find(propertyRef);
    if (typeof property === 'object' && (property.const !== undefined || property.enum || property.type !== 'string')) {
      return undefined;
    }
    const value = union((values.length ? values : [keyOfPointer(ref)]).map(literal));
    return { text: `{ ${propertyKey(discriminator.propertyName)}: ${value.text} }` };
  }

  /** The type that a schema describes without its composition. */
  private ownType(schema: SchemaObject, mode: Mode, known: Known, isPart = false): Type {
    const types = [schema.type ?? []].flat();
    if (schema.const !== undefined) return literal(schema.const);
    if (schema.enum) {
      const isText = types.length > 0 && types.every((type) => type === 'string' || type === 'null');
      const values = schema.enum.map((value) => literal(isText && value !== null ? `${value as string}` : value));
      return union(types.includes('null') ? [...values, NULL] : values);
    }
    if (!types.length) {
      if (OBJECT_KEYWORDS.some((keyword) => schema[keyword] !== undefined)) types.push('object');
      else if (schema.items !== undefined || schema.prefixItems) types.push('array');
      else return UNKNOWN;
    }
    return union(
      types
        // `null` next to a composition is added to the whole of it.
        .filter((type) => !isPart || type !== 'null')
        .map((type) => {
          if (type === 'object') return this.objectType(schema, mode, known);
          if (type === 'array') return this.arrayType(schema, mode);
          return PRIMITIVES[type] ? { text: PRIMITIVES[type] } : UNKNOWN;
        }),
    );
  }

  private arrayType(schema: SchemaObject, mode: Mode): Type {
    const list = (item: Schema | undefined): Type => ({ text: `${wrap(this.type(item, mode))}[]` });
    if (!schema.prefixItems) return list(schema.items);
    const required = schema.minItems ?? schema.prefixItems.length;
    const items = schema.prefixItems.map(
      (item, index) => `${wrap(this.type(item, mode))}${index < required ? '' : '?'}`,
    );
    if (schema.items) items.push(`...${list(schema.items).text}`);
    return { text: `[${items.join(', ')}]` };
  }

  private objectType(schema: SchemaObject, mode: Mode, known: Known): Type {
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    const hidden = mode === 'read' ? 'writeOnly' : 'readOnly';
    const isHidden = (item?: Schema) => typeof item === 'object' && Boolean(item[hidden]);
    const own = Object.entries(schema.properties ?? {});
    const missing = [...required]
      .filter((name) => !Object.hasOwn(schema.properties ?? {}, name))
      .map((name): [string, Schema] => [name, known.get(name) ?? true]);

    const values: Type[] = [];
    const fields = [...own, ...missing]
      .filter(([, item]) => !isHidden(item))
      .map(([name, item]) => {
        const type = this.type(item, mode);
        const isOptional = !required.has(name);
        values.push(type, ...(isOptional ? [{ text: 'undefined' }] : []));
        const isReadonly = typeof item === 'object' && item.readOnly;
        return `${docOf(item)}${isReadonly ? 'readonly ' : ''}${propertyKey(name)}${isOptional ? '?' : ''}: ${type.text};`;
      });

    const index = this.indexType(schema, mode, fields.length > 0);
    if (index) {
      const { propertyNames } = schema;
      const keys = propertyNames === undefined ? 'string' : this.type(propertyNames, mode).text;
      if (!fields.length && keys !== 'string' && keys !== 'unknown')
        return { text: `{ [key in ${keys}]?: ${index.text} }` };
      // TypeScript wants the index type to include the type of every property.
      fields.push(`[key: string]: ${fields.length ? union([index, ...values]).text : index.text};`);
    }
    return { text: fields.length ? `{\n${indent(fields.join('\n'))}\n}` : '{}' };
  }

  private indexType(schema: SchemaObject, mode: Mode, hasFields: boolean): Type | undefined {
    const extra = schema.additionalProperties ?? schema.unevaluatedProperties;
    const patterns = Object.values(schema.patternProperties ?? {}).map((item) => this.type(item, mode));
    if (extra === false && !patterns.length) return hasFields ? undefined : NEVER;
    if (extra) return union([this.type(extra, mode), ...patterns]);
    if (patterns.length) return union(patterns);
    return hasFields || schema.properties ? undefined : UNKNOWN;
  }
}

const isObjectOnly = (schema: Schema) =>
  typeof schema === 'object' &&
  !refOf(schema) &&
  !(
    schema.allOf ||
    schema.anyOf ||
    schema.oneOf ||
    schema.const !== undefined ||
    schema.enum ||
    schema.propertyNames
  ) &&
  [schema.type ?? 'object'].flat().join() === 'object';

/** A readable name for what a reference points to: its key, or the operation around it. */
function keyOfPointer(ref: string): string {
  const parts = ref
    .split('/')
    .slice(1)
    .map((part) => decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~'));
  if (parts[0] === 'components' && parts.length === 3) return parts[2];
  const skipped = ['components', 'schemas', 'paths', 'responses', 'content', 'schema', 'properties', 'items', '$defs'];
  return parts.filter((part) => !skipped.includes(part) && !part.startsWith('application/')).join(' ') || ref;
}
