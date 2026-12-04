import { Request } from 'express';
import { Upload } from '@aws-sdk/lib-storage';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import path from 'path';
import crypto from 'crypto';

import AppError from '../errors/AppError';
import httpStatus from 'http-status';
import s3Client from '../utils/s3';
import config from '../config';
import { ALLOWED_UPLOAD_TYPES } from './multer';

const uploadImage = async (
  req: Request,
  file?: Express.Multer.File,
): Promise<string> => {
  const target = file ?? req.file;

  if (!target) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Please upload a file');
  }

  // The stored extension comes from the (allowed) file type, never from the client's file name,
  // and a random ID keeps names unguessable and collision-free.
  const fileExtension = ALLOWED_UPLOAD_TYPES[String(target.mimetype).toLowerCase()];
  if (!fileExtension) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Only images and PDFs are allowed!');
  }
  const fileName = `educology/${Date.now()}-${crypto.randomUUID()}${fileExtension}`;

  try {
    const upload = new Upload({
      client: s3Client,
      params: {
        Bucket: config.aws_s3_bucket_name as string,
        Key: fileName,
        Body: target.buffer,
        ContentType: target.mimetype,
        // Optional: add this if your bucket supports ACLs and you want it public
        // ACL: 'public-read',
      },
    });

    await upload.done();

    // Construct the public S3 URL
    return `https://${config.aws_s3_bucket_name}.s3.${config.aws_s3_region}.amazonaws.com/${fileName}`;
  } catch (error: any) {
    console.error('❌ S3 Upload Error:', {
      message: error?.message,
      code: error?.Code || error?.code,
      statusCode: error?.$metadata?.httpStatusCode,
      bucket: config.aws_s3_bucket_name,
      region: config.aws_s3_region,
    });
    throw new AppError(
      httpStatus.INTERNAL_SERVER_ERROR,
      'AWS S3 Upload Failed',
    );
  }
};

/**
 * Deletes an object this server uploaded (by its public URL). Used to clean up after a
 * request fails once its file is already in S3. Never throws: cleanup must not hide the
 * request's real error.
 */
export const deleteUploadedFile = async (url?: string | null): Promise<void> => {
  if (!url || typeof url !== 'string') return;
  const prefix = `https://${config.aws_s3_bucket_name}.s3.${config.aws_s3_region}.amazonaws.com/`;
  if (!url.startsWith(prefix)) return;
  const key = decodeURIComponent(url.slice(prefix.length));
  if (!key.startsWith('educology/')) return;
  try {
    await s3Client.send(
      new DeleteObjectCommand({ Bucket: config.aws_s3_bucket_name as string, Key: key }),
    );
  } catch (error: any) {
    console.error('S3 cleanup failed:', error?.message ?? error);
  }
};

export default uploadImage;