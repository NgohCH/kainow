import { randomBytes } from 'node:crypto';

/**
 * UUIDv7 (RFC 9562): 48-bit Unix millisecond timestamp, an 18-bit counter, then random bits.
 * Identifiers sort by creation time. Within one process they also sort in creation order inside
 * the same millisecond (RFC 9562 §6.2 method 1): the counter starts at a random value in the lower
 * half of its range for each new millisecond and goes up by one for each further id in it. Lists
 * ordered by (at, id) therefore keep insert order even when a frozen clock gives two rows one time.
 */
let lastMs = -1;
let counter = 0;
const COUNTER_MAX = 2 ** 18 - 1;

export function uuidv7(nowMs: number = Date.now()): string {
  if (!Number.isInteger(nowMs) || nowMs < 0 || nowMs >= 2 ** 48) {
    throw new RangeError('timestamp must be an integer number of milliseconds below 2^48');
  }
  const bytes = randomBytes(16);
  if (nowMs === lastMs && counter < COUNTER_MAX) {
    counter += 1;
  } else {
    // A new millisecond (or, rarely, a spent counter): start again from a random point.
    counter = ((bytes[6] << 9) | (bytes[7] << 1) | (bytes[8] & 1)) & 0x1ffff;
    lastMs = nowMs;
  }
  let ts = BigInt(nowMs);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(ts & 0xffn);
    ts >>= 8n;
  }
  bytes[6] = 0x70 | ((counter >> 14) & 0x0f); // version 7, counter bits 17-14
  bytes[7] = (counter >> 6) & 0xff; // counter bits 13-6
  bytes[8] = 0x80 | (counter & 0x3f); // RFC variant, counter bits 5-0
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Milliseconds timestamp embedded in a UUIDv7. */
export function uuidv7Timestamp(id: string): number {
  return parseInt(id.replace(/-/g, '').slice(0, 12), 16);
}

/** A canonical UUID (any version). Every id from a path or body is checked with this before reaching the database. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
