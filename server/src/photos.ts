import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Config } from './config.js';

export interface PhotoStore {
  put(key: string, photo: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete?(key: string): Promise<void>;
}
export class S3Photos implements PhotoStore {
  private readonly client: S3Client;
  private readonly bucket: string;
  constructor(config: Config) {
    this.bucket = config.S3_BUCKET;
    this.client = new S3Client({
      endpoint: config.S3_ENDPOINT, region: config.S3_REGION,
      forcePathStyle: config.S3_FORCE_PATH_STYLE === 'true',
      credentials: { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY },
    });
  }
  async put(key: string, photo: Buffer) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: photo, ContentType: 'image/jpeg', CacheControl: 'private, no-store' }));
  }
  async get(key: string) {
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!response.Body) throw new Error('Foto ausente no armazenamento.');
    return Buffer.from(await response.Body.transformToByteArray());
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
