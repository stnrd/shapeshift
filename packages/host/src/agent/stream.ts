// Small helpers the adapters share: an async event channel, and a strict JSON-lines reader.
import type { Readable } from 'node:stream';

/**
 * A queue that one side pushes into and the other iterates: for adapters whose events come from
 * callbacks (an SSE stream, a permission hook, a child process) but must come out of prompt()'s
 * async generator in order.
 */
export function channel<T>() {
  const queue: T[] = [];
  let wake: (() => void) | null = null;
  let done = false;
  const notify = () => {
    wake?.();
    wake = null;
  };
  return {
    push(item: T) {
      queue.push(item);
      notify();
    },
    end() {
      done = true;
      notify();
    },
    async *[Symbol.asyncIterator](): AsyncGenerator<T> {
      for (;;) {
        while (queue.length) yield queue.shift()!;
        if (done) return;
        await new Promise<void>((r) => (wake = r));
      }
    },
  };
}

/**
 * Calls `fn` with every JSON object on `stream`, one per line. Splits on \n only (and drops a
 * trailing \r): Node's readline also splits on U+2028/U+2029, which are valid inside JSON strings.
 * Lines that aren't JSON are passed to `other` (a harness's log output).
 */
export function jsonLines(stream: Readable, fn: (value: any) => void, other: (line: string) => void = () => {}) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        other(line);
        continue;
      }
      fn(value);
    }
  });
}
