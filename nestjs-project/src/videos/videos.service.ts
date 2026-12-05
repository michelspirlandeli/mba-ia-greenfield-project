import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { ChannelsService } from '../channels/channels.service';
import { isUniqueViolationOn } from '../common/database/pg-errors';
import { PRESIGNED_URL_EXPIRES_IN } from '../storage/storage.constants';
import { StorageUploadRejectedError } from '../storage/storage.errors';
import { StorageService, type CompletedPart } from '../storage/storage.service';
import { VideoProcessingProducer } from '../video-processing/video-processing.producer';
import type { CreateVideoDto } from './dto/create-video.dto';
import type { InitiatedUploadDto } from './dto/initiated-upload.dto';
import type {
  SignedPartUrlsDto,
  UploadPartUrlDto,
} from './dto/upload-part-url.dto';
import type { UploadSessionDto } from './dto/upload-session.dto';
import type { VideoStatusDto } from './dto/video-status.dto';
import type { PublicVideoDto } from './dto/public-video.dto';
import { Video, type VideoMetadata } from './entities/video.entity';
import {
  FileTooLargeException,
  InvalidPartNumberException,
  UploadIncompleteException,
  VideoNotFoundException,
  VideoNotInDraftException,
} from './exceptions/video.exceptions';
import {
  MAX_VIDEO_SIZE,
  UPLOAD_PART_SIZE,
  VIDEO_SLUG_PATTERN,
  VIDEO_STORAGE_KEYS,
  VideoStatus,
} from './videos.constants';
import {
  computePartCount,
  generateVideoSlug,
  partNumbersUpTo,
  toContentDispositionFileName,
} from './videos.util';

const MAX_SLUG_ATTEMPTS = 5;

export interface ProcessingResult {
  durationSeconds: number | null;
  metadata: VideoMetadata;
  thumbnailKey: string;
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly processingProducer: VideoProcessingProducer,
  ) {}

  /**
   * Pre-registers the video as `draft` and opens a multipart upload whose
   * parts the client sends straight to storage (phase-03-videos/TD-02, TD-06).
   */
  async initiateUpload(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<InitiatedUploadDto> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new Error(`User ${userId} has no channel`);
    }

    const id = randomUUID();
    const storageKey = VIDEO_STORAGE_KEYS.original(id);
    const uploadId = await this.storageService.createMultipartUpload(
      storageKey,
      dto.contentType,
    );

    let video: Video;
    try {
      video = await this.insertWithUniqueSlug({
        id,
        channel_id: channel.id,
        title: dto.title,
        status: VideoStatus.DRAFT,
        original_file_name: dto.fileName,
        content_type: dto.contentType,
        size_bytes: dto.fileSize,
        storage_key: storageKey,
        upload_id: uploadId,
      });
    } catch (err) {
      // Compensation: no row → the multipart upload must not linger.
      await this.storageService.abortMultipartUpload(storageKey, uploadId);
      throw err;
    }

    const partCount = computePartCount(dto.fileSize);
    return {
      id: video.id,
      slug: video.slug,
      status: video.status,
      partSize: UPLOAD_PART_SIZE,
      partCount,
      parts: await this.signParts(video, partNumbersUpTo(partCount)),
      expiresIn: PRESIGNED_URL_EXPIRES_IN,
    };
  }

  /** Owner view of the upload: status + parts already stored (resume). */
  async getUploadSession(
    userId: string,
    videoId: string,
  ): Promise<UploadSessionDto> {
    const video = await this.findOwnedVideo(userId, videoId);
    const uploadedParts =
      video.status === VideoStatus.DRAFT && video.upload_id
        ? await this.storageService.listUploadedParts(
            video.storage_key,
            video.upload_id,
          )
        : [];

    return {
      id: video.id,
      slug: video.slug,
      status: video.status,
      partSize: UPLOAD_PART_SIZE,
      partCount: computePartCount(video.size_bytes),
      uploadedParts,
      failureReason: video.failure_reason,
    };
  }

  /** Re-signs part URLs (expired URLs or resume after a dropped connection). */
  async signUploadParts(
    userId: string,
    videoId: string,
    partNumbers: number[],
  ): Promise<SignedPartUrlsDto> {
    const video = await this.findOwnedVideo(userId, videoId);
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new VideoNotInDraftException();
    }
    const partCount = computePartCount(video.size_bytes);
    if (partNumbers.some((n) => n > partCount)) {
      throw new InvalidPartNumberException();
    }

    return {
      parts: await this.signParts(video, partNumbers),
      expiresIn: PRESIGNED_URL_EXPIRES_IN,
    };
  }

  /**
   * Completes the multipart upload and triggers processing
   * (phase-03-videos/TD-05). Idempotent while `processing`: the job id is
   * deterministic, so re-enqueueing is deduplicated by the queue.
   */
  async completeUpload(
    userId: string,
    videoId: string,
    parts: CompletedPart[],
  ): Promise<VideoStatusDto> {
    const video = await this.findOwnedVideo(userId, videoId);

    if (video.status === VideoStatus.PROCESSING) {
      await this.processingProducer.enqueue(video.id);
      return this.toStatusDto(video, VideoStatus.PROCESSING);
    }
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new VideoNotInDraftException();
    }

    try {
      await this.storageService.completeMultipartUpload(
        video.storage_key,
        video.upload_id,
        parts,
      );
    } catch (err) {
      if (err instanceof StorageUploadRejectedError) {
        throw new UploadIncompleteException();
      }
      throw err;
    }

    const storedSize = await this.storageService.getObjectSize(
      video.storage_key,
    );
    if (storedSize > MAX_VIDEO_SIZE) {
      await this.storageService.deleteObject(video.storage_key);
      await this.transition(video.id, VideoStatus.DRAFT, {
        status: VideoStatus.FAILED,
        upload_id: null,
        size_bytes: storedSize,
        failure_reason: new FileTooLargeException().message,
      });
      throw new FileTooLargeException();
    }

    await this.transition(video.id, VideoStatus.DRAFT, {
      status: VideoStatus.PROCESSING,
      upload_id: null,
      size_bytes: storedSize,
    });
    await this.processingProducer.enqueue(video.id);
    return this.toStatusDto(video, VideoStatus.PROCESSING);
  }

  /** Public metadata — only `ready` videos are visible (AMB-1). */
  async findReadyBySlug(slug: string): Promise<PublicVideoDto> {
    const video = await this.getReadyVideo(slug, true);
    return {
      slug: video.slug,
      title: video.title,
      status: video.status,
      durationSeconds: video.duration_seconds,
      sizeBytes: video.size_bytes,
      contentType: video.content_type,
      metadata: video.metadata,
      channel: { nickname: video.channel.nickname, name: video.channel.name },
      createdAt: video.created_at,
    };
  }

  /** Presigned GET for progressive streaming — storage serves Range/206 (TD-08). */
  async getStreamUrl(slug: string): Promise<string> {
    const video = await this.getReadyVideo(slug);
    return this.storageService.presignGetObject(video.storage_key);
  }

  /** Presigned GET that forces a download with the original file name. */
  async getDownloadUrl(slug: string): Promise<string> {
    const video = await this.getReadyVideo(slug);
    return this.storageService.presignGetObject(video.storage_key, {
      downloadFileName: toContentDispositionFileName(video.original_file_name),
    });
  }

  async getThumbnailUrl(slug: string): Promise<string> {
    const video = await this.getReadyVideo(slug);
    if (!video.thumbnail_key) {
      throw new VideoNotFoundException();
    }
    return this.storageService.presignGetObject(video.thumbnail_key);
  }

  async findById(videoId: string): Promise<Video | null> {
    return this.videoRepository.findOneBy({ id: videoId });
  }

  /** Worker success path: `processing → ready` (TD-06). */
  async markReady(videoId: string, result: ProcessingResult): Promise<boolean> {
    return this.transition(videoId, VideoStatus.PROCESSING, {
      status: VideoStatus.READY,
      duration_seconds: result.durationSeconds,
      metadata: result.metadata,
      thumbnail_key: result.thumbnailKey,
      failure_reason: null,
    });
  }

  /** Worker terminal failure: `processing → failed` (TD-06). */
  async markFailed(videoId: string, reason: string): Promise<boolean> {
    return this.transition(videoId, VideoStatus.PROCESSING, {
      status: VideoStatus.FAILED,
      failure_reason: reason,
    });
  }

  /**
   * Conditional status change: only applies when the row is still in
   * `from`, so concurrent requests/jobs cannot apply it twice (TD-06).
   */
  private async transition(
    videoId: string,
    from: VideoStatus,
    changes: QueryDeepPartialEntity<Video>,
  ): Promise<boolean> {
    const result = await this.videoRepository.update(
      { id: videoId, status: from },
      changes,
    );
    return (result.affected ?? 0) > 0;
  }

  private toStatusDto(video: Video, status: VideoStatus): VideoStatusDto {
    return { id: video.id, slug: video.slug, status };
  }

  /** Unknown, malformed and not-ready slugs all look like "not found". */
  private async getReadyVideo(
    slug: string,
    withChannel = false,
  ): Promise<Video> {
    if (!VIDEO_SLUG_PATTERN.test(slug)) {
      throw new VideoNotFoundException();
    }
    const video = await this.videoRepository.findOne({
      where: { slug, status: VideoStatus.READY },
      relations: withChannel ? { channel: true } : undefined,
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  /** Not-owned and missing videos look the same (no id disclosure). */
  private async findOwnedVideo(
    userId: string,
    videoId: string,
  ): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { id: videoId, channel: { user_id: userId } },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  private async signParts(
    video: Video,
    partNumbers: number[],
  ): Promise<UploadPartUrlDto[]> {
    const uploadId = video.upload_id as string;
    return Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storageService.presignUploadPart(
          video.storage_key,
          uploadId,
          partNumber,
        ),
      })),
    );
  }

  /** TD-07: random slug, DB-enforced uniqueness, regenerate on collision. */
  private async insertWithUniqueSlug(
    fields: Omit<Partial<Video>, 'slug'>,
  ): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.videoRepository.save(
          this.videoRepository.create({ ...fields, slug: generateVideoSlug() }),
        );
      } catch (err) {
        if (!isUniqueViolationOn(err, 'slug') || attempt >= MAX_SLUG_ATTEMPTS) {
          throw err;
        }
      }
    }
  }
}
