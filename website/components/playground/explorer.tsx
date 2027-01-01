import { useMemo, useState } from 'react';

import type { OperationInfo } from './operations';

type Props = { operations: OperationInfo[]; onAdd: (operation: OperationInfo) => void };

// A large API has thousands of operations; search finds the rest.
const LIMIT = 100;

/** The operations of the document. Each one opens to show its parts, and adds working code to the editor. */
export function Explorer({ operations, onAdd }: Props) {
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const found = useMemo(
    () =>
      operations.filter(({ name, path, method, summary = '' }) =>
        `${name} ${method} ${path} ${summary}`.toLowerCase().includes(term),
      ),
    [operations, term],
  );
  const groups = useMemo(() => [...Map.groupBy(found.slice(0, LIMIT), ({ tag }) => tag)], [found]);

  return (
    <div className='play-explorer'>
      <input
        type='search'
        placeholder='Search operations'
        aria-label='Search operations'
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {groups.map(([tag, items]) => (
        <section key={tag} aria-label={tag}>
          <h2>{tag}</h2>
          <ul>
            {items.map((operation) => (
              <li key={operation.name}>
                <details>
                  <summary title={operation.summary}>
                    <small data-method={operation.method}>{operation.method}</small>
                    <span data-deprecated={operation.isDeprecated || undefined}>{operation.name}</span>
                  </summary>
                  <Details operation={operation} />
                </details>
                <button type='button' title={`Add ${operation.name} to the code`} onClick={() => onAdd(operation)}>
                  <span aria-hidden='true'>+</span>
                  <span className='play-hidden'>Add {operation.name} to the code</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {found.length > LIMIT && <p className='play-empty'>{found.length - LIMIT} more. Search to find them.</p>}
      {!found.length && (
        <p className='play-empty'>{operations.length ? 'No operation matches.' : 'No operations yet.'}</p>
      )}
    </div>
  );
}

function Details({ operation }: { operation: OperationInfo }) {
  const { path, summary, parameters, body, responses } = operation;
  return (
    <div className='play-field'>
      <p>
        <code>{path}</code>
      </p>
      {summary && <p>{summary}</p>}
      {parameters.length > 0 && (
        <>
          <h3>Parameters</h3>
          <dl>
            {parameters.map(({ name, place, isRequired, description }) => (
              <div key={`${place} ${name}`} title={description}>
                <dt>
                  {name}
                  {isRequired ? '' : '?'}
                </dt>
                <dd>{place}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {body.length > 0 && (
        <>
          <h3>Body</h3>
          <p>{body.join(', ')}</p>
        </>
      )}
      <h3>Responses</h3>
      <dl>
        {responses.map(({ status, description, types }) => (
          <div key={status} title={description}>
            <dt>{status}</dt>
            <dd>{types.join(', ') || 'no content'}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
