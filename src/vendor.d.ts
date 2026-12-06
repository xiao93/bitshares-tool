declare module 'buffer' {
  export const Buffer: {
    from(value: unknown, encoding?: string): Uint8Array;
  };
}

declare module 'process' {
  const process: { env: Record<string, string | undefined> };
  export default process;
}

declare module 'bitsharesjs' {
  export const ChainTypes: { operations: Record<string, number> };
  export const ops: Record<string, unknown>;
}

declare module 'bytebuffer' {
  export default class ByteBuffer {
    static DEFAULT_CAPACITY: number;
    static LITTLE_ENDIAN: boolean;
    offset: number;
    constructor(capacity?: number, littleEndian?: boolean);
  }
}
