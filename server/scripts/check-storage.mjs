import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { loadConfig } from '../dist/config.js';

const config = loadConfig();
const client = new S3Client({
  endpoint: config.S3_ENDPOINT, region: config.S3_REGION,
  forcePathStyle: config.S3_FORCE_PATH_STYLE === 'true',
  credentials: { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY },
});
const key = `_checks/${randomUUID()}.jpg`;
const image = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#183d35' } }).jpeg().toBuffer();
let written = false;
try {
  await client.send(new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: image, ContentType: 'image/jpeg' }));
  written = true;
  const response = await client.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
  const restored = Buffer.from(await response.Body.transformToByteArray());
  if (!restored.equals(image)) throw new Error('A imagem recebida difere da enviada.');
  console.log('Bucket privado: gravação e leitura verificadas.');
} finally {
  if (written) {
    await client.send(new DeleteObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
    console.log('Imagem sintética de verificação removida.');
  }
}
