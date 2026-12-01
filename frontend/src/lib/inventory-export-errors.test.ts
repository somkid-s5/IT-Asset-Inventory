import assert from 'node:assert/strict';
import test from 'node:test';
import { getInventoryExportErrorMessage } from './inventory-export-errors';

test('explains when another inventory export is still running', async () => {
  assert.equal(
    await getInventoryExportErrorMessage({ response: { status: 409 } }),
    'Another inventory export is already running. Wait for it to finish, then retry.',
  );
});

test('reads the actionable size limit from a Blob error response', async () => {
  const message =
    'This inventory has 2,501 exportable records, above the 2,500-record on-demand limit. Contact your SysOps administrator about a larger export.';
  const data = new Blob([JSON.stringify({ message })], {
    type: 'application/json',
  });

  assert.equal(
    await getInventoryExportErrorMessage({ response: { status: 413, data } }),
    message,
  );
});

test('keeps permission and connection errors actionable without showing server internals', async () => {
  assert.equal(
    await getInventoryExportErrorMessage({ response: { status: 401 } }),
    'Your session expired. Sign in again, then retry the export.',
  );
  assert.equal(
    await getInventoryExportErrorMessage({ response: { status: 403 } }),
    'An active Admin account is required to export inventory.',
  );
  assert.equal(
    await getInventoryExportErrorMessage({
      response: {
        status: 500,
        data: new Blob(['stack trace secret'], { type: 'text/plain' }),
      },
    }),
    'Export failed. Check your connection and try again.',
  );
});
