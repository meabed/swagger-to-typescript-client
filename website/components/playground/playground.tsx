import { strToU8, zipSync } from 'fflate';
import type * as Monaco from 'monaco-editor';
import {
  type CSSProperties,
  type FormEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';

import { compile, emit, loadMonaco, modelOf, type Problem, refreshProblems, responseTypes, setText } from './editor';
import { createWorker, type Generated, type RunEvent, type RunJob } from './engine';
import { EXAMPLES } from './examples';
import { Explorer } from './explorer';
import { type OperationInfo, SETUP_CODE, starterCode, withFreeName } from './operations';
import { Code, Requests, Results } from './output';
import { keepProject, openInStackBlitz, type Project, restoreProject, toLink } from './project';
import { Splitter } from './splitter';

const CODE = 'main.ts';
const DOCUMENT = 'openapi.yaml';
const CLIENT = 'generated/index.ts';
const FILES = [CODE, DOCUMENT, CLIENT];
const MOCK_LIMIT = 10_000;

const TABS = ['Request', 'Types', 'Result', 'Project'] as const;
type Tab = (typeof TABS)[number];
type Client = Generated & {
  text: string;
  url?: string;
  /** The text is no longer what the URL answers. */
  isEdited: boolean;
  /** The generated client, compiled. */
  script: string;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Try again.');

export function Playground() {
  const [url, setUrl] = useState('');
  const [isShared, setIsShared] = useState(false);
  const [client, setClient] = useState<Client>();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const [file, setFile] = useState(CODE);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [types, setTypes] = useState<{ name: string; type: string }[]>([]);

  const [tab, setTab] = useState<Tab>('Result');
  const [isMock, setIsMock] = useState(true);
  const [mockEvents, setMockEvents] = useState<RunEvent[]>([]);
  const [liveEvents, setLiveEvents] = useState<RunEvent[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [copied, setCopied] = useState('');
  const [sideWidth, setSideWidth] = useState(270);
  const [outputWidth, setOutputWidth] = useState(480);

  const [monaco, setMonaco] = useState<typeof Monaco>();
  const [editor, setEditor] = useState<Monaco.editor.IStandaloneCodeEditor>();
  const frameRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const viewStates = useRef(new Map<string, Monaco.editor.ICodeEditorViewState | null>());
  const starter = useRef('');
  const openCount = useRef(0);
  const checkCount = useRef(0);
  const workers = useMemo(() => ({ generator: createWorker(), mock: createWorker(), live: createWorker() }), []);

  const canRunLive = /^https?:/.test(client?.server ?? '');
  const usesMock = isMock || !canRunLive;
  const events = usesMock ? mockEvents : liveEvents;

  /** Generates the client of a document. Returns false when a newer document took over. */
  const generate = useCallback(
    async (
      instance: typeof Monaco,
      project: { text: string; url?: string; isEdited: boolean },
      /** Unset when the document was edited: your own code stays. */
      opened?: Project,
    ) => {
      const generated = await workers.generator.generate(project.text, project.url);
      if (!generated) return false;
      setText(instance, CLIENT, generated.code);
      const script = await emit(instance, CLIENT);
      const isUntouched = modelOf(instance, CODE)?.getValue() === starter.current;
      if (opened?.code !== undefined) setText(instance, CODE, opened.code);
      else if (opened || isUntouched) {
        starter.current = starterCode(generated.operations);
        setText(instance, CODE, starter.current);
      }
      refreshProblems(instance);
      setClient({ ...project, ...generated, script });
      return true;
    },
    [workers],
  );

  const openProject = useCallback(
    async (project: Project, fromLink = false) => {
      const id = ++openCount.current;
      setIsLoading(true);
      setError('');
      try {
        const instance = await loadMonaco();
        setMonaco(() => instance);
        const text = project.text ?? (await workers.generator.load(project.url ?? ''));
        if (text === undefined || id !== openCount.current) return;
        setText(instance, DOCUMENT, text);
        setFile(CODE);
        setUrl(project.url ?? '');
        setIsShared(fromLink);
        setLiveEvents([]);
        setMockEvents([]);
        setIsMock(true);
        await generate(instance, { text, url: project.url, isEdited: project.text !== undefined }, project);
      } catch (cause) {
        if (id === openCount.current) setError(messageOf(cause));
      } finally {
        if (id === openCount.current) setIsLoading(false);
      }
    },
    [generate, workers],
  );

  useEffect(() => {
    const { project, isShared: fromLink } = restoreProject();
    void openProject(project ?? EXAMPLES[0], fromLink);
  }, [openProject]);

  useEffect(() => () => Object.values(workers).forEach(({ stop }) => stop()), [workers]);

  /** Opens a file in the editor, and moves to a place in it. */
  const openFile = (path: string, position?: Monaco.IPosition) => {
    if (!monaco || !editor || !modelOf(monaco, path)) return;
    if (file !== path) {
      viewStates.current.set(file, editor.saveViewState());
      editor.setModel(modelOf(monaco, path));
      editor.restoreViewState(viewStates.current.get(path) ?? null);
      setFile(path);
    }
    if (!position) return;
    editor.setPosition(position);
    editor.revealPositionInCenter(position);
    editor.focus();
  };
  const onOpenFile = useEffectEvent(openFile);

  const projectOf = (current: Client): Project => ({
    url: current.url,
    text: current.isEdited ? current.text : undefined,
    code: monaco && modelOf(monaco, CODE)?.getValue(),
  });

  const runMock = async (job: Omit<RunJob, 'type' | 'isLive'>, id: number) => {
    const next: RunEvent[] = [];
    const show = (event?: RunEvent) => {
      if (id !== checkCount.current) return;
      if (event) next.push(event);
      setMockEvents([...next]);
    };
    const fail = (text: string) => show({ type: 'log', level: 'error', text });
    const timer = setTimeout(() => {
      if (id !== checkCount.current) return;
      workers.mock.stop();
      fail(`Stopped after ${MOCK_LIMIT / 1000} seconds. Is there a loop that does not end?`);
    }, MOCK_LIMIT);
    try {
      if (await workers.mock.run(job, show)) show();
    } catch (cause) {
      fail(messageOf(cause));
    } finally {
      clearTimeout(timer);
    }
  };

  /** Checks the code, then runs it against made-up data to show its requests, types and result. */
  const check = useEffectEvent(async () => {
    const model = monaco && modelOf(monaco, CODE);
    if (!model || !client) return undefined;
    keepProject(projectOf(client));
    const id = ++checkCount.current;
    const { problems: found, code } = await compile(monaco, model);
    if (id !== checkCount.current) return undefined;
    setProblems(found);
    if (code === undefined) return undefined;

    void responseTypes(monaco, model.getValue()).then((result) => id === checkCount.current && setTypes(result));
    void runMock({ client: client.script, code, text: client.text }, id);
    return code;
  });

  const runCode = async () => {
    setTab('Result');
    if (usesMock || !client) return void check();
    setIsRunning(true);
    setLiveEvents([]);
    const next: RunEvent[] = [];
    const show = (event: RunEvent) => {
      next.push(event);
      setLiveEvents([...next]);
    };
    try {
      const code = await check();
      if (code === undefined) return;
      const isDone = await workers.live.run({ client: client.script, code, text: client.text, isLive: true }, show);
      if (!isDone) show({ type: 'log', level: 'warn', text: 'Stopped' });
      else if (!next.length) show({ type: 'log', level: 'log', text: 'The code ran without a request or a log.' });
    } catch (cause) {
      show({ type: 'log', level: 'error', text: messageOf(cause) });
    } finally {
      setIsRunning(false);
    }
  };
  const onRun = useEffectEvent(() => {
    if (!isRunning) void runCode();
  });

  useEffect(() => {
    const model = monaco && modelOf(monaco, CODE);
    if (!model || !client) return;
    void check();
    let timer: ReturnType<typeof setTimeout>;
    const listener = model.onDidChangeContent(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void check(), 250);
    });
    return () => {
      clearTimeout(timer);
      listener.dispose();
    };
  }, [monaco, client]);

  /** An edited document makes a new client as you type. */
  const updateDocument = useEffectEvent(async () => {
    const model = monaco && modelOf(monaco, DOCUMENT);
    const text = model?.getValue();
    if (!model || text === undefined || text === client?.text) return;
    try {
      const isNewest = await generate(monaco, { text, url: client?.url, isEdited: true });
      if (!isNewest) return;
      monaco.editor.setModelMarkers(model, 'document', []);
      setError('');
    } catch (cause) {
      const { line = 1 } = cause as { line?: number };
      const position = { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 200 };
      const marker = { ...position, severity: monaco.MarkerSeverity.Error, message: messageOf(cause) };
      monaco.editor.setModelMarkers(model, 'document', [marker]);
      setError(`${DOCUMENT}: ${messageOf(cause)}`);
    }
  });

  useEffect(() => {
    const model = monaco && modelOf(monaco, DOCUMENT);
    if (!model) return;
    let timer: ReturnType<typeof setTimeout>;
    const listener = model.onDidChangeContent(({ isFlush }) => {
      clearTimeout(timer);
      // A flush is a document that was just opened.
      if (!isFlush) timer = setTimeout(() => void updateDocument(), 400);
    });
    return () => {
      clearTimeout(timer);
      listener.dispose();
    };
    // The first document makes the model.
  }, [monaco, client === undefined]);

  useEffect(() => {
    if (!monaco || !editorRef.current) return;
    const setTheme = () =>
      monaco.editor.setTheme(document.documentElement.classList.contains('dark') ? 'api-dark' : 'api-light');
    setTheme();
    const observer = new MutationObserver(setTheme);
    observer.observe(document.documentElement, { attributeFilter: ['class'] });
    const created = monaco.editor.create(editorRef.current, {
      model: modelOf(monaco, CODE),
      ariaLabel: 'Code',
      automaticLayout: true,
      bracketPairColorization: { enabled: false },
      fixedOverflowWidgets: true,
      fontFamily: getComputedStyle(document.body).getPropertyValue('--font-mono'),
      fontLigatures: false,
      fontSize: 13.5,
      lineHeight: 22,
      lineNumbersMinChars: 3,
      minimap: { enabled: false },
      padding: { top: 12, bottom: 12 },
      quickSuggestions: { other: true, comments: false, strings: true },
      renderLineHighlight: 'none',
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      stickyScroll: { enabled: false },
      suggest: { preview: true, showWords: false },
      tabSize: 2,
      wordBasedSuggestions: 'off',
    });
    created.addAction({
      id: 'playground.run',
      label: 'Run the code',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      contextMenuGroupId: 'navigation',
      run: () => onRun(),
    });
    created.addAction({
      id: 'playground.format',
      label: 'Format the code',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => created.getAction('editor.action.formatDocument')?.run(),
    });
    // "Go to definition" opens the generated types.
    const opener = monaco.editor.registerEditorOpener({
      openCodeEditor(_editor, resource, target) {
        const position = target && ('lineNumber' in target ? target : monaco.Range.getStartPosition(target));
        onOpenFile(resource.path.slice(1), position);
        return true;
      },
    });
    setEditor(created);
    return () => {
      observer.disconnect();
      opener.dispose();
      created.dispose();
    };
  }, [monaco]);

  // A newly opened project starts at its code.
  useEffect(() => {
    if (monaco && file === CODE) editor?.setModel(modelOf(monaco, CODE));
    editor?.updateOptions({ readOnly: file === CLIENT });
  }, [monaco, editor, file, client === undefined]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void openProject({ url: new URL(url).href });
  };

  /** Selects the whole document, so that a paste replaces it. */
  const pasteDocument = () => {
    const model = monaco && modelOf(monaco, DOCUMENT);
    if (!model) return;
    openFile(DOCUMENT, { lineNumber: 1, column: 1 });
    editor?.setSelection(model.getFullModelRange());
  };

  const addOperation = (operation: OperationInfo) => {
    const model = monaco && modelOf(monaco, CODE);
    if (!model) return;
    const code = model.getValue();
    const setup = /\bclient\s*=/.test(code) ? '' : `${SETUP_CODE}\n`;
    const text = `${code.trim() ? '\n' : ''}${setup}${withFreeName(operation, code)}`;
    const end = model.getFullModelRange().getEndPosition();
    model.pushEditOperations([], [{ range: monaco.Range.fromPositions(end), text }], () => null);
    openFile(CODE, { lineNumber: end.lineNumber + 2, column: 1 });
  };

  const copy = async (what: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(''), 1600);
  };

  const [problem] = problems;

  return (
    <div className='play-frame' ref={frameRef}>
      <form className='play-top' onSubmit={submit}>
        <input
          type='url'
          required
          aria-label='URL of an OpenAPI document'
          placeholder='https://api.example.com/openapi.json'
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <button className='play-button' disabled={isLoading}>
          {isLoading ? 'Generating' : 'Generate'}
        </button>
        <div className='play-actions'>
          <button type='button' className='play-button play-button--quiet' disabled={!client} onClick={pasteDocument}>
            Paste a document
          </button>
          <select
            aria-label='Open an example'
            value=''
            onChange={(event) => void openProject(EXAMPLES[Number(event.target.value)])}
          >
            <option value='' disabled>
              Examples
            </option>
            {EXAMPLES.map(({ title }, index) => (
              <option key={title} value={index}>
                {title}
              </option>
            ))}
          </select>
          <button
            type='button'
            className='play-button play-button--quiet'
            disabled={!client}
            title='The link holds the document and your code. Remove credentials from the code first.'
            onClick={() => client && copy('link', toLink(projectOf(client)))}
          >
            {copied === 'link' ? 'Link copied' : 'Share'}
          </button>
          {document.fullscreenEnabled && (
            <button
              type='button'
              className='play-button play-button--quiet'
              onClick={() =>
                document.fullscreenElement ? document.exitFullscreen() : frameRef.current?.requestFullscreen()
              }
            >
              Full screen
            </button>
          )}
        </div>
      </form>

      {isShared && (
        <p className='play-notice'>
          This code came from a link. Read it before you run it against a server or add your own credentials.
        </p>
      )}

      <div
        className='play-work'
        style={{ '--side': `${sideWidth}px`, '--output': `${outputWidth}px` } as CSSProperties}
      >
        <aside className='play-side' aria-label='Operations'>
          {client ? (
            <Explorer operations={client.operations} onAdd={addOperation} />
          ) : (
            <p className='play-empty'>{error ? 'No document yet.' : 'Reading the document'}</p>
          )}
        </aside>
        <Splitter
          label='Resize the operations'
          value={sideWidth}
          min={180}
          max={460}
          direction={1}
          onChange={setSideWidth}
        />

        <section className='play-pane' aria-label='Editor'>
          <div className='play-bar'>
            <div className='play-tabs' role='group' aria-label='Files'>
              {FILES.map((path) => (
                <button key={path} type='button' aria-pressed={file === path} onClick={() => openFile(path)}>
                  {path}
                </button>
              ))}
            </div>
            <div className='play-actions'>
              {canRunLive && (
                <select
                  aria-label='Run against'
                  value={isMock ? 'mock' : 'live'}
                  onChange={(event) => setIsMock(event.target.value === 'mock')}
                >
                  <option value='mock'>Made-up data</option>
                  <option value='live'>{new URL(client!.server!).host}</option>
                </select>
              )}
              {isRunning ? (
                <button type='button' className='play-button' onClick={workers.live.stop}>
                  Stop
                </button>
              ) : (
                <button
                  type='button'
                  className='play-button'
                  title='Ctrl+Enter or Cmd+Enter'
                  disabled={!client || problems.length > 0}
                  onClick={runCode}
                >
                  Run
                </button>
              )}
            </div>
          </div>
          <div className='play-editor' ref={editorRef} />
        </section>
        <Splitter
          label='Resize the output'
          value={outputWidth}
          min={280}
          max={820}
          direction={-1}
          onChange={setOutputWidth}
        />

        <section className='play-pane' aria-label='Output'>
          <div className='play-bar'>
            <div className='play-tabs' role='group' aria-label='Output view'>
              {TABS.map((name) => (
                <button key={name} type='button' aria-pressed={tab === name} onClick={() => setTab(name)}>
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className='play-output' data-stale={(problem && tab !== 'Project') || undefined}>
            {tab === 'Request' && (
              <>
                <Requests monaco={monaco} requests={mockEvents.filter((event) => event.type === 'request')} />
                {!mockEvents.some(({ type }) => type === 'request') && (
                  <p className='play-empty'>The requests that your code sends appear here as you type.</p>
                )}
              </>
            )}

            {tab === 'Types' &&
              (types.length ? (
                types.map(({ name, type }, index) => (
                  <section key={index}>
                    <h2>{name}</h2>
                    <Code monaco={monaco} language='typescript' text={type} />
                  </section>
                ))
              ) : (
                <p className='play-empty'>
                  The exact type of every awaited response appears here. Await an operation at the top level to see it.
                </p>
              ))}

            {tab === 'Result' && (
              <>
                {usesMock && (
                  <p className='play-empty'>Made-up data from the document. It follows your code as you type.</p>
                )}
                <Results monaco={monaco} events={events} />
                {!usesMock && !events.length && (
                  <p className='play-empty'>
                    {isRunning ? 'Waiting for the server' : 'Press Run to send the requests to the server.'}
                  </p>
                )}
              </>
            )}

            {tab === 'Project' && client && (
              <ProjectPanel
                client={client}
                copied={copied}
                onCopy={(command) => copy('command', command)}
                onOpenProject={() => openInStackBlitz(client.text, (monaco && modelOf(monaco, CODE)?.getValue()) ?? '')}
              />
            )}
          </div>
        </section>
      </div>

      <div className='play-status'>
        <p role='status' data-error={error || problem ? true : undefined}>
          {error ||
            (problem ? (
              <button
                type='button'
                onClick={() => openFile(CODE, { lineNumber: problem.line, column: problem.column })}
              >
                Line {problem.line}: {problem.message}
                {problems.length > 1 && ` (${problems.length - 1} more)`}
              </button>
            ) : client ? (
              `Client ready: ${client.operations.length} operations, ${client.schemaCount} schemas, no problems`
            ) : (
              'Reading the document'
            ))}
        </p>
      </div>
    </div>
  );
}

type ProjectPanelProps = {
  client: Client;
  copied: string;
  onCopy: (command: string) => void;
  onOpenProject: () => void;
};

/** How to get the same client into a project. */
function ProjectPanel({ client, copied, onCopy, onOpenProject }: ProjectPanelProps) {
  const source = client.url && !client.isEdited ? client.url : `./${DOCUMENT}`;
  const command = `npx swagger-to-typescript-client --swagger ${source} --output ./generated`;

  const download = () => {
    const files = { [DOCUMENT]: strToU8(client.text), [CLIENT]: strToU8(client.code) };
    const url = URL.createObjectURL(new Blob([zipSync(files)], { type: 'application/zip' }));
    Object.assign(document.createElement('a'), { href: url, download: 'client.zip' }).click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <section>
        <h2>Generate it in your project</h2>
        <pre className='play-command'>{command}</pre>
        <div className='play-actions'>
          <button type='button' className='play-button' onClick={() => onCopy(command)}>
            {copied === 'command' ? 'Copied' : 'Copy command'}
          </button>
          <button type='button' className='play-button play-button--quiet' onClick={download}>
            Download zip
          </button>
        </div>
      </section>
      <section>
        <h2>Run the CLI in your browser</h2>
        <p className='play-empty'>
          Opens this code as a Node.js project on StackBlitz, where the real CLI runs on WebAssembly. It sends the
          document and the code to StackBlitz.
        </p>
        <button type='button' className='play-button play-button--quiet' onClick={onOpenProject}>
          Open in StackBlitz
        </button>
      </section>
    </>
  );
}
