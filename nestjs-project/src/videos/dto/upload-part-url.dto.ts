import { ApiProperty } from '@nestjs/swagger';

export class UploadPartUrlDto {
  @ApiProperty({ example: 1 })
  partNumber: number;

  @ApiProperty({
    description:
      'Presigned PUT URL — upload the part bytes directly to storage',
  })
  url: string;
}

export class SignedPartUrlsDto {
  @ApiProperty({ type: [UploadPartUrlDto] })
  parts: UploadPartUrlDto[];

  @ApiProperty({ example: 3600, description: 'URL lifetime in seconds' })
  expiresIn: number;
}
