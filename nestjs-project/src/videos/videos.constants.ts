/**
 * Processing lifecycle of a video (phase-03-videos/TD-06).
 * Publication/visibility is a separate concern owned by Fase 04 (AMB-2).
 */
export const VideoStatus = {
  DRAFT: 'draft',
  PROCESSING: 'processing',
  READY: 'ready',
  FAILED: 'failed',
} as const;

export type VideoStatus = (typeof VideoStatus)[keyof typeof VideoStatus];

/** 100 MiB per multipart part, computed by the server (TD-09). */
export const UPLOAD_PART_SIZE = 104857600;

/** 10 GiB upload cap (TD-09). */
export const MAX_VIDEO_SIZE = 10737418240;

/** Length of the public unique URL id: 8 random bytes in base64url (TD-07). */
export const VIDEO_SLUG_LENGTH = 11;

export const VIDEO_SLUG_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export const VIDEO_STORAGE_KEYS = {
  original: (videoId: string): string => `videos/${videoId}/original`,
  thumbnail: (videoId: string): string => `thumbnails/${videoId}.jpg`,
} as const;
