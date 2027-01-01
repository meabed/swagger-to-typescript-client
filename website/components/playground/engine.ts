import type { OperationInfo } from './operations';

export type GenerateJob = { type: 'generate'; text: string; sourceUrl?: string };
export type LoadJob = { type: 'load'; url: string };
export type RunJob = {
  type: 'run';
  /** The generated client and the code, both compiled to JavaScript. */
  client: string;
  code: string;
  text: string;
  /** Unset answers with made-up data, and nothing leaves the page. */
  isLive?: boolean;
};
export type Generated = { code: string; operations: OperationInfo[]; schemaCount: number; server?: string };
export type RunEvent =
  | { type: 'request'; method: string; url: string; headers: [string, string][]; body?: string }
  | { type: 'response'; text: string; status: number; ms?: number }
  | { type: 'log'; level: 'log' | 'warn' | 'error'; text: string };

/** One background worker that does one job at a time. A new job ends the one before it. */
export function createWorker() {
  let worker: Worker | undefined;
  let count = 0;
  let cancel: (() => void) | undefined;

  const stop = () => {
    cancel?.();
    cancel = undefined;
  };

  const start = <T>(job: GenerateJob | LoadJob | RunJob, onEvent?: (event: RunEvent) => void) => {
    stop();
    worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const current = worker;
    const id = ++count;
    return new Promise<T | undefined>((resolve, reject) => {
      cancel = () => {
        current.terminate();
        worker = undefined;
        resolve(undefined);
      };
      current.onerror = () => reject(new Error('The playground did not load. Reload the page to try again.'));
      current.onmessage = ({ data }) => {
        if (data.id !== id) return;
        if (data.event) return onEvent?.(data.event);
        cancel = undefined;
        if (data.error === undefined) resolve(data.result);
        else reject(Object.assign(new Error(data.error), { line: data.line }));
      };
      current.postMessage({ id, job });
    });
  };

  return {
    stop,
    /** Resolves with nothing when a newer job took over. */
    generate: (text: string, sourceUrl?: string) => start<Generated>({ type: 'generate', text, sourceUrl }),
    load: (url: string) => start<string>({ type: 'load', url }),
    /** Resolves to false when it was stopped. */
    run: async (job: Omit<RunJob, 'type'>, onEvent: (event: RunEvent) => void) =>
      (await start<boolean>({ ...job, type: 'run' }, onEvent)) === true,
  };
}
