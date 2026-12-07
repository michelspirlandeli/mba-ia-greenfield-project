import { Test } from '@nestjs/testing';
import { videoTestInfrastructure } from '../test/videos-test-module';
import { VideosController } from './videos.controller';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

describe('VideosModule', () => {
  it('compiles with its repository, channels, storage and queue dependencies', async () => {
    const module = await Test.createTestingModule({
      imports: [...videoTestInfrastructure(), VideosModule],
    }).compile();

    expect(module.get(VideosService)).toBeInstanceOf(VideosService);
    expect(module.get(VideosController)).toBeInstanceOf(VideosController);
    await module.close();
  });
});
