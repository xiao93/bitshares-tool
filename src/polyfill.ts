import { Buffer } from 'buffer';
import process from 'process';

const target = globalThis as typeof globalThis & {
  Buffer: typeof Buffer;
  process: typeof process;
};
target.Buffer = Buffer;
target.process = process;
