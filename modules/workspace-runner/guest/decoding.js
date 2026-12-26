// unkernel also uses raw Latin-1 and incremental UTF-8, absent from fast-text-encoding.
(() => {
  const Utf8 = globalThis.TextDecoder;
  globalThis.TextDecoder = class {
    constructor(encoding = 'utf-8', options = {}) {
      this.encoding = encoding;
      this.fatal = !!options.fatal;
      this.decoder = encoding === 'latin1' ? null : new Utf8(encoding);
    }

    decode(input = new Uint8Array(), options = {}) {
      let bytes = ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(input);
      if (!this.decoder) {
        let text = '';
        for (let i = 0; i < bytes.length; i += 4096)
          text += String.fromCharCode(...bytes.subarray(i, i + 4096));
        return text;
      }
      if (this.tail) {
        const joined = new Uint8Array(this.tail.length + bytes.length);
        joined.set(this.tail);
        joined.set(bytes, this.tail.length);
        this.tail = undefined;
        bytes = joined;
      }
      if (options.stream && bytes.length) {
        let i = bytes.length - 1;
        while (i > 0 && (bytes[i] & 192) === 128) i--;
        const length = bytes[i] >= 240 ? 4 : bytes[i] >= 224 ? 3 : bytes[i] >= 192 ? 2 : 1;
        if (bytes.length - i < length) {
          this.tail = bytes.slice(i);
          bytes = bytes.subarray(0, i);
        }
      }
      const text = this.decoder.decode(bytes);
      if (this.fatal) {
        const roundTrip = new TextEncoder().encode(text);
        if (roundTrip.length !== bytes.length || roundTrip.some((value, i) => value !== bytes[i]))
          throw new TypeError('Invalid UTF-8');
      }
      return text;
    }
  };
})();
