import { Test } from '@nestjs/testing';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.constants';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessingProducer } from './video-processing.producer';

describe('VideoProcessingModule', () => {
  it('compiles and provides the producer bound to the video-processing queue', async () => {
    const module = await Test.createTestingModule({
      imports: [
        BullModule.forRoot({ connection: { host: 'redis', port: 6379 } }),
        VideoProcessingModule,
      ],
    })
      // DI wiring only — no Redis connection in a unit test.
      .overrideProvider(getQueueToken(VIDEO_PROCESSING_QUEUE))
      .useValue({ add: jest.fn() })
      .compile();

    expect(module.get(VideoProcessingProducer)).toBeInstanceOf(
      VideoProcessingProducer,
    );
    await module.close();
  });
});
