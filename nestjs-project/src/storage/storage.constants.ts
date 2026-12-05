/** Lifetime of every presigned URL handed out (phase-03-videos/TD-09). */
export const PRESIGNED_URL_EXPIRES_IN = 3600;

/** Client for server-side calls — `S3_ENDPOINT` (Compose service name). */
export const S3_INTERNAL_CLIENT = Symbol('S3_INTERNAL_CLIENT');

/** Client used only to sign URLs for clients — `S3_PUBLIC_ENDPOINT`. */
export const S3_PUBLIC_CLIENT = Symbol('S3_PUBLIC_CLIENT');

/** S3 error names that mean "the client sent bad/missing parts". */
export const S3_UPLOAD_REJECTION_ERRORS = [
  'InvalidPart',
  'InvalidPartOrder',
  'NoSuchUpload',
  'EntityTooSmall',
] as const;
