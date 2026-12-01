import { BadRequestException, ConflictException } from '@nestjs/common';

export function assertLifecycleWriteAllowed<T extends string>(
  entityName: string,
  currentStatus: T,
  archivedStatus: T,
  requestedStatus?: T,
) {
  if (currentStatus === archivedStatus) {
    throw new ConflictException(
      `Archived ${entityName} records are read-only until restored.`,
    );
  }

  if (requestedStatus === archivedStatus) {
    throw new BadRequestException(
      `Use the dedicated ${entityName} archive action.`,
    );
  }
}

export function getRestoreStatus<T extends string>(
  statusBeforeArchive: T | null | undefined,
  archivedStatus: T,
  fallbackStatus: T,
) {
  return statusBeforeArchive && statusBeforeArchive !== archivedStatus
    ? statusBeforeArchive
    : fallbackStatus;
}
