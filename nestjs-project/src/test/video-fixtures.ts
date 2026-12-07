import { execFile } from 'child_process';
import { randomBytes } from 'crypto';
import { existsSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const SAMPLE_VIDEO = {
  durationSeconds: 2,
  width: 320,
  height: 240,
} as const;

/**
 * Generates (once per process) a real 2 s MP4 — 320x240 H.264 test pattern +
 * AAC sine tone — with the FFmpeg shipped in the dev image.
 */
export async function createSampleVideo(): Promise<string> {
  const path = join(tmpdir(), 'streamtube-sample-2s.mp4');
  if (!existsSync(path)) {
    await execFileAsync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=2:size=320x240:rate=25',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      '-movflags',
      '+faststart',
      path,
    ]);
  }
  return path;
}

/** Random bytes with a video extension — not decodable as media. */
export function createInvalidMediaFile(): string {
  const path = join(tmpdir(), 'streamtube-not-a-video.mp4');
  writeFileSync(path, randomBytes(4096));
  return path;
}
