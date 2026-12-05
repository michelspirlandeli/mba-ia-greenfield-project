import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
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
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { InitiatedUploadDto } from './dto/initiated-upload.dto';
import { SignUploadPartsDto } from './dto/sign-upload-parts.dto';
import { SignedPartUrlsDto } from './dto/upload-part-url.dto';
import { UploadSessionDto } from './dto/upload-session.dto';
import { VideoStatusDto } from './dto/video-status.dto';
import { VideosService } from './videos.service';

const ERROR_SCHEMA = { $ref: getSchemaPath(ApiErrorEnvelope) };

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
}
