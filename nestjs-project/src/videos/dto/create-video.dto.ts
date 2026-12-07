import { Transform } from 'class-transformer';
import { IsInt, IsString, Length, Matches, Max, Min } from 'class-validator';
import { MAX_VIDEO_SIZE } from '../videos.constants';

export class CreateVideoDto {
  /** Video title shown on the watch page. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  title: string;

  /** Original file name, used as the download name. */
  @IsString()
  @Length(1, 255)
  fileName: string;

  /** File size in bytes — at most 10 GiB (10737418240). */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE)
  fileSize: number;

  /** MIME type of the file; must be a `video/*` type. */
  @IsString()
  @Matches(/^video\/[\w.+-]+$/, {
    message: 'contentType must be a video/* MIME type',
  })
  contentType: string;
}
