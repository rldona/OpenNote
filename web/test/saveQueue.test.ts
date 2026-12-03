import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaver, type SaveStatus } from '../src/saveQueue';

type Patch = { title?: string; content?: string };

/** A server whose answers the test releases one by one. */
function server() {
  const received: Patch[] = [];
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const send = (patch: Patch) => {
    received.push(patch);
    return new Promise<void>((resolve, reject) => waiting.push({ resolve, reject }));
  };
  return { received, send, answer: () => waiting.shift()!.resolve(), fail: () => waiting.shift()!.reject(new Error('offline')) };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('autosave queue', () => {
  it('asks for the text once per save, not once per keystroke', async () => {
    const api = server();
    const collect = vi.fn(() => ({ content: 'abc' }));
    const saver = createSaver<Patch>({ send: api.send, collect });
    saver.schedule({}, true);
    saver.schedule({}, true);
    saver.schedule({ title: 'T' });
    expect(collect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(api.received).toEqual([{ title: 'T', content: 'abc' }]);
  });

  it('never has two saves in flight: the second waits for the first and carries the newest text', async () => {
    const api = server();
    let text = 'one';
    const saver = createSaver<Patch>({ send: api.send, collect: () => ({ content: text }) });
    saver.schedule({}, true);
    void saver.flush();
    await settle();
    text = 'two';
    saver.schedule({}, true);
    void saver.flush();
    await settle();
    expect(api.received).toEqual([{ content: 'one' }]);
    api.answer();
    await settle();
    expect(api.received).toEqual([{ content: 'one' }, { content: 'two' }]);
  });

  it('reports saved only when nothing is left to save', async () => {
    const api = server();
    const states: SaveStatus[] = [];
    const saver = createSaver<Patch>({ send: api.send, onStatus: (s) => states.push(s) });
    saver.schedule({ title: 'a' });
    void saver.flush();
    await settle();
    saver.schedule({ title: 'b' });
    api.answer();
    await settle();
    expect(states[states.length - 1]).toBe('saving');
    await vi.advanceTimersByTimeAsync(600);
    api.answer();
    await settle();
    expect(states[states.length - 1]).toBe('saved');
  });

  it('keeps a failed save, retries it and lets newer changes win', async () => {
    const api = server();
    const states: SaveStatus[] = [];
    const saver = createSaver<Patch>({ send: api.send, onStatus: (s) => states.push(s), retryDelay: 5000 });
    saver.schedule({ title: 'old', content: 'kept' });
    void saver.flush();
    await settle();
    api.fail();
    await settle();
    expect(states[states.length - 1]).toBe('error');
    saver.schedule({ title: 'new' });
    await vi.advanceTimersByTimeAsync(600);
    expect(api.received[1]).toEqual({ title: 'new', content: 'kept' });
  });

  it('retries on its own after a failure', async () => {
    const api = server();
    const saver = createSaver<Patch>({ send: api.send, retryDelay: 5000 });
    saver.schedule({ title: 'a' });
    void saver.flush();
    await settle();
    api.fail();
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.received).toHaveLength(2);
  });

  it('drops what should not be sent, and runs a request of its own after the save in flight', async () => {
    const api = server();
    const order: string[] = [];
    const saver = createSaver<Patch>({ send: (p) => api.send(p).then(() => void order.push('save')), collect: () => ({ content: 'plain' }) });
    saver.schedule({ title: 'T' });
    void saver.flush();
    await settle();
    saver.schedule({}, true);
    saver.drop('content');
    const own = saver.exclusive(async () => void order.push('envelope'));
    api.answer();
    await own;
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toEqual(['save', 'envelope']);
    expect(api.received).toEqual([{ title: 'T' }]);
  });
});
