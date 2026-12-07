import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Redirect,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { InitiatedUploadDto } from './dto/initiated-upload.dto';
import { PublicVideoDto } from './dto/public-video.dto';
import { SignUploadPartsDto } from './dto/sign-upload-parts.dto';
import { SignedPartUrlsDto } from './dto/upload-part-url.dto';
import { UploadSessionDto } from './dto/upload-session.dto';
import { VideoStatusDto } from './dto/video-status.dto';
import { VideosService } from './videos.service';

const ERROR_SCHEMA = { $ref: getSchemaPath(ApiErrorEnvelope) };
const NOT_FOUND = {
  status: 404,
  description: 'Unknown slug or video not ready',
  schema: ERROR_SCHEMA,
};
const REDIRECT = (what: string) => ({
  status: 302,
  description: `Redirect to a presigned storage URL (1 h) for the ${what}`,
  headers: { Location: { description: 'Presigned storage URL' } },
});

/**
 * Throttling is an auth-endpoint concern (phase-02-auth/TD-08); video routes
 * opt out with the documented exemption mechanism.
 */
@ApiTags('videos')
@SkipThrottle()
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Pre-registers the video as a draft with a unique URL and returns presigned URLs to upload every part directly to object storage (S3 multipart). No file bytes go through the API.',
  })
  @ApiResponse({ status: 201, type: InitiatedUploadDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<InitiatedUploadDto> {
    return this.videosService.initiateUpload(user.sub, dto);
  }

  @Get(':id/upload')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the upload session of a video',
    description:
      'Owner-only view of the video status and of the parts already stored, used to poll processing and to resume an interrupted upload.',
  })
  @ApiResponse({ status: 200, type: UploadSessionDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid video id',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: ERROR_SCHEMA,
  })
  async getUploadSession(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<UploadSessionDto> {
    return this.videosService.getUploadSession(user.sub, id);
  }

  @Post(':id/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Re-sign upload part URLs',
    description:
      'Returns fresh presigned PUT URLs for the given part numbers (expired URLs or resume).',
  })
  @ApiResponse({ status: 200, type: SignedPartUrlsDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or part number out of range',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'Upload already completed',
    schema: ERROR_SCHEMA,
  })
  async signUploadParts(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SignUploadPartsDto,
  ): Promise<SignedPartUrlsDto> {
    return this.videosService.signUploadParts(user.sub, id, dto.partNumbers);
  }

  @Post(':id/upload/complete')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete a video upload',
    description:
      'Assembles the uploaded parts in storage, moves the video to processing and enqueues the processing job (duration, metadata and thumbnail). Repeating the call while processing is idempotent.',
  })
  @ApiResponse({ status: 200, type: VideoStatusDto })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, storage rejected the parts (UPLOAD_INCOMPLETE) or file exceeds 10 GiB (FILE_TOO_LARGE)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'Video already processed or failed',
    schema: ERROR_SCHEMA,
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<VideoStatusDto> {
    return this.videosService.completeUpload(user.sub, id, dto.parts);
  }

  @Public()
  @Get(':slug')
  @ApiOperation({
    summary: 'Get a video by its unique URL',
    description:
      'Public metadata of a processed (ready) video: title, duration, technical metadata and channel. Anonymous access allowed.',
  })
  @ApiResponse({ status: 200, type: PublicVideoDto })
  @ApiResponse(NOT_FOUND)
  async findBySlug(@Param('slug') slug: string): Promise<PublicVideoDto> {
    return this.videosService.findReadyBySlug(slug);
  }

  @Public()
  @Get(':slug/stream')
  @Redirect(undefined, 302)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to a presigned URL of the original file; the storage answers HTTP Range requests with 206 Partial Content, so playback starts without downloading the whole file.',
  })
  @ApiResponse(REDIRECT('original video (inline)'))
  @ApiResponse(NOT_FOUND)
  async stream(@Param('slug') slug: string): Promise<{ url: string }> {
    return { url: await this.videosService.getStreamUrl(slug) };
  }

  @Public()
  @Get(':slug/download')
  @Redirect(undefined, 302)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a presigned URL that forces a download (Content-Disposition: attachment) with the original file name.',
  })
  @ApiResponse(REDIRECT('original video (attachment)'))
  @ApiResponse(NOT_FOUND)
  async download(@Param('slug') slug: string): Promise<{ url: string }> {
    return { url: await this.videosService.getDownloadUrl(slug) };
  }

  @Public()
  @Get(':slug/thumbnail')
  @Redirect(undefined, 302)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Get the video thumbnail',
    description:
      'Redirects to a presigned URL of the JPEG thumbnail generated by the video worker.',
  })
  @ApiResponse(REDIRECT('JPEG thumbnail'))
  @ApiResponse(NOT_FOUND)
  async thumbnail(@Param('slug') slug: string): Promise<{ url: string }> {
    return { url: await this.videosService.getThumbnailUrl(slug) };
  }
}
