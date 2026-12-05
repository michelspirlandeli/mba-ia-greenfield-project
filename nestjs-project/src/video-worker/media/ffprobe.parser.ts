import type { VideoMetadata } from '../../videos/entities/video.entity';

export interface ProbeResult {
  durationSeconds: number | null;
  hasVideoStream: boolean;
  metadata: VideoMetadata;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
}

export interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; bit_rate?: string; format_name?: string };
}

function toNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** "30000/1001" → 29.97; "0/0" → null. */
function parseFrameRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [num, den] = rate.split('/').map(Number);
  if (!den || !Number.isFinite(num) || num === 0) return null;
  return Math.round((num / den) * 100) / 100;
}

/** Pure mapping of `ffprobe -print_format json` output (phase-03-videos/TD-04). */
export function parseProbeOutput(output: FfprobeOutput): ProbeResult {
  const streams = output.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');

  return {
    durationSeconds: toNumber(output.format?.duration),
    hasVideoStream: video !== undefined,
    metadata: {
      width: video?.width ?? null,
      height: video?.height ?? null,
      videoCodec: video?.codec_name ?? null,
      audioCodec: audio?.codec_name ?? null,
      bitRate: toNumber(output.format?.bit_rate),
      frameRate: parseFrameRate(video?.avg_frame_rate),
      formatName: output.format?.format_name ?? null,
    },
  };
}
