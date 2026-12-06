import ByteBuffer from 'bytebuffer';
import { ChainTypes, ops } from 'bitsharesjs';
import { DIRECT_BATCH } from './chunk.ts';
import type { Operation } from './ops.ts';

export const MAX_TX_BYTES = 409600;
export const MAX_TX_OPS = DIRECT_BATCH;

type Serializer = {
  keys: string[];
  types: Record<string, { toObject: (value: unknown, debug?: { use_default?: boolean }) => unknown; fromObject: (value: unknown) => unknown }>;
  fromObject: (value: unknown) => unknown;
  appendByteBuffer?: (buffer: ByteBuffer, value: unknown) => void;
};

const operationIds = ChainTypes.operations as Record<string, number>;
const serializers = ops as unknown as Record<string, Serializer> & { transaction: Serializer };

export function operationNames(): string[] {
  return Object.keys(operationIds)
    .filter((name) => typeof operationIds[name] === 'number' && serializers[name]?.keys)
    .sort((a, b) => operationIds[a] - operationIds[b]);
}

function isOptional(type: Serializer['types'][string]): boolean {
  try {
    return type.toObject(undefined) === undefined;
  } catch {
    return false;
  }
}

function fieldDefault(serializer: Serializer, key: string): unknown {
  if (key === 'fee') return { amount: 0, asset_id: '1.3.0' };
  if (key === 'extensions') return [];
  try {
    return serializer.types[key].toObject(undefined, { use_default: true });
  } catch {
    return '';
  }
}

export function blankOperationBody(name: string): Record<string, unknown> {
  const serializer = serializers[name];
  if (!serializer) throw new Error(`未知操作：${name}`);
  const body: Record<string, unknown> = {};
  for (const key of serializer.keys) {
    if (isOptional(serializer.types[key])) continue;
    const value = fieldDefault(serializer, key);
    if (value === undefined) continue;
    body[key] = value;
  }
  return body;
}

export function optionalFieldDefaults(name: string): Record<string, unknown> {
  const serializer = serializers[name];
  if (!serializer) return {};
  const defaults: Record<string, unknown> = {};
  for (const key of serializer.keys) {
    if (!isOptional(serializer.types[key])) continue;
    const value = fieldDefault(serializer, key);
    defaults[key] = value === undefined ? '' : value;
  }
  return defaults;
}

export function validateOperation(name: string, body: unknown): string | null {
  const serializer = serializers[name];
  if (!serializer) return `未知操作：${name}`;
  try {
    serializer.fromObject(body);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.split('\n')[0];
  }
}

export function transactionByteSize(operations: readonly Operation[]): { ok: true; bytes: number } | { ok: false; error: string } {
  if (operations.length > MAX_TX_OPS) return { ok: false, error: `一次最多 ${MAX_TX_OPS} 个操作` };
  const encoded: [number, unknown][] = [];
  for (const [name, body] of operations) {
    const id = operationIds[name];
    const serializer = serializers[name];
    if (typeof id !== 'number' || !serializer) return { ok: false, error: `未知操作：${name}` };
    try {
      encoded.push([id, serializer.fromObject(body)]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message.split('\n')[0] };
    }
  }
  try {
    const transaction = serializers.transaction.fromObject({
      ref_block_num: 1,
      ref_block_prefix: 1,
      expiration: '2026-12-06T00:00:00',
      operations: encoded,
      extensions: [],
    });
    const buffer = new ByteBuffer(ByteBuffer.DEFAULT_CAPACITY, ByteBuffer.LITTLE_ENDIAN);
    serializers.transaction.appendByteBuffer?.(buffer, transaction);
    return { ok: true, bytes: buffer.offset };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message.split('\n')[0] };
  }
}

export const TX_TEMPLATES: Record<string, Record<string, unknown>> = {
  transfer: {
    fee: { amount: 0, asset_id: '1.3.0' },
    from: '1.2.0',
    to: '1.2.0',
    amount: { amount: '0', asset_id: '1.3.0' },
    extensions: [],
  },
  asset_issue: {
    fee: { amount: 0, asset_id: '1.3.0' },
    issuer: '1.2.0',
    asset_to_issue: { amount: '0', asset_id: '1.3.0' },
    issue_to_account: '1.2.0',
    extensions: [],
  },
  limit_order_create: {
    fee: { amount: 0, asset_id: '1.3.0' },
    seller: '1.2.0',
    amount_to_sell: { amount: '0', asset_id: '1.3.0' },
    min_to_receive: { amount: '0', asset_id: '1.3.0' },
    expiration: '2026-12-06T00:00:00',
    fill_or_kill: false,
    extensions: [],
  },
};
