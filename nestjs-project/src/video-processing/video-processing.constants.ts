import type { JobsOptions } from 'bullmq';

/** Queue consumed by the video worker (phase-03-videos/TD-01). */
export const VIDEO_PROCESSING_QUEUE = 'video-processing';

export const PROCESS_VIDEO_JOB = 'process-video';

/** Delivery policy for `process-video` (TD-05, TD-06). */
export const PROCESS_VIDEO_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: true,
  removeOnFail: { count: 1000 },
} as const satisfies JobsOptions;

/** Deterministic id: re-enqueueing the same video is deduplicated (no `:`). */
export function processVideoJobId(videoId: string): string {
  return `video-${videoId}`;
}

export interface ProcessVideoJobData {
  videoId: string;
}
