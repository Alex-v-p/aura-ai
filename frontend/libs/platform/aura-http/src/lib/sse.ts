/**
 * Server-sent-event helpers shared by the Aura feature streams. They frame and parse the wire
 * format only; which events are valid, and how a feature reconnects, stay in the feature library.
 */

/** One parsed SSE block. `data` joins multiple `data:` lines with `\n`; `null` when there were none. */
export interface SseMessage {
  readonly id?: string;
  readonly event?: string;
  readonly data: string | null;
}

/** Splits complete blocks (terminated by a blank line) off the front of a buffer. */
export function splitSseBlocks(buffer: string): {
  readonly blocks: string[];
  readonly rest: string;
} {
  const blocks: string[] = [];
  let rest = buffer;
  let match = /\r?\n\r?\n/.exec(rest);
  while (match) {
    blocks.push(rest.slice(0, match.index));
    rest = rest.slice(match.index + match[0].length);
    match = /\r?\n\r?\n/.exec(rest);
  }
  return { blocks, rest };
}

/**
 * Parses one block per the SSE spec: `field: value` with one optional leading space removed,
 * comment lines (`:`) ignored, later `id`/`event` lines win.
 */
export function parseSseBlock(block: string): SseMessage {
  let id: string | undefined;
  let event: string | undefined;
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const separator = line.indexOf(':');
    const field = separator < 0 ? line : line.slice(0, separator);
    const value = separator < 0 ? '' : line.slice(separator + 1).replace(/^ /, '');
    if (field === 'data') data.push(value);
    else if (field === 'id') id = value;
    else if (field === 'event') event = value;
  }
  return { id, event, data: data.length ? data.join('\n') : null };
}

/** How {@link readSseStream} ended. */
export interface SseReadResult {
  /** `true` when the server closed the stream; `false` when `signal` aborted the read. */
  readonly ended: boolean;
  /** Bytes after the last complete block (non-empty means a truncated final event). */
  readonly rest: string;
}

/**
 * Reads a `text/event-stream` body and calls `onBlock` for every complete raw block, in order.
 * Stops without further callbacks once `signal` aborts. Read errors propagate to the caller.
 */
export async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onBlock: (block: string) => void,
  signal?: AbortSignal,
): Promise<SseReadResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (!signal?.aborted) {
    const part = await reader.read();
    if (signal?.aborted) break;
    if (part.done) return { ended: true, rest: buffer + decoder.decode() };
    buffer += decoder.decode(part.value, { stream: true });
    const parsed = splitSseBlocks(buffer);
    buffer = parsed.rest;
    for (const block of parsed.blocks) {
      if (signal?.aborted) break;
      onBlock(block);
    }
  }
  return { ended: false, rest: buffer };
}

/** Request headers for opening an event stream, resuming after `lastEventId` when given. */
export function sseHeaders(lastEventId?: string | null): Record<string, string> {
  return { Accept: 'text/event-stream', ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}) };
}

/** Exponential reconnect delay: `base * 2^(attempt-1)`, capped at `max`. `attempt` starts at 1. */
export function backoffDelay(attempt: number, base = 250, max = 8000): number {
  return Math.min(base * 2 ** (attempt - 1), max);
}

/** Resolves after `ms`, or immediately when `signal` aborts. Never rejects. */
export function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
    function done(): void {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
  });
}
