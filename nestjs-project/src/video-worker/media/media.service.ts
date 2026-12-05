import { spawn } from 'child_process';
import { Injectable } from '@nestjs/common';
import {
  parseProbeOutput,
  type FfprobeOutput,
  type ProbeResult,
} from './ffprobe.parser';
import { InvalidMediaError, MediaToolError } from './media.errors';

const TOOL_TIMEOUT_MS = 120_000;

/** stderr fragments that mean "could not reach the input", not "bad file". */
const TRANSIENT_INPUT_ERRORS =
  /connection refused|timed out|network is unreachable|failed to resolve|server returned 5\d\d/i;

interface ToolResult {
  code: number | null;
  stdout: Buffer;
  stderr: string;
}

/**
 * Wraps the system `ffprobe`/`ffmpeg` binaries (phase-03-videos/TD-04).
 * Inputs are local paths or (presigned) URLs — FFmpeg reads URLs with HTTP
 * range requests, so a 10 GB original is never downloaded in full.
 * Binaries run without a shell: arguments are passed as an array.
 */
@Injectable()
export class MediaService {
  async probe(input: string): Promise<ProbeResult> {
    const { code, stdout, stderr } = await this.run('ffprobe', [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      input,
    ]);
    if (code !== 0) {
      if (TRANSIENT_INPUT_ERRORS.test(stderr)) {
        throw new MediaToolError(`ffprobe could not read input: ${stderr}`);
      }
      throw new InvalidMediaError();
    }

    const result = parseProbeOutput(
      JSON.parse(stdout.toString('utf8')) as FfprobeOutput,
    );
    if (!result.hasVideoStream) {
      throw new InvalidMediaError('File has no video stream');
    }
    return result;
  }

  /** Grabs one frame at `atSeconds` as a JPEG (max 640 px wide). */
  async extractThumbnail(input: string, atSeconds: number): Promise<Buffer> {
    const { code, stdout, stderr } = await this.run('ffmpeg', [
      '-v',
      'error',
      '-ss',
      atSeconds.toFixed(3),
      '-i',
      input,
      '-frames:v',
      '1',
      '-vf',
      'scale=640:-2',
      '-f',
      'image2',
      '-c:v',
      'mjpeg',
      'pipe:1',
    ]);
    if (code !== 0 || stdout.length === 0) {
      throw new MediaToolError(`ffmpeg thumbnail extraction failed: ${stderr}`);
    }
    return stdout;
  }

  private run(command: string, args: string[]): Promise<ToolResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new MediaToolError(`${command} timed out`));
      }, TOOL_TIMEOUT_MS);

      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(
          new MediaToolError(`${command} failed to start: ${err.message}`),
        );
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout: Buffer.concat(out), stderr: stderr.trim() });
      });
    });
  }
}
