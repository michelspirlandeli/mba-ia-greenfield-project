import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../videos.constants';

export class UploadedPartDto {
  @ApiProperty({ example: 1 })
  partNumber: number;

  @ApiProperty({ example: '"5d41402abc4b2a76b9719d911017c592"' })
  etag: string;

  @ApiProperty({ example: 104857600 })
  size: number;
}

export class UploadSessionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  slug: string;

  @ApiProperty({ enum: Object.values(VideoStatus) })
  status: VideoStatus;

  @ApiProperty({ example: 104857600 })
  partSize: number;

  @ApiProperty({ example: 103 })
  partCount: number;

  @ApiProperty({
    type: [UploadedPartDto],
    description: 'Parts already stored; empty unless status is draft',
  })
  uploadedParts: UploadedPartDto[];

  @ApiProperty({ type: String, nullable: true })
  failureReason: string | null;
}
