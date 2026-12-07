import { Test } from '@nestjs/testing';
import { VideoProcessingConsumer } from './video-processing.consumer';
import { VideoProcessingService } from './video-processing.service';
import { VideoWorkerModule } from './video-worker.module';

describe('VideoWorkerModule', () => {
  it('compiles the worker context with its consumer and processing service', async () => {
    const module = await Test.createTestingModule({
      imports: [VideoWorkerModule],
    }).compile();

    expect(module.get(VideoProcessingConsumer)).toBeInstanceOf(
      VideoProcessingConsumer,
    );
    expect(module.get(VideoProcessingService)).toBeInstanceOf(
      VideoProcessingService,
    );
    await module.close();
  });
});
