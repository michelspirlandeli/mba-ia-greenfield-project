import { randomBytes } from 'crypto';
import { UPLOAD_PART_SIZE } from './videos.constants';

/**
 * Public unique URL id: 8 random bytes → 11 base64url chars (64 bits,
 * non-enumerable). Uniqueness is enforced by the DB index (phase-03-videos/TD-07).
 */
export function generateVideoSlug(): string {
  return randomBytes(8).toString('base64url');
}

/** Number of multipart parts for a file at the server-fixed part size (TD-09). */
export function computePartCount(fileSize: number): number {
  return Math.max(1, Math.ceil(fileSize / UPLOAD_PART_SIZE));
}

/** `[1, 2, ..., count]` */
export function partNumbersUpTo(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i + 1);
}

/**
 * Safe `filename="..."` value for Content-Disposition: printable ASCII only,
 * no quotes/backslashes (they would break the header), never empty.
 */
export function toContentDispositionFileName(name: string): string {
  const safe = name.replace(/[^\x20-\x7e]|["\\]/g, '_').trim();
  return safe.length > 0 ? safe : 'video';
}
