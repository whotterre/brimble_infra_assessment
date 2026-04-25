import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { MultipartFile } from '@fastify/multipart';
import type { FastifyRequest } from 'fastify';

import type { ParsedDeploymentMultipartInput } from '../../dto/depl.dto.js';
import { AppError } from '../../errors/app.error.js';

const uploadDir = join(tmpdir(), 'brimble_uploads');

const isZipFile = (part: MultipartFile) => {
  const filename = part.filename?.toLowerCase() ?? '';
  const mime = part.mimetype?.toLowerCase() ?? '';

  return (
    filename.endsWith('.zip') ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed'
  );
};

const persistZipFile = async (part: MultipartFile) => {
  if (!isZipFile(part)) {
    throw new AppError('sourceZip must be a .zip file.', 400);
  }

  const zipBuffer = await part.toBuffer();
  if (!zipBuffer.length) {
    throw new AppError('sourceZip cannot be empty.', 400);
  }

  await mkdir(uploadDir, { recursive: true });
  const filename = `${Date.now()}-${randomUUID()}.zip`;
  const filepath = join(uploadDir, filename);
  await writeFile(filepath, zipBuffer);

  return filepath;
};

export const parseDeploymentMultipartInput = async (
  request: FastifyRequest,
): Promise<ParsedDeploymentMultipartInput> => {
  if (!request.isMultipart()) {
    throw new AppError('Content-Type must be multipart/form-data.', 400);
  }

  const parsed: ParsedDeploymentMultipartInput = {};

  for await (const part of request.parts()) {
    if (part.type === 'field') {
      const value = String(part.value ?? '').trim();

      if (part.fieldname === 'name') {
        parsed.name = value;
      }

      if (part.fieldname === 'sourceType') {
        parsed.sourceType = value;
      }

      if (part.fieldname === 'sourceUrl') {
        parsed.sourceUrl = value;
      }

      continue;
    }

    if (part.type === 'file' && part.fieldname === 'sourceZip') {
      if (parsed.sourceZipPath) {
        throw new AppError('Only one sourceZip file is allowed.', 400);
      }

      parsed.sourceZipFilename = part.filename;
      parsed.sourceZipPath = await persistZipFile(part);
      continue;
    }

    await part.toBuffer();
  }

  return parsed;
};
