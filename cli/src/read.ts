import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

// A scanner safety limit that bounds memory and parse time on hostile files. It is not a platform limit.
export const maxFileBytes = 4 * 1024 * 1024;

export class FileTooLargeError extends Error {
  constructor(readonly path: string) {
    super(`${path} is over the scan size limit`);
  }
}

export function readText(path: string, limit = maxFileBytes): string {
  const fd = openSync(path, 'r');
  try {
    if (fstatSync(fd).size > limit) throw new FileTooLargeError(path);
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(64 * 1024);
      const length = readSync(fd, chunk, 0, chunk.length, null);
      if (length === 0) break;
      total += length;
      if (total > limit) throw new FileTooLargeError(path);
      chunks.push(chunk.subarray(0, length));
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    closeSync(fd);
  }
}
