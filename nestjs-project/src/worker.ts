import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { VIDEO_PROCESSING_QUEUE } from './video-processing/video-processing.constants';
import { VideoWorkerModule } from './video-worker/video-worker.module';

/** Entry point of the video worker process (phase-03-videos/TD-04). */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(VideoWorkerModule);
  app.enableShutdownHooks();
  Logger.log(
    `Video worker started — consuming queue "${VIDEO_PROCESSING_QUEUE}"`,
    'VideoWorker',
  );
}
void bootstrap();
