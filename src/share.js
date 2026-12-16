/*
 * Turns a competition into a short text that fits into a link, and back.
 * Compression is built into browsers (Chrome 80, Firefox 113, Safari 16.4) and Node.
 */
(function (root) {
  'use strict';
  const E = root.Engine;
  const LIMIT = 200000; // bytes of unpacked data; many times more than any real competition needs

  const supported = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

  /** Sends bytes through a (de)compression stream, giving up when more than `limit` come out */
  async function pass(bytes, stream, limit = Infinity) {
    const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        reader.cancel().catch(() => {});
        throw new Error('too large');
      }
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }

  async function pack(comp) {
    const bytes = new TextEncoder().encode(E.compact(comp));
    if (bytes.length > LIMIT) throw new Error('This schedule is too large for a link.');
    // "deflate" includes a checksum, so a link that was changed or cut off is noticed
    const packed = await pass(bytes, new CompressionStream('deflate'));
    return btoa(String.fromCharCode(...packed)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** Returns the text of a schedule file, for Engine.deserialize */
  async function unpack(text) {
    try {
      const packed = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      return new TextDecoder().decode(await pass(packed, new DecompressionStream('deflate'), LIMIT));
    } catch {
      throw new Error('The link is incomplete or damaged. Please ask for it again and make sure that it is copied completely.');
    }
  }

  root.Share = { supported, pack, unpack };
})(typeof globalThis !== 'undefined' ? globalThis : this);
