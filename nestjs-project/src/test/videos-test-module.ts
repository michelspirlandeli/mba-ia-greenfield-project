import { ConfigModule, type ConfigType } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { buildBullRootOptions } from '../queue/bull-root.factory';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { createTestDataSource } from './create-test-data-source';

export const VIDEO_TEST_ENTITIES = [
  User,
  Channel,
  RefreshToken,
  VerificationToken,
  Video,
];

/**
 * Global infrastructure shared by video integration tests: config, real
 * Postgres (`db`), real Redis with the test queue prefix.
 */
export function videoTestInfrastructure() {
  return [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [storageConfig, queueConfig],
    }),
    TypeOrmModule.forRoot(createTestDataSource(VIDEO_TEST_ENTITIES).options),
    BullModule.forRootAsync({
      inject: [queueConfig.KEY],
      useFactory: (cfg: ConfigType<typeof queueConfig>) =>
        buildBullRootOptions(cfg),
    }),
  ];
}
