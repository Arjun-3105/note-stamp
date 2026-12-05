/**
 * Incremental Server-Sent Events parser.
 *
 * Network reads do not line up with SSE events: one read can hold half an
 * event, and a multi-byte UTF-8 character can be split across reads. This
 * keeps a carry-over buffer and decodes in streaming mode so nothing is lost.
 */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

      let boundary: number;
      // Events are separated by a blank line. Normalise CRLF first.
      buffer = buffer.replace(/\r\n/g, '\n');
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = rawEvent
          .split('\n')
          .filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).replace(/^ /, ''))
          .join('\n');
        if (data) yield data;
      }

      if (done) {
        const tail = buffer
          .split('\n')
          .filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).replace(/^ /, ''))
          .join('\n');
        if (tail) yield tail;
        return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
