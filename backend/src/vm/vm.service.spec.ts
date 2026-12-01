import { CredentialsService } from '../credentials/credentials.service';
import { VmSourceStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { VmService } from './vm.service';

type VmRequestResult<T> = {
  statusCode: number;
  data: T | null;
};

type VmServiceInternals = {
  requestJson<T>(url: URL): Promise<VmRequestResult<T>>;
};

describe('VmService vCenter mock adapter', () => {
  let service: VmService;
  const originalMockFlag = process.env.VCENTER_MOCK_ENABLED;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    service = new VmService({} as PrismaService, {} as CredentialsService);
    delete process.env.VCENTER_MOCK_ENABLED;
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    if (originalMockFlag === undefined) {
      delete process.env.VCENTER_MOCK_ENABLED;
    } else {
      process.env.VCENTER_MOCK_ENABLED = originalMockFlag;
    }

    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('uses sample responses only when explicitly enabled', async () => {
    process.env.VCENTER_MOCK_ENABLED = 'true';
    const requestJson = <T>(url: URL) =>
      (service as unknown as VmServiceInternals).requestJson<T>(url);

    const response = await requestJson<{ value: string }>(
      new URL('https://infrapilot.local/api/session'),
    );

    expect(response.statusCode).toBe(200);
    expect(response.data).toEqual({ value: 'mock-session-id-12345' });
  });

  it('rejects mock responses in production even when the flag is enabled', async () => {
    process.env.VCENTER_MOCK_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    const requestJson = <T>(url: URL) =>
      (service as unknown as VmServiceInternals).requestJson<T>(url);

    await expect(
      requestJson<{ value: string }>(
        new URL('https://infrapilot.local/api/session'),
      ),
    ).rejects.toThrow('Mock vCenter responses are disabled in production');
  });
});

describe('VmService sync-all result accounting', () => {
  it('does not report a discarded stale sync as a successful source sync', async () => {
    const prisma = {
      vmVCenterSource: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'source-1',
            name: 'vcenter-prod',
            status: VmSourceStatus.HEALTHY,
          },
        ]),
      },
    } as unknown as PrismaService;
    const service = new VmService(prisma, {} as CredentialsService);
    const internals = service as unknown as {
      syncSourceData(
        sourceId: string,
        userId?: string,
      ): Promise<{
        success: boolean;
        stale?: boolean;
        message: string;
        discoveredCount: number;
        outcomes?: {
          new: number;
          changed: number;
          unchanged: number;
          missing: number;
          returned: number;
          incompleteDetails: number;
        };
      }>;
    };
    jest.spyOn(internals, 'syncSourceData').mockResolvedValue({
      success: false,
      stale: true,
      message: 'A newer sync replaced this result.',
      discoveredCount: 0,
      outcomes: {
        new: 0,
        changed: 0,
        unchanged: 0,
        missing: 0,
        returned: 0,
        incompleteDetails: 0,
      },
    });

    await expect(service.syncAllSources('user-1')).resolves.toEqual({
      success: false,
      message: 'Synced 0 sources, 0 failed, 1 stale result discarded.',
      successCount: 0,
      failedCount: 0,
      staleCount: 1,
      sourceResults: [
        {
          sourceId: 'source-1',
          sourceName: 'vcenter-prod',
          success: false,
          message: 'A newer sync replaced this result.',
          outcomes: {
            new: 0,
            changed: 0,
            unchanged: 0,
            missing: 0,
            returned: 0,
            incompleteDetails: 0,
          },
        },
      ],
    });
  });
});
