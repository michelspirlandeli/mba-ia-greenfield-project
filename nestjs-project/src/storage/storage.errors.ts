/**
 * The storage refused to assemble a multipart upload from the given parts
 * (missing part, wrong ETag, unknown upload id, part too small).
 * Infrastructure-level error — the videos domain maps it to UPLOAD_INCOMPLETE.
 */
export class StorageUploadRejectedError extends Error {
  constructor(public readonly reason: string) {
    super(`Storage rejected the multipart upload: ${reason}`);
    this.name = 'StorageUploadRejectedError';
  }
}
