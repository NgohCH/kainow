/** Factor kinds that, two distinct together, mean the provider checked more than one thing (RFC 8176 values). */
const FACTOR_KINDS = new Set(['pwd', 'otp', 'sms', 'tel', 'hwk', 'swk', 'fido', 'face', 'fpt']);

/**
 * Whether the provider reported a second check at this sign-in (spec 6.5): true when `amr` holds `mfa`, or two
 * distinct factor kinds; false when `amr` is there without either; null when the provider did not say. Recorded and
 * shown, never used to refuse a sign-in.
 */
export function secondCheckReported(claims: Record<string, unknown>): boolean | null {
  const amr = claims.amr;
  if (!Array.isArray(amr)) return null;
  const methods = amr.filter((m): m is string => typeof m === 'string');
  if (methods.includes('mfa')) return true;
  return new Set(methods.filter((m) => FACTOR_KINDS.has(m))).size >= 2;
}
