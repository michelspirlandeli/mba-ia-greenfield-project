import { registerAs } from '@nestjs/config';

/**
 * S3-compatible object storage (phase-03-videos/TD-03, TD-10).
 * `endpoint` is used for server-side calls (Compose service name);
 * `publicEndpoint` only signs URLs handed to clients (browser-reachable host).
 */
export default registerAs('storage', () => ({
  endpoint: process.env.S3_ENDPOINT ?? 'http://minio:9000',
  publicEndpoint: process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9000',
  region: process.env.S3_REGION ?? 'us-east-1',
  accessKey: process.env.S3_ACCESS_KEY ?? '',
  secretKey: process.env.S3_SECRET_KEY ?? '',
  bucket: process.env.S3_BUCKET ?? 'streamtube',
}));
