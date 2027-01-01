import type * as Monaco from 'monaco-editor';

type AmdRequire = {
  (modules: string[], onLoad: (...loaded: unknown[]) => void, onError: (error: Error) => void): void;
  config: (options: unknown) => void;
};

export const RESPONSE_LANGUAGE = 'api-response';

let loading: Promise<typeof Monaco> | undefined;

/** Loads Monaco from this site, once. */
export function loadMonaco(): Promise<typeof Monaco> {
  loading ??= new Promise<typeof Monaco>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/playground/vs/loader.js';
    script.onerror = () => reject(new Error('The editor did not load. Reload the page to try again.'));
    script.onload = () => {
      const amdRequire = (window as unknown as { require: AmdRequire }).require;
      amdRequire.config({ paths: { vs: `${location.origin}/playground/vs` } });
      amdRequire(
        ['vs/editor/editor.main'],
        () => resolve((window as unknown as { monaco: typeof Monaco }).monaco),
        reject,
      );
    };
    document.head.append(script);
  }).then(configure);
  return loading;
}

async function configure(monaco: typeof Monaco) {
  const { typescriptDefaults, ScriptTarget, ModuleKind, ModuleResolutionKind } = monaco.typescript;
  typescriptDefaults.setCompilerOptions({
    strict: true,
    target: ScriptTarget.ESNext,
    module: ModuleKind.ESNext,
    moduleResolution: ModuleResolutionKind.NodeJs,
    allowNonTsExtensions: true,
    noErrorTruncation: true,
    baseUrl: 'file:///',
    paths: { axios: ['file:///node_modules/axios/index.d.ts'] },
  });
  typescriptDefaults.setEagerModelSync(true);
  const types: Record<string, string> = await (await fetch('/playground/types.json')).json();
  typescriptDefaults.setExtraLibs(
    Object.entries(types).map(([path, content]) => ({ filePath: `file:///${path}`, content })),
  );

  // Monaco's own JSON support starts late and brings a worker; responses only need colors.
  monaco.languages.register({ id: RESPONSE_LANGUAGE });
  monaco.languages.setMonarchTokensProvider(RESPONSE_LANGUAGE, {
    tokenizer: {
      root: [
        [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'type.identifier'],
        [/"(?:[^"\\]|\\.)*"/, 'string'],
        [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
        [/\b(?:true|false|null)\b/, 'keyword'],
      ],
    },
  });

  const brackets = (color: string) =>
    Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [`editorBracketHighlight.foreground${level}`, color]));
  const theme = (base: 'vs' | 'vs-dark', colors: Record<string, string>, tokens: Record<string, string>) =>
    ({
      base,
      inherit: true,
      colors,
      rules: Object.entries(tokens).map(([token, foreground]) => ({ token, foreground })),
    }) as const;
  monaco.editor.defineTheme(
    'api-dark',
    theme(
      'vs-dark',
      {
        'editor.background': '#101a16',
        'editorWidget.background': '#16231d',
        'editorWidget.border': '#263a31',
        ...brackets('#93a99f'),
      },
      {
        keyword: '63d8a8',
        string: 'f2c58a',
        number: 'ff9f8a',
        comment: '7c9188',
        identifier: 'e2efe9',
        'type.identifier': '8fc7ff',
        'key.identifier': 'e2efe9',
      },
    ),
  );
  monaco.editor.defineTheme(
    'api-light',
    theme(
      'vs',
      {
        'editor.background': '#ffffff',
        'editorWidget.background': '#fbfdfc',
        'editorWidget.border': '#d6e3dc',
        ...brackets('#54665d'),
      },
      {
        keyword: '0a6b4b',
        string: '8a4b00',
        number: 'b0361f',
        comment: '667a70',
        identifier: '12201a',
        'type.identifier': '1f5fbf',
        'key.identifier': '12201a',
      },
    ),
  );
  return monaco;
}

const LANGUAGES: Record<string, string> = { ts: 'typescript', yaml: 'yaml' };

export function modelOf(monaco: typeof Monaco, path: string) {
  return monaco.editor.getModel(monaco.Uri.parse(`file:///${path}`));
}

export function setText(monaco: typeof Monaco, path: string, text: string) {
  const model = modelOf(monaco, path);
  if (!model) {
    const language = LANGUAGES[path.split('.').pop() ?? ''];
    return monaco.editor.createModel(text, language, monaco.Uri.parse(`file:///${path}`));
  }
  if (model.getValue() !== text) model.setValue(text);
  return model;
}

/** Checks the open code again. Monaco does not do so when only the files it imports have changed. */
export function refreshProblems(monaco: typeof Monaco) {
  const { typescriptDefaults } = monaco.typescript;
  typescriptDefaults.setDiagnosticsOptions({ ...typescriptDefaults.getDiagnosticsOptions() });
}

export type Problem = { message: string; line: number; column: number };

async function getWorker(monaco: typeof Monaco) {
  const uris = monaco.editor
    .getModels()
    .filter((model) => model.getLanguageId() === 'typescript')
    .map(({ uri }) => uri);
  return (await monaco.typescript.getTypeScriptWorker())(...uris);
}

/** Type-checks the model. Returns its problems, or the compiled code when there are none. */
export async function compile(monaco: typeof Monaco, model: Monaco.editor.ITextModel) {
  const worker = await getWorker(monaco);
  const file = model.uri.toString();
  const found = await Promise.all([worker.getSyntacticDiagnostics(file), worker.getSemanticDiagnostics(file)]);
  const problems = found
    .flat()
    .filter(({ category }) => category === 1)
    .map(({ messageText, start }): Problem => {
      // The innermost message names the field; the outer ones repeat whole types.
      let text = messageText;
      while (typeof text !== 'string' && text.next?.length) text = text.next[0];
      const { lineNumber, column } = model.getPositionAt(start ?? 0);
      const message = typeof text === 'string' ? text : text.messageText;
      return { message, line: lineNumber, column };
    });
  if (problems.length) return { problems };
  const { outputFiles } = await worker.getEmitOutput(file);
  return { problems, code: outputFiles[0]?.text ?? '' };
}

/** The model as JavaScript, without a check of its types. */
export async function emit(monaco: typeof Monaco, path: string): Promise<string> {
  const worker = await getWorker(monaco);
  const { outputFiles } = await worker.getEmitOutput(`file:///${path}`);
  return outputFiles[0]?.text ?? '';
}

const AWAITED = /^(?:const|let)\s+(\{[^}=]*\}|\[[^\]=]*\]|\w+)\s*=\s*await\b/gm;

/** The types of what the code awaits at its top level, written out in full. */
export async function responseTypes(monaco: typeof Monaco, code: string) {
  const names = [...code.matchAll(AWAITED)]
    .flatMap(([, target]) => target.replace(/[{}[\]]/g, '').split(','))
    .map((part) => part.split(':').pop()?.trim() ?? '')
    .filter((name) => /^\w+$/.test(name) && !['status', 'statusText', 'headers', 'config'].includes(name));
  if (!names.length) return [];

  const probes = names.map((name, index) => `type Probe${index} = Expand<typeof ${name}>;`);
  const model = setText(
    monaco,
    'response-types.ts',
    `${code}\ntype Expand<T> = T extends Blob | AsyncIterable<unknown> ? T : T extends object ? (T extends infer O ? { [K in keyof O]: Expand<O[K]> } : never) : T;\n${probes.join('\n')}\n`,
  );
  const worker = await getWorker(monaco);
  return Promise.all(
    names.map(async (name, index) => {
      const offset = model.getValue().lastIndexOf(`Probe${index} =`);
      const info = await worker.getQuickInfoAtPosition(model.uri.toString(), offset);
      const text: string = info?.displayParts?.map((part: { text: string }) => part.text).join('') ?? '';
      const type = text
        .replace(/^type Probe\d+ = /, '')
        .replace(/^(?: {4})+/gm, (indent) => ' '.repeat(indent.length / 2));
      return { name, type };
    }),
  );
}
