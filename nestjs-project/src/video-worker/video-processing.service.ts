import { Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { StorageService } from '../storage/storage.service';
import { VIDEO_STORAGE_KEYS, VideoStatus } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { InvalidMediaError } from './media/media.errors';
import { MediaService } from './media/media.service';

export interface AttemptInfo {
  /** Attempts already made before this run (BullMQ `job.attemptsMade`). */
  attemptsMade: number;
  maxAttempts: number;
}

/**
 * Processes one uploaded video: duration/metadata via ffprobe, a thumbnail
 * frame via ffmpeg, then `processing → ready`. Failure policy (TD-06):
 * invalid media fails immediately without retry; other errors are retried
 * by BullMQ and only mark the video `failed` on the last attempt.
 * Runs in a background job, so errors are logged and re-thrown for the queue.
 */
@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
    private readonly mediaService: MediaService,
  ) {}

  async process(videoId: string, attempt: AttemptInfo): Promise<void> {
    const video = await this.videosService.findById(videoId);
    if (!video || video.status !== VideoStatus.PROCESSING) {
      // At-least-once delivery: a duplicate or stale job is a no-op.
      this.logger.warn(
        `Skipping video ${videoId}: ${video ? `status is ${video.status}` : 'not found'}`,
      );
      return;
    }

    try {
      const source = await this.storageService.presignInternalGetObject(
        video.storage_key,
      );
      const probe = await this.mediaService.probe(source);
      const frameAt = probe.durationSeconds
        ? Math.min(1, probe.durationSeconds / 2)
        : 0;
      const thumbnail = await this.mediaService.extractThumbnail(
        source,
        frameAt,
      );
      const thumbnailKey = VIDEO_STORAGE_KEYS.thumbnail(videoId);
      await this.storageService.putObject(
        thumbnailKey,
        thumbnail,
        'image/jpeg',
      );

      await this.videosService.markReady(videoId, {
        durationSeconds: probe.durationSeconds,
        metadata: probe.metadata,
        thumbnailKey,
      });
      this.logger.log(`Video ${videoId} is ready`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);

      if (err instanceof InvalidMediaError) {
        await this.videosService.markFailed(videoId, reason);
        this.logger.warn(`Video ${videoId} failed (invalid media): ${reason}`);
        throw new UnrecoverableError(reason);
      }

      const isLastAttempt = attempt.attemptsMade + 1 >= attempt.maxAttempts;
      if (isLastAttempt) {
        await this.videosService.markFailed(videoId, reason);
      }
      this.logger.error(
        `Video ${videoId} attempt ${attempt.attemptsMade + 1}/${attempt.maxAttempts} failed: ${reason}`,
      );
      throw err;
    }
  }
}
