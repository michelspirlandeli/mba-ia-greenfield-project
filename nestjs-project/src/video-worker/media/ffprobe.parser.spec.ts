import { parseProbeOutput } from './ffprobe.parser';

describe('parseProbeOutput', () => {
  it('maps duration, dimensions, codecs, bit rate and frame rate', () => {
    const result = parseProbeOutput({
      format: {
        duration: '2.023000',
        bit_rate: '128000',
        format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 320,
          height: 240,
          avg_frame_rate: '30000/1001',
        },
        { codec_type: 'audio', codec_name: 'aac' },
      ],
    });

    expect(result).toEqual({
      durationSeconds: 2.023,
      hasVideoStream: true,
      metadata: {
        width: 320,
        height: 240,
        videoCodec: 'h264',
        audioCodec: 'aac',
        bitRate: 128000,
        frameRate: 29.97,
        formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
      },
    });
  });

  it('flags files without a video stream', () => {
    const result = parseProbeOutput({
      streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
    });
    expect(result.hasVideoStream).toBe(false);
  });

  it('returns null for missing or unparseable fields', () => {
    const result = parseProbeOutput({
      format: { duration: 'N/A' },
      streams: [{ codec_type: 'video', avg_frame_rate: '0/0' }],
    });

    expect(result.durationSeconds).toBeNull();
    expect(result.metadata).toEqual({
      width: null,
      height: null,
      videoCodec: null,
      audioCodec: null,
      bitRate: null,
      frameRate: null,
      formatName: null,
    });
  });
});
