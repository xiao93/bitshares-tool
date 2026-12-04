const MIN_MS = 30 * 60 * 1000;
const MAX_MS = 30 * 24 * 60 * 60 * 1000;

export function expirationFromHours(hours: number, now = Date.now()): string {
  return new Date(now + hours * 60 * 60 * 1000).toISOString().slice(0, 19);
}

/** `datetime-local` values are local wall time without a zone. */
export function expirationFromLocalInput(value: string): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 19);
}

export function expirationError(expiration: string, now = Date.now()): string | null {
  const time = Date.parse(`${expiration}Z`);
  if (!Number.isFinite(time)) return '提议到期时间无效';
  const delta = time - now;
  if (delta < MIN_MS) return '提议到期时间至少要在 30 分钟之后';
  if (delta > MAX_MS) return '提议到期时间最长 30 天';
  return null;
}

export function formatExpiration(expiration: string): { utc: string; local: string } {
  const parsed = new Date(`${expiration}Z`);
  const local = Number.isNaN(parsed.getTime())
    ? expiration
    : new Intl.DateTimeFormat('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(parsed);
  return { utc: `${expiration} UTC`, local };
}
