'use client';

import { useMemo, useState } from 'react';

import { render } from '../../src/render';

type Line = { text: string; field?: string; option?: string };

const LINES: Line[] = [
  { text: 'Pet:' },
  { text: '  type: object' },
  { text: '  required: [id, name, status]' },
  { text: '  properties:' },
  { text: '    id:', field: 'id' },
  { text: '      type: integer', field: 'id' },
  { text: '      readOnly: true', field: 'id', option: 'id' },
  { text: '    name:', field: 'name' },
  { text: '      type: string', field: 'name' },
  { text: '    status:', field: 'status' },
  { text: '      type: string', field: 'status' },
  { text: '      enum: [available, sold]', field: 'status', option: 'status' },
  { text: '    photo:', field: 'photo' },
  { text: '      type: string', field: 'photo' },
  { text: '      format: binary', field: 'photo', option: 'photo' },
  { text: '    secret:', field: 'secret' },
  { text: '      type: string', field: 'secret' },
  { text: '      writeOnly: true', field: 'secret', option: 'secret' },
];

/** What the generator writes for the lines that are on. */
function typesOf(on: ReadonlySet<string>): { read: string[]; write: string[] } {
  const property = (name: string, extra: object) => [name, { type: 'string', ...(on.has(name) && extra) }];
  const schema = {
    type: 'object',
    required: ['id', 'name', 'status'],
    properties: {
      id: { type: 'integer', ...(on.has('id') && { readOnly: true }) },
      name: { type: 'string' },
      ...Object.fromEntries([
        property('status', { enum: ['available', 'sold'] }),
        property('photo', { format: 'binary' }),
        property('secret', { writeOnly: true }),
      ]),
    },
  };
  const content = { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } };
  const { code } = render({
    openapi: '3.0.4',
    info: { title: 'Demo', version: '1' },
    paths: { '/pets': { post: { requestBody: { content }, responses: { 200: { description: '', content } } } } },
    components: { schemas: { Pet: schema } },
  });
  const linesOf = (name: string) =>
    new RegExp(`^    interface ${name} \\{[\\s\\S]*?^    \\}`, 'm')
      .exec(code)?.[0]
      .split('\n')
      .map((line) => line.slice(4));
  const read = linesOf('Pet') ?? [];
  return { read, write: linesOf('PetInput') ?? read };
}

/** Options of a schema switch on and off. The types next to it come from the real generator. */
export function SpecDemo() {
  const [on, setOn] = useState<ReadonlySet<string>>(new Set(['id', 'status', 'photo', 'secret']));
  const [active, setActive] = useState<string>();
  const { read, write } = useMemo(() => typesOf(on), [on]);

  const toggle = (option: string) => {
    const next = new Set(on);
    if (!next.delete(option)) next.add(option);
    setOn(next);
    setActive(option);
  };
  const classOf = (field?: string) => `pg-line${field && field === active ? ' pg-line--active' : ''}`;

  return (
    <div className='pg'>
      <section className='pg-pane' aria-label='OpenAPI schema'>
        <header>
          <h3>Your schema</h3>
          <span>Switch lines on and off</span>
        </header>
        <pre>
          {LINES.map(({ text, field, option }) => {
            const [, key, value] = /^(\s*\w+:)(.*)$/.exec(text) ?? [];
            const content = (
              <>
                <i className='tok-key'>{key}</i>
                <i className='tok-value'>{value}</i>
              </>
            );
            const hover = { onMouseEnter: () => setActive(field), onMouseLeave: () => setActive(undefined) };
            return option ? (
              <button
                key={`${field}${text}`}
                type='button'
                className={classOf(field)}
                aria-pressed={on.has(option)}
                onClick={() => toggle(option)}
                onFocus={() => setActive(field)}
                onBlur={() => setActive(undefined)}
                {...hover}
              >
                {content}
              </button>
            ) : (
              <span key={`${field}${text}`} className={classOf(field)} {...hover}>
                {content}
              </span>
            );
          })}
        </pre>
      </section>
      <Types title='What you read' note='Response' lines={read} classOf={classOf} onActive={setActive} />
      <Types title='What you send' note='Request body' lines={write} classOf={classOf} onActive={setActive} />
    </div>
  );
}

type TypesProps = {
  title: string;
  note: string;
  lines: string[];
  classOf: (field?: string) => string;
  onActive: (field?: string) => void;
};

function Types({ title, note, lines, classOf, onActive }: TypesProps) {
  return (
    <section className='pg-pane' aria-label={title}>
      <header>
        <h3>{title}</h3>
        <span>{note}</span>
      </header>
      <pre>
        {lines.map((line) => {
          const [, start, key, value] = /^(\s*(?:readonly )?)(\w+)(\??: .*)$/.exec(line) ?? [];
          return (
            <span
              key={line}
              className={classOf(key)}
              onMouseEnter={() => onActive(key)}
              onMouseLeave={() => onActive(undefined)}
            >
              {key ? (
                <>
                  {start}
                  <i className='tok-key'>{key}</i>
                  <i className={value.includes('"') ? 'tok-value' : 'tok-type'}>{value}</i>
                </>
              ) : (
                line
              )}
            </span>
          );
        })}
      </pre>
    </section>
  );
}
