import type { ConfigType } from '@nestjs/config';
import type { QueueOptions } from 'bullmq';
import queueConfig from '../config/queue.config';

/**
 * Shared BullMQ root options for the API and the video worker, so the Redis
 * connection is defined in one place (phase-03-videos/TD-01, TD-10).
 */
export function buildBullRootOptions(
  cfg: ConfigType<typeof queueConfig>,
): QueueOptions {
  return {
    connection: { host: cfg.redisHost, port: cfg.redisPort },
    prefix: cfg.prefix,
  };
}
