import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import appConfig from '../config/app.config';
import authConfig from '../config/auth.config';
import databaseConfig from '../config/database.config';
import { envValidationSchema } from '../config/env.validation';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { buildTypeOrmOptions } from '../database/typeorm-options.factory';
import { buildBullRootOptions } from '../queue/bull-root.factory';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { VIDEO_PROCESSING_QUEUE } from '../video-processing/video-processing.constants';
import { VideosModule } from '../videos/videos.module';
import { MediaService } from './media/media.service';
import { VideoProcessingConsumer } from './video-processing.consumer';
import { VideoProcessingService } from './video-processing.service';

/**
 * Root module of the video worker process (`src/worker.ts`, Compose service
 * `video-worker`) — no HTTP server, only the `video-processing` consumer
 * (phase-03-videos/TD-04).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, authConfig, databaseConfig, storageConfig, queueConfig],
      validationSchema: envValidationSchema,
      validationOptions: { allowUnknown: true, abortEarly: false },
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [databaseConfig.KEY],
      useFactory: (dbConfig: ConfigType<typeof databaseConfig>) =>
        buildTypeOrmOptions(dbConfig),
    }),
    BullModule.forRootAsync({
      inject: [queueConfig.KEY],
      useFactory: (cfg: ConfigType<typeof queueConfig>) =>
        buildBullRootOptions(cfg),
    }),
    BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
    VideosModule,
    StorageModule,
    // Registers the User entity required by the Channel ↔ User relation.
    UsersModule,
  ],
  providers: [MediaService, VideoProcessingService, VideoProcessingConsumer],
})
export class VideoWorkerModule {}
