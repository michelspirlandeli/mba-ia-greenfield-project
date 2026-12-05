import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../videos.constants';

export class PublicVideoMetadataDto {
  @ApiProperty({ type: Number, nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ type: String, nullable: true, example: 'h264' })
  videoCodec: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audioCodec: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 4500000 })
  bitRate: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 29.97 })
  frameRate: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'mov,mp4,m4a,3gp,3g2,mj2',
  })
  formatName: string | null;
}

export class PublicVideoChannelDto {
  @ApiProperty({ example: 'john' })
  nickname: string;

  @ApiProperty({ example: 'john' })
  name: string;
}

export class PublicVideoDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ', description: 'Unique public URL id' })
  slug: string;

  @ApiProperty({ example: 'My trip' })
  title: string;

  @ApiProperty({ enum: [VideoStatus.READY], example: VideoStatus.READY })
  status: VideoStatus;

  @ApiProperty({ type: Number, nullable: true, example: 212.5 })
  durationSeconds: number | null;

  @ApiProperty({ example: 52428800 })
  sizeBytes: number;

  @ApiProperty({ example: 'video/mp4' })
  contentType: string;

  @ApiProperty({ type: PublicVideoMetadataDto, nullable: true })
  metadata: PublicVideoMetadataDto | null;

  @ApiProperty({ type: PublicVideoChannelDto })
  channel: PublicVideoChannelDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}
