type ExportHttpResponse = {
  status?: number;
  data?: unknown;
};

function getResponse(error: unknown): ExportHttpResponse | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) {
    return undefined;
  }

  const response = error.response;
  if (typeof response !== 'object' || response === null) return undefined;
  return response as ExportHttpResponse;
}

async function readApiMessage(data: unknown): Promise<string | undefined> {
  let payload = data;

  if (typeof Blob !== 'undefined' && payload instanceof Blob) {
    try {
      payload = await payload.text();
    } catch {
      return undefined;
    }
  }

  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload) as unknown;
    } catch {
      return undefined;
    }
  }

  if (typeof payload !== 'object' || payload === null || !('message' in payload)) {
    return undefined;
  }

  const message = payload.message;
  if (typeof message === 'string' && message.trim()) return message;
  if (Array.isArray(message)) {
    const messages = message.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0,
    );
    if (messages.length > 0) return messages.join(', ');
  }

  return undefined;
}

export async function getInventoryExportErrorMessage(
  error: unknown,
): Promise<string> {
  const response = getResponse(error);

  if (response?.status === 409) {
    return 'Another inventory export is already running. Wait for it to finish, then retry.';
  }
  if (response?.status === 401) {
    return 'Your session expired. Sign in again, then retry the export.';
  }
  if (response?.status === 403) {
    return 'An active Admin account is required to export inventory.';
  }
  if (response?.status === 413) {
    return (
      (await readApiMessage(response.data)) ??
      'This inventory exceeds the 2,500-record on-demand export limit. Contact your SysOps administrator about a larger export.'
    );
  }

  return 'Export failed. Check your connection and try again.';
}
