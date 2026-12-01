import { AssetStatus, DatabaseStatus } from '../generated/prisma/client';
import {
  assertLifecycleWriteAllowed,
  getRestoreStatus,
} from './lifecycle-policy';

describe('lifecycle write policy', () => {
  it('allows metadata edits and operational status transitions on active records', () => {
    expect(() =>
      assertLifecycleWriteAllowed(
        'Asset',
        AssetStatus.ACTIVE,
        AssetStatus.ARCHIVED,
        AssetStatus.MAINTENANCE,
      ),
    ).not.toThrow();
  });

  it('requires the dedicated restore action before editing an archived record', () => {
    expect(() =>
      assertLifecycleWriteAllowed(
        'Database',
        DatabaseStatus.ARCHIVED,
        DatabaseStatus.ARCHIVED,
      ),
    ).toThrow('Archived Database records are read-only until restored.');
  });

  it('requires the dedicated archive action to enter the archived state', () => {
    expect(() =>
      assertLifecycleWriteAllowed(
        'Asset',
        AssetStatus.ACTIVE,
        AssetStatus.ARCHIVED,
        AssetStatus.ARCHIVED,
      ),
    ).toThrow('Use the dedicated Asset archive action.');
  });

  it('restores an Asset to its status before archive and safely defaults legacy rows', () => {
    expect(
      getRestoreStatus(
        AssetStatus.MAINTENANCE,
        AssetStatus.ARCHIVED,
        AssetStatus.ACTIVE,
      ),
    ).toBe(AssetStatus.MAINTENANCE);
    expect(
      getRestoreStatus(null, AssetStatus.ARCHIVED, AssetStatus.ACTIVE),
    ).toBe(AssetStatus.ACTIVE);
  });
});
