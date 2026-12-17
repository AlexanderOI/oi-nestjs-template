import { Logger } from '@nestjs/common';
import type { StorageDisk } from '@nestjs/storage';

const logger = new Logger('Storage');

/**
 * The upload is stored before the handler runs: when what the handler does
 * with it fails (validation, a 404, a transaction), the file is deleted so it
 * is not left behind, and the error goes on.
 */
export async function discardOnError<T>(
  disk: StorageDisk,
  key: string,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    await disk.delete(key).catch((cleanup: unknown) => {
      logger.error('Could not delete a discarded upload', { key, cleanup });
    });

    throw error;
  }
}
