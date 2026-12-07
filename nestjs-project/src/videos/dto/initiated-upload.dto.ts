import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../videos.constants';
import { UploadPartUrlDto } from './upload-part-url.dto';

export class InitiatedUploadDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ', description: 'Unique public URL id' })
  slug: string;

  @ApiProperty({ enum: [VideoStatus.DRAFT], example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ example: 104857600, description: 'Bytes per part' })
  partSize: number;

  @ApiProperty({ example: 103 })
  partCount: number;

  @ApiProperty({ type: [UploadPartUrlDto] })
  parts: UploadPartUrlDto[];

  @ApiProperty({ example: 3600, description: 'URL lifetime in seconds' })
  expiresIn: number;
}
