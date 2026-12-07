/** The file is not a readable video — retrying cannot help (TD-06). */
export class InvalidMediaError extends Error {
  constructor(message = 'Invalid or unsupported video file') {
    super(message);
    this.name = 'InvalidMediaError';
  }
}

/** FFmpeg/ffprobe failed for an operational reason (timeout, I/O) — retryable. */
export class MediaToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaToolError';
  }
}
