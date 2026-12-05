import { registerAs } from '@nestjs/config';

/** BullMQ / Redis connection (phase-03-videos/TD-01, TD-10). */
export default registerAs('queue', () => ({
  redisHost: process.env.REDIS_HOST ?? 'redis',
  redisPort: parseInt(process.env.REDIS_PORT ?? '6379', 10),
  prefix: process.env.QUEUE_PREFIX ?? 'streamtube',
}));
