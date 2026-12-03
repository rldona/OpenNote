/**
 * Autosave for one note: edits are collected, sent a moment after the last one and never two at a time.
 *  - One request in flight. A save that starts while another is on its way waits for it, so an older text can never land
 *    on the server after a newer one.
 *  - Expensive fields (the note's HTML) are asked for once per save through `collect`, not on every keystroke.
 *  - A save that fails keeps its changes and is tried again; newer changes win over the ones that failed.
 */
export type SaveStatus = 'saved' | 'saving' | 'error';

export interface Saver<P> {
  /** Adds changes to the next save. `lazy` says `collect` has something new to give when the save runs. */
  schedule(patch?: Partial<P>, lazy?: boolean): void;
  /** Saves now whatever is waiting. Resolves when every save asked for so far has finished. */
  flush(): Promise<void>;
  /** Forgets what is waiting for these fields (and what `collect` would add). */
  drop(...keys: (keyof P)[]): void;
  /** Runs a request of its own in the same queue: after the saves in flight, before the ones that follow. */
  exclusive<T>(task: () => Promise<T>): Promise<T>;
  /** Last save, when the note is closed. Nothing is retried after it. */
  dispose(): Promise<void>;
}

export function createSaver<P extends object>(options: {
  send: (patch: Partial<P>) => Promise<void>;
  collect?: () => Partial<P>;
  onStatus?: (status: SaveStatus) => void;
  delay?: number;
  retryDelay?: number;
}): Saver<P> {
  const { send, collect, onStatus = () => undefined, delay = 600, retryDelay = 5000 } = options;
  let pending: Partial<P> = {};
  let lazyDirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();
  let disposed = false;

  const waiting = () => lazyDirty || Object.keys(pending).length > 0;
  const arm = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), ms);
  };
  const saveOnce = async () => {
    if (!waiting()) return;
    const patch = { ...pending, ...(lazyDirty ? collect?.() : undefined) };
    pending = {};
    lazyDirty = false;
    try {
      await send(patch);
      if (!waiting()) onStatus('saved');
    } catch {
      // What was typed since then is newer than what failed.
      pending = { ...patch, ...pending };
      onStatus('error');
      if (!disposed) arm(retryDelay);
    }
  };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    queue = queue.then(saveOnce);
    return queue;
  };

  return {
    schedule(patch, lazy = false) {
      // An edit after `dispose` means the note is open again (React mounts a component twice in development).
      disposed = false;
      pending = { ...pending, ...patch };
      if (lazy) lazyDirty = true;
      onStatus('saving');
      arm(delay);
    },
    flush,
    drop(...keys) {
      for (const key of keys) delete pending[key];
      lazyDirty = false;
      if (!waiting()) clearTimeout(timer);
    },
    exclusive(task) {
      const result = queue.then(task);
      queue = result.then(() => undefined, () => undefined);
      return result;
    },
    dispose() {
      disposed = true;
      return flush();
    },
  };
}
