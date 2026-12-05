import { MAX_VIDEO_SIZE, VIDEO_SLUG_PATTERN } from './videos.constants';
import {
  computePartCount,
  generateVideoSlug,
  partNumbersUpTo,
  toContentDispositionFileName,
} from './videos.util';

describe('videos.util', () => {
  describe('generateVideoSlug', () => {
    it('produces an 11-char base64url id', () => {
      expect(generateVideoSlug()).toMatch(VIDEO_SLUG_PATTERN);
    });

    it('does not repeat across many draws', () => {
      const slugs = new Set(
        Array.from({ length: 1000 }, () => generateVideoSlug()),
      );
      expect(slugs.size).toBe(1000);
    });
  });

  describe('computePartCount', () => {
    it('splits 10 GiB into 103 parts of 100 MiB', () => {
      expect(computePartCount(MAX_VIDEO_SIZE)).toBe(103);
    });

    it('uses one part for small files', () => {
      expect(computePartCount(1)).toBe(1);
    });

    it('adds a part for any remainder', () => {
      expect(computePartCount(104857600)).toBe(1);
      expect(computePartCount(104857601)).toBe(2);
    });
  });

  it('partNumbersUpTo lists 1..n', () => {
    expect(partNumbersUpTo(3)).toEqual([1, 2, 3]);
  });

  describe('toContentDispositionFileName', () => {
    it('keeps a plain ASCII name', () => {
      expect(toContentDispositionFileName('my trip.mp4')).toBe('my trip.mp4');
    });

    it('replaces quotes, backslashes and non-ASCII characters', () => {
      expect(toContentDispositionFileName('férias "2026".mp4')).toBe(
        'f_rias _2026_.mp4',
      );
    });

    it('falls back to a default name', () => {
      expect(toContentDispositionFileName('   ')).toBe('video');
    });
  });
});
