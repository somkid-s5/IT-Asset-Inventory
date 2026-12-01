import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as http from 'node:http';
import * as https from 'node:https';
import {
  Prisma,
  ApplicationStatus,
  VmVCenterSource,
  VmCriticality,
  VmDiscoveryState,
  VmEnvironment,
  VmLifecycleState,
  VmPowerState,
  VmSyncOutcome,
  AuditAction,
  VmSourceStatus,
} from '../generated/prisma/client';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  evaluateVmDiscoveryCompleteness,
  evaluateVmInventoryCompleteness,
} from '../data-quality/completeness';
import { SaveVmDraftDto } from './dto/save-vm-draft.dto';
import { SaveVmSourceDto } from './dto/save-vm-source.dto';
import { TestVmSourceConnectionDto } from './dto/test-vm-source-connection.dto';

type VmSourceWithCounts = Prisma.VmVCenterSourceGetPayload<{
  include: {
    _count: {
      select: {
        discoveries: {
          where: {
            state: { not: 'ARCHIVED' };
            inventory: { is: null };
          };
        };
        inventories: {
          where: { lifecycleState: { not: 'ARCHIVED' } };
        };
      };
    };
  };
}>;

const VM_INVENTORY_INCLUDE = {
  source: true,
  discovery: { select: { missingFields: true } },
  guestAccounts: true,
  componentLinks: {
    include: {
      component: {
        include: {
          environment: {
            include: { application: { select: { id: true, name: true } } },
          },
        },
      },
    },
  },
  hostedDatabases: {
    take: 25,
    orderBy: { name: 'asc' as const },
    select: {
      id: true,
      name: true,
      engine: true,
      environment: true,
      status: true,
    },
  },
  _count: { select: { hostedDatabases: true } },
  documentLinks: {
    include: {
      document: { select: { id: true, title: true, updatedAt: true } },
    },
  },
};

const VCENTER_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const VCENTER_TOTAL_DEADLINE_MS = 30_000;

class VcenterSyncPersistenceError extends Error {
  constructor(cause: unknown) {
    super(
      'The vCenter snapshot could not be committed; the previous inventory was kept.',
      { cause },
    );
    this.name = 'VcenterSyncPersistenceError';
  }
}

type VmInventoryWithRelations = Prisma.VmInventoryGetPayload<{
  include: typeof VM_INVENTORY_INCLUDE;
}>;

const VM_INVENTORY_LIST_SELECT = {
  id: true,
  name: true,
  systemName: true,
  moid: true,
  environment: true,
  cluster: true,
  clusterResolution: true,
  host: true,
  hostResolution: true,
  computerName: true,
  guestOs: true,
  primaryIp: true,
  cpuCores: true,
  memoryGb: true,
  storageGb: true,
  disks: true,
  networkLabel: true,
  powerState: true,
  lifecycleState: true,
  discoveryState: true,
  syncOutcome: true,
  syncState: true,
  owner: true,
  businessUnit: true,
  slaTier: true,
  serviceRole: true,
  criticality: true,
  description: true,
  tags: true,
  lastSyncAt: true,
  syncedFields: true,
  source: { select: { id: true, name: true, version: true } },
  discovery: { select: { missingFields: true } },
  _count: { select: { guestAccounts: true, componentLinks: true } },
  updatedAt: true,
} satisfies Prisma.VmInventorySelect;

type VmInventoryListRecord = Prisma.VmInventoryGetPayload<{
  select: typeof VM_INVENTORY_LIST_SELECT;
}>;

const VM_DISCOVERY_LIST_SELECT = {
  id: true,
  name: true,
  systemName: true,
  moid: true,
  cluster: true,
  clusterResolution: true,
  host: true,
  hostResolution: true,
  computerName: true,
  guestOs: true,
  primaryIp: true,
  cpuCores: true,
  memoryGb: true,
  storageGb: true,
  disks: true,
  networkLabel: true,
  powerState: true,
  state: true,
  syncOutcome: true,
  completeness: true,
  missingFields: true,
  lastSeenAt: true,
  tags: true,
  owner: true,
  environment: true,
  businessUnit: true,
  slaTier: true,
  serviceRole: true,
  criticality: true,
  description: true,
  notes: true,
  suggestedOwner: true,
  suggestedEnvironment: true,
  suggestedServiceRole: true,
  suggestedCriticality: true,
  source: { select: { id: true, name: true, version: true } },
  _count: { select: { guestAccounts: true } },
  updatedAt: true,
} satisfies Prisma.VmDiscoverySelect;

type VmDiscoveryListRecord = Prisma.VmDiscoveryGetPayload<{
  select: typeof VM_DISCOVERY_LIST_SELECT;
}>;

type VmListFilters = {
  q?: string;
  view?: string;
  lifecycle?: string;
  state?: string;
  environment?: string;
  sourceId?: string;
  includeArchived?: boolean;
  sortBy?: string;
  sortDir?: string;
};

type VmViewCounts = {
  active: number;
  pending: number;
  orphaned: number;
  archived: number;
};

const MAX_VM_LIST_LIMIT = 200;

type VmDiscoveryWithRelations = Prisma.VmDiscoveryGetPayload<{
  include: {
    source: true;
    guestAccounts: true;
  };
}>;

type VmDisk = {
  label: string;
  sizeGb: number;
  datastore?: string;
};

type VcenterApiFamily = 'api' | 'rest';

type VcenterConnectionResult = {
  success: boolean;
  message: string;
  statusCode?: number;
  detail?: string;
  apiFamily?: VcenterApiFamily;
  version?: string;
};

type VcenterSession = {
  apiFamily: VcenterApiFamily;
  baseUrl: URL;
  sessionId: string;
};

type RequestResult<T> = {
  statusCode: number;
  data: T | null;
  rawBody: string;
};

type VcenterVmSummary = {
  vm: string;
  name: string;
  power_state?: string;
  cpu_count?: number;
  memory_size_mib?: number;
};

type VcenterVmRecord = {
  moid: string;
  name: string;
  cluster: string;
  clusterResolution: string;
  host: string;
  hostResolution: string;
  computerName: string | null;
  guestOs: string;
  primaryIp: string;
  cpuCores: number;
  memoryGb: number;
  storageGb: number;
  disks: Prisma.InputJsonValue;
  networkLabel: string;
  powerState: VmPowerState;
  environment: VmEnvironment | undefined;
  criticality: VmCriticality;
  confirmedFields?: string[];
  missingFields?: string[];
};

type VcenterFactUpdate = Partial<
  Pick<
    VcenterVmRecord,
    | 'name'
    | 'cluster'
    | 'clusterResolution'
    | 'host'
    | 'hostResolution'
    | 'computerName'
    | 'guestOs'
    | 'primaryIp'
    | 'cpuCores'
    | 'memoryGb'
    | 'storageGb'
    | 'disks'
    | 'networkLabel'
    | 'powerState'
  >
>;

type VmSyncOutcomes = {
  new: number;
  changed: number;
  unchanged: number;
  missing: number;
  returned: number;
  incompleteDetails: number;
};

const EMPTY_VM_SYNC_OUTCOMES: VmSyncOutcomes = {
  new: 0,
  changed: 0,
  unchanged: 0,
  missing: 0,
  returned: 0,
  incompleteDetails: 0,
};

const VCENTER_FACT_FIELDS = [
  'name',
  'cluster',
  'clusterResolution',
  'host',
  'hostResolution',
  'computerName',
  'guestOs',
  'primaryIp',
  'cpuCores',
  'memoryGb',
  'storageGb',
  'disks',
  'networkLabel',
  'powerState',
] as const;

const VM_CURATION_MISSING_FIELDS = new Set([
  'System Name',
  'Environment',
  'Service Role',
  'Service Purpose',
  'Guest Accounts',
]);

type VcenterVmDetail = {
  identity?: { name?: string };
  guest_OS?: string;
  guest_os?: string;
  name?: string;
  power_state?: string;
  cpu?: { count?: number };
  memory?: { size_MiB?: number; size_mib?: number };
  hardware?: {
    version?: string;
    cpu?: { count?: number };
    memory?: { size_MiB?: number; size_mib?: number };
    disks?:
      | Array<{ value?: Record<string, unknown> }>
      | Record<string, Record<string, unknown>>;
    nics?:
      | Array<{ value?: Record<string, unknown> }>
      | Record<string, Record<string, unknown>>;
  };
  disks?:
    | Array<{ value?: Record<string, unknown> }>
    | Record<string, Record<string, unknown>>;
  nics?:
    | Array<{ value?: Record<string, unknown> }>
    | Record<string, Record<string, unknown>>;
  host?: string;
  host_name?: string;
  cluster?: string;
  cluster_name?: string;
};

type VcenterGuestIdentity = {
  host_name?: string;
  ip_address?: string;
  name?: string;
  full_name?: { localized?: string; default_message?: string };
};

type VcenterHostSummary = {
  host: string;
  name: string;
};

type VcenterClusterSummary = {
  cluster: string;
  name: string;
};

type VcenterApplianceVersion = {
  product?: string;
  type?: string;
  version?: string;
  build?: string;
};

const SYNCED_FIELDS = [
  'VM Name',
  'MoID',
  'Power State',
  'Cluster',
  'Host',
  'Guest OS',
  'Primary IP',
  'CPU',
  'Memory',
  'Storage',
  'Network',
  'vCenter Tags',
];

const MANAGED_FIELDS = [
  'System Name',
  'Environment',
  'Service Role',
  'Service Purpose',
  'Custom Notes',
  'Guest Accounts',
  'Tags',
];

@Injectable()
export class VmService {
  private readonly logger = new Logger(VmService.name);
  private readonly syncsInFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly credentialsService: CredentialsService,
  ) {}

  private ensureSeedData() {
    return;
  }

  private toRelativeTime(date: Date | null | undefined) {
    if (!date) {
      return '--';
    }

    const diff = Math.max(0, Date.now() - date.getTime());
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) {
      return 'Just now';
    }
    if (minutes < 60) {
      return `${minutes} min ago`;
    }
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
      return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    }
    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }

  private sanitizeText(value?: string | null) {
    return value?.trim() || null;
  }

  private parseSyncIntervalMinutes(syncInterval?: string | null): number {
    const raw = syncInterval?.trim().toLowerCase();

    if (!raw) {
      return 15;
    }

    if (/^\d+$/.test(raw)) {
      return parseInt(raw, 10);
    }

    const match = raw.match(/^(\d+)\s*(min|mins|minute|minutes|hour|hours)$/);
    if (!match) {
      return 15;
    }

    const amount = Number(match[1]);
    const unit = match[2];

    if (unit.startsWith('hour')) {
      return amount * 60;
    }

    return amount;
  }

  private parseTags(tags?: string) {
    return (tags ?? '')
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);
  }

  private async buildVmGuestAccounts(
    accounts?: SaveVmDraftDto['guestAccounts'],
    target?: { discoveryId?: string; inventoryId?: string },
  ) {
    const activeAccounts = (accounts ?? []).filter((account) =>
      account.username.trim(),
    );
    if (activeAccounts.length === 0) return [];

    const existing = await this.prisma.vmGuestAccount.findMany({
      where: {
        OR: [
          target?.discoveryId ? { discoveryId: target.discoveryId } : null,
          target?.inventoryId ? { inventoryId: target.inventoryId } : null,
        ].filter(Boolean) as Prisma.VmGuestAccountWhereInput[],
      },
    });

    return activeAccounts.map((account) => {
      let encryptedPassword = '';

      if (account.password && account.password.trim() !== '') {
        encryptedPassword = this.credentialsService.encrypt(
          account.password.trim(),
        );
      } else {
        const match = existing.find(
          (ex) =>
            (account.id && ex.id === account.id) ||
            ex.username.toLowerCase() === account.username.trim().toLowerCase(),
        );
        if (match) {
          encryptedPassword = match.encryptedPassword;
        } else {
          encryptedPassword = this.credentialsService.encrypt('');
        }
      }

      return {
        username: account.username.trim(),
        encryptedPassword,
        accessMethod: account.accessMethod.trim(),
        role: account.role.trim(),
        note: this.sanitizeText(account.note),
      };
    });
  }

  private computeCompleteness(input: {
    systemName?: string | null;
    environment?: VmEnvironment | null;
    serviceRole?: string | null;
    description?: string | null;
    guestAccountsCount?: number;
  }) {
    return evaluateVmDiscoveryCompleteness(input);
  }

  private mergeDiscoveryMissingFields(
    qualityMissingFields: string[],
    storedMissingFields: string[] | null | undefined,
  ) {
    const technicalMissingFields = (storedMissingFields ?? []).filter(
      (field) => !VM_CURATION_MISSING_FIELDS.has(field),
    );
    return Array.from(
      new Set([...qualityMissingFields, ...technicalMissingFields]),
    );
  }

  private sourceMissingFields(missingFields: string[] | null | undefined) {
    return (missingFields ?? []).filter(
      (field) => !VM_CURATION_MISSING_FIELDS.has(field),
    );
  }

  private confirmedVcenterFacts(record: VcenterVmRecord): VcenterFactUpdate {
    const confirmedFields = new Set(
      record.confirmedFields ?? [...VCENTER_FACT_FIELDS],
    );
    const facts: VcenterFactUpdate = {};
    for (const field of VCENTER_FACT_FIELDS) {
      if (confirmedFields.has(field)) {
        Object.assign(facts, { [field]: record[field] });
      }
    }
    return facts;
  }

  private determineSyncOutcome(
    existingDiscovery: {
      state?: VmDiscoveryState;
      syncOutcome?: VmSyncOutcome | null;
    } | null,
    existingInventory: {
      lifecycleState?: VmLifecycleState;
      lifecycleStateBeforeMissing?: VmLifecycleState | null;
      syncState?: string;
    } | null,
    record: VcenterVmRecord,
  ): VmSyncOutcome {
    const returned =
      existingDiscovery?.syncOutcome === VmSyncOutcome.MISSING ||
      existingInventory?.lifecycleState ===
        VmLifecycleState.DELETED_IN_VCENTER ||
      existingInventory?.lifecycleStateBeforeMissing != null ||
      existingInventory?.syncState === 'Missing from source';
    if (returned) return VmSyncOutcome.RETURNED;
    if (!existingDiscovery) return VmSyncOutcome.NEW;

    const existing = existingDiscovery as Record<string, unknown>;
    const fields = record.confirmedFields ?? [...VCENTER_FACT_FIELDS];
    const hasChanged = fields.some((field) => {
      const current = existing[field];
      const incoming = record[field as keyof VcenterVmRecord];
      return JSON.stringify(current) !== JSON.stringify(incoming);
    });
    return hasChanged ? VmSyncOutcome.CHANGED : VmSyncOutcome.UNCHANGED;
  }

  private incrementSyncOutcome(
    outcomes: VmSyncOutcomes,
    outcome: VmSyncOutcome,
  ) {
    switch (outcome) {
      case VmSyncOutcome.NEW:
        outcomes.new += 1;
        break;
      case VmSyncOutcome.CHANGED:
        outcomes.changed += 1;
        break;
      case VmSyncOutcome.UNCHANGED:
        outcomes.unchanged += 1;
        break;
      case VmSyncOutcome.MISSING:
        outcomes.missing += 1;
        break;
      case VmSyncOutcome.RETURNED:
        outcomes.returned += 1;
        break;
    }
  }

  private mapSource(source: VmSourceWithCounts) {
    return {
      id: source.id,
      name: source.name,
      version: source.version,
      endpoint: source.endpoint,
      hasCredential: Boolean(source.encryptedPassword),
      vmCount: source._count.discoveries + source._count.inventories,
      status: source.status,
      syncInterval: source.syncInterval,
      lastSyncAt: source.lastSyncAt?.toISOString() ?? null,
      lastSyncError: source.lastSyncError,
      notes: source.notes,
    };
  }

  private mapDiscovery(discovery: VmDiscoveryWithRelations) {
    const quality = evaluateVmDiscoveryCompleteness({
      systemName: discovery.systemName,
      environment: discovery.environment,
      serviceRole: discovery.serviceRole,
      description: discovery.description,
      guestAccountsCount: discovery.guestAccounts.length,
    });

    return {
      id: discovery.id,
      name: discovery.name,
      systemName: discovery.systemName,
      moid: discovery.moid,
      sourceName: discovery.source.name,
      sourceVersion: discovery.source.version,
      cluster: discovery.cluster,
      clusterResolution: discovery.clusterResolution,
      host: discovery.host,
      hostResolution: discovery.hostResolution,
      computerName: discovery.computerName,
      guestOs: discovery.guestOs,
      primaryIp: discovery.primaryIp,
      cpuCores: discovery.cpuCores,
      memoryGb: discovery.memoryGb,
      storageGb: discovery.storageGb,
      disks: (discovery.disks as VmDisk[] | null) ?? [],
      networkLabel: discovery.networkLabel,
      powerState: discovery.powerState,
      state:
        discovery.state === VmDiscoveryState.ARCHIVED
          ? VmDiscoveryState.ARCHIVED
          : discovery.state === VmDiscoveryState.DRIFTED
            ? VmDiscoveryState.DRIFTED
            : quality.state,
      lastSyncOutcome: discovery.syncOutcome,
      completeness: quality.completeness,
      missingFields: Array.from(
        new Set([...quality.missingFields, ...discovery.missingFields]),
      ),
      sourceMissingFields: this.sourceMissingFields(discovery.missingFields),
      quality,
      lastSeen: this.toRelativeTime(discovery.lastSeenAt),
      tags: discovery.tags,
      guestAccountsCount: discovery.guestAccounts.length,
      owner: discovery.owner,
      environment: discovery.environment,
      businessUnit: discovery.businessUnit,
      slaTier: discovery.slaTier,
      serviceRole: discovery.serviceRole,
      criticality: discovery.criticality,
      description: discovery.description,
      notes: discovery.notes ?? '',
      suggestedOwner: discovery.suggestedOwner,
      suggestedEnvironment: discovery.suggestedEnvironment,
      suggestedServiceRole: discovery.suggestedServiceRole,
      suggestedCriticality: discovery.suggestedCriticality,
      guestAccounts: discovery.guestAccounts.map((account) => ({
        id: account.id,
        username: account.username,
        accessMethod: account.accessMethod,
        role: account.role,
        note: account.note,
      })),
    };
  }

  private mapInventory(inventory: VmInventoryWithRelations) {
    const quality = evaluateVmInventoryCompleteness({
      owner: inventory.owner,
      businessUnit: inventory.businessUnit,
      serviceRole: inventory.serviceRole,
      criticality: inventory.criticality,
      componentCount: inventory.componentLinks.length,
      lifecycleState: inventory.lifecycleState,
      syncState: inventory.syncState,
    });

    return {
      id: inventory.id,
      name: inventory.name,
      systemName: inventory.systemName,
      moid: inventory.moid,
      vcenterName: inventory.source?.name ?? '--',
      vcenterVersion: inventory.source?.version ?? '--',
      environment: inventory.environment,
      cluster: inventory.cluster,
      clusterResolution: inventory.clusterResolution,
      host: inventory.host,
      hostResolution: inventory.hostResolution,
      computerName: inventory.computerName,
      guestOs: inventory.guestOs,
      primaryIp: inventory.primaryIp,
      cpuCores: inventory.cpuCores,
      memoryGb: inventory.memoryGb,
      storageGb: inventory.storageGb,
      disks: (inventory.disks as VmDisk[] | null) ?? [],
      networkLabel: inventory.networkLabel,
      powerState: inventory.powerState,
      lifecycleState: inventory.lifecycleState,
      discoveryState: inventory.discoveryState,
      lastSyncOutcome: inventory.syncOutcome,
      sourceMissingFields: this.sourceMissingFields(
        inventory.discovery?.missingFields,
      ),
      syncState: inventory.syncState,
      owner: inventory.owner,
      businessUnit: inventory.businessUnit,
      slaTier: inventory.slaTier,
      serviceRole: inventory.serviceRole,
      criticality: inventory.criticality,
      description: inventory.description,
      tags: inventory.tags,
      lastSyncAt: this.toRelativeTime(inventory.lastSyncAt),
      syncedFields: inventory.syncedFields,
      quality,
      guestAccountsCount: inventory.guestAccounts.length,
      guestAccounts: inventory.guestAccounts.map((account) => ({
        id: account.id,
        username: account.username,
        accessMethod: account.accessMethod,
        role: account.role,
        note: account.note,
      })),
      components: inventory.componentLinks.map((link) => ({
        id: link.component.id,
        name: link.component.name,
        application: link.component.environment.application,
        environment: link.component.environment.name,
        relationType: link.relationType,
        responsibleParty: link.responsibleParty,
      })),
      hostedDatabases: inventory.hostedDatabases,
      hostedDatabasesCount: inventory._count.hostedDatabases,
      documentLinks: inventory.documentLinks.map(({ document }) => document),
      sourceHistory: inventory.source
        ? [
            {
              label: inventory.source.name,
              version: inventory.source.version,
              lastSeen: this.toRelativeTime(inventory.lastSyncAt),
              status: inventory.syncState,
            },
          ]
        : [],
    };
  }

  private mapDiscoveryList(discovery: VmDiscoveryListRecord) {
    const quality = evaluateVmDiscoveryCompleteness({
      systemName: discovery.systemName,
      environment: discovery.environment,
      serviceRole: discovery.serviceRole,
      description: discovery.description,
      guestAccountsCount: discovery._count.guestAccounts,
    });

    return {
      id: discovery.id,
      name: discovery.name,
      systemName: discovery.systemName,
      moid: discovery.moid,
      sourceName: discovery.source.name,
      sourceVersion: discovery.source.version,
      cluster: discovery.cluster,
      clusterResolution: discovery.clusterResolution,
      host: discovery.host,
      hostResolution: discovery.hostResolution,
      computerName: discovery.computerName,
      guestOs: discovery.guestOs,
      primaryIp: discovery.primaryIp,
      cpuCores: discovery.cpuCores,
      memoryGb: discovery.memoryGb,
      storageGb: discovery.storageGb,
      disks: (discovery.disks as VmDisk[] | null) ?? [],
      networkLabel: discovery.networkLabel,
      powerState: discovery.powerState,
      state:
        discovery.state === VmDiscoveryState.ARCHIVED
          ? VmDiscoveryState.ARCHIVED
          : discovery.state === VmDiscoveryState.DRIFTED
            ? VmDiscoveryState.DRIFTED
            : quality.state,
      lastSyncOutcome: discovery.syncOutcome,
      completeness: quality.completeness,
      missingFields: Array.from(
        new Set([...quality.missingFields, ...discovery.missingFields]),
      ),
      sourceMissingFields: this.sourceMissingFields(discovery.missingFields),
      quality,
      lastSeen: this.toRelativeTime(discovery.lastSeenAt),
      tags: discovery.tags,
      guestAccountsCount: discovery._count.guestAccounts,
      owner: discovery.owner,
      environment: discovery.environment,
      businessUnit: discovery.businessUnit,
      slaTier: discovery.slaTier,
      serviceRole: discovery.serviceRole,
      criticality: discovery.criticality,
      description: discovery.description,
      notes: discovery.notes ?? '',
      suggestedOwner: discovery.suggestedOwner,
      suggestedEnvironment: discovery.suggestedEnvironment,
      suggestedServiceRole: discovery.suggestedServiceRole,
      suggestedCriticality: discovery.suggestedCriticality,
    };
  }

  private mapInventoryList(inventory: VmInventoryListRecord) {
    const quality = evaluateVmInventoryCompleteness({
      owner: inventory.owner,
      businessUnit: inventory.businessUnit,
      serviceRole: inventory.serviceRole,
      criticality: inventory.criticality,
      componentCount: inventory._count.componentLinks,
      lifecycleState: inventory.lifecycleState,
      syncState: inventory.syncState,
    });

    return {
      id: inventory.id,
      name: inventory.name,
      systemName: inventory.systemName,
      moid: inventory.moid,
      vcenterName: inventory.source?.name ?? '--',
      vcenterVersion: inventory.source?.version ?? '--',
      environment: inventory.environment,
      cluster: inventory.cluster,
      clusterResolution: inventory.clusterResolution,
      host: inventory.host,
      hostResolution: inventory.hostResolution,
      computerName: inventory.computerName,
      guestOs: inventory.guestOs,
      primaryIp: inventory.primaryIp,
      cpuCores: inventory.cpuCores,
      memoryGb: inventory.memoryGb,
      storageGb: inventory.storageGb,
      disks: (inventory.disks as VmDisk[] | null) ?? [],
      networkLabel: inventory.networkLabel,
      powerState: inventory.powerState,
      lifecycleState: inventory.lifecycleState,
      discoveryState: inventory.discoveryState,
      lastSyncOutcome: inventory.syncOutcome,
      sourceMissingFields: this.sourceMissingFields(
        inventory.discovery?.missingFields,
      ),
      syncState: inventory.syncState,
      owner: inventory.owner,
      businessUnit: inventory.businessUnit,
      slaTier: inventory.slaTier,
      serviceRole: inventory.serviceRole,
      criticality: inventory.criticality,
      description: inventory.description,
      tags: inventory.tags,
      lastSyncAt: this.toRelativeTime(inventory.lastSyncAt),
      syncedFields: inventory.syncedFields,
      quality,
      guestAccountsCount: inventory._count.guestAccounts,
    };
  }

  private normalizeEndpoint(endpoint: string) {
    const trimmed = endpoint.trim();
    const withProtocol = /^https:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed.replace(/^http:\/\//i, '')}`;
    const url = new URL(withProtocol);
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new BadRequestException(
        'vCenter endpoint must be an HTTPS URL without embedded credentials.',
      );
    }
    const allowedHosts = (process.env.VCENTER_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean);
    if (process.env.NODE_ENV === 'production' && allowedHosts.length === 0) {
      throw new BadRequestException(
        'VCENTER_ALLOWED_HOSTS must be configured in production.',
      );
    }
    if (
      allowedHosts.length > 0 &&
      !allowedHosts.includes(url.hostname.toLowerCase())
    ) {
      throw new BadRequestException(
        'vCenter endpoint host is not on the approved allow-list.',
      );
    }
    if (!url.pathname || url.pathname === '/') {
      url.pathname = '/ui';
    }
    return url;
  }

  private getVcenterApiBase(endpoint: string) {
    const normalized = this.normalizeEndpoint(endpoint);
    return new URL(normalized.origin);
  }

  private getSourceConnectionEndpointKey(endpoint: string) {
    return this.getVcenterApiBase(endpoint).origin.toLowerCase();
  }

  /**
   * Mock vCenter responses are an opt-in development aid. Hostname matching
   * alone must never make a connection appear successful because a typo or a
   * placeholder endpoint can otherwise silently turn a real sync into sample
   * data.
   */
  private isMockVcenterEnabled() {
    return ['1', 'true', 'yes'].includes(
      (process.env.VCENTER_MOCK_ENABLED ?? '').trim().toLowerCase(),
    );
  }

  private isKnownMockVcenterHost(url: URL) {
    return (
      url.hostname.includes('mock') || url.hostname.includes('infrapilot.local')
    );
  }

  private requestJson<T>(
    url: URL,
    options: {
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      timeoutMs?: number;
    } = {},
  ) {
    const transport = url.protocol === 'http:' ? http : https;
    const timeoutMs = options.timeoutMs ?? 8000;

    return new Promise<RequestResult<T>>((resolve, reject) => {
      if (this.isKnownMockVcenterHost(url) && this.isMockVcenterEnabled()) {
        if (process.env.NODE_ENV === 'production') {
          return reject(
            new Error(
              'Mock vCenter responses are disabled in production. Configure a real vCenter endpoint.',
            ),
          );
        }
        let responseData: any = null;
        const path = url.pathname;

        if (path.endsWith('/session') || path.endsWith('/cis/session')) {
          responseData = { value: 'mock-session-id-12345' };
        } else if (path.endsWith('/system/version')) {
          responseData = { version: '7.0.3' };
        } else if (path.endsWith('/vcenter/host')) {
          responseData = [
            { host: 'host-1', name: 'esxi-mock-01.infrapilot.local' },
          ];
        } else if (path.endsWith('/vcenter/cluster')) {
          responseData = [{ cluster: 'domain-c1', name: 'Cluster-Mock-01' }];
        } else if (path.endsWith('/vcenter/vm')) {
          responseData = [
            {
              vm: 'vm-101',
              name: 'mock-web-srv-01',
              power_state: 'POWERED_ON',
              cpu_count: 2,
              memory_size_MiB: 4096,
            },
            {
              vm: 'vm-102',
              name: 'mock-db-srv-01',
              power_state: 'POWERED_OFF',
              cpu_count: 4,
              memory_size_MiB: 8192,
            },
          ];
        } else if (path.includes('/vcenter/vm/vm-101')) {
          if (path.endsWith('/identity')) {
            responseData = {
              host_name: 'mock-web-srv-01.local',
              ip_address: '192.168.20.101',
              full_name: { default_message: 'Ubuntu Linux (64-bit)' },
            };
          } else {
            responseData = {
              name: 'mock-web-srv-01',
              power_state: 'POWERED_ON',
              guest_OS: 'Ubuntu Linux (64-bit)',
              hardware: {
                cpu: { count: 2 },
                memory: { size_MiB: 4096 },
              },
            };
          }
        } else if (path.includes('/vcenter/vm/vm-102')) {
          if (path.endsWith('/identity')) {
            responseData = {
              host_name: 'mock-db-srv-01.local',
              ip_address: '192.168.20.102',
              full_name: {
                default_message: 'Microsoft Windows Server 2022 (64-bit)',
              },
            };
          } else {
            responseData = {
              name: 'mock-db-srv-01',
              power_state: 'POWERED_OFF',
              guest_OS: 'Microsoft Windows Server 2022 (64-bit)',
              hardware: {
                cpu: { count: 4 },
                memory: { size_MiB: 8192 },
              },
            };
          }
        }

        return resolve({
          statusCode: 200,
          rawBody: JSON.stringify(responseData),
          data: responseData as T,
        });
      }

      const request = transport.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || undefined,
          path: `${url.pathname}${url.search}`,
          method: options.method ?? 'GET',
          headers: options.headers,
        },
        (response) => {
          const chunks: Buffer[] = [];
          let receivedBytes = 0;
          const declaredLength = Number(
            response.headers['content-length'] ?? 0,
          );
          if (declaredLength > VCENTER_MAX_RESPONSE_BYTES) {
            request.destroy(
              new Error(
                `vCenter response exceeds the ${VCENTER_MAX_RESPONSE_BYTES}-byte limit.`,
              ),
            );
            return;
          }

          response.on('data', (chunk: Buffer | string) => {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            receivedBytes += buffer.length;
            if (receivedBytes > VCENTER_MAX_RESPONSE_BYTES) {
              request.destroy(
                new Error(
                  `vCenter response exceeds the ${VCENTER_MAX_RESPONSE_BYTES}-byte limit.`,
                ),
              );
              return;
            }
            chunks.push(buffer);
          });

          response.on('end', () => {
            const rawBody = Buffer.concat(chunks).toString('utf8');
            let data: T | null = null;

            if (rawBody) {
              try {
                data = JSON.parse(rawBody) as T;
              } catch {
                data = null;
              }
            }

            resolve({
              statusCode: response.statusCode ?? 0,
              data,
              rawBody,
            });
          });
        },
      );

      request.setTimeout(timeoutMs, () => {
        request.destroy(new Error(`Timed out after ${timeoutMs}ms`));
      });
      const deadline = setTimeout(() => {
        request.destroy(
          new Error(
            `vCenter response exceeded the ${VCENTER_TOTAL_DEADLINE_MS}ms total deadline.`,
          ),
        );
      }, VCENTER_TOTAL_DEADLINE_MS);
      deadline.unref();
      request.on('close', () => clearTimeout(deadline));
      request.on('error', reject);
      request.end();
    });
  }

  private extractVcenterPayload<T>(data: T | { value?: T } | null): T | null {
    if (this.isVcenterEnvelope<T>(data)) {
      return data.value ?? null;
    }

    return data;
  }

  private isVcenterEnvelope<T>(
    data: T | { value?: T } | null,
  ): data is { value?: T } {
    return typeof data === 'object' && data !== null && 'value' in data;
  }

  private buildBasicAuthHeader(username: string, password: string) {
    return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  }

  private getHumanConnectionError(error: unknown) {
    if (!(error instanceof Error)) {
      return {
        message: 'Connection failed',
        detail: 'Unknown connection error',
      };
    }

    const detail = error.message;
    const lower = detail.toLowerCase();

    if (lower.includes('timed out')) {
      return {
        message: 'Connection timed out',
        detail:
          'The vCenter endpoint did not respond before the timeout window closed.',
      };
    }

    if (lower.includes('self-signed') || lower.includes('certificate')) {
      return {
        message: 'TLS certificate validation failed',
        detail: detail,
      };
    }

    if (lower.includes('econnrefused')) {
      return {
        message: 'Connection refused',
        detail:
          'The server refused the TCP connection. Check the host, port, and firewall rules.',
      };
    }

    if (lower.includes('enotfound') || lower.includes('getaddrinfo')) {
      return {
        message: 'Host not found',
        detail: 'DNS could not resolve the vCenter hostname.',
      };
    }

    return {
      message: 'Connection failed',
      detail,
    };
  }

  private async authenticateVcenter(
    endpoint: string,
    username?: string | null,
    password?: string | null,
  ) {
    const trimmedUsername = username?.trim();
    const trimmedPassword = password ?? '';

    if (!trimmedUsername || !trimmedPassword) {
      throw new Error(
        'Username and password are required to connect to vCenter.',
      );
    }

    const baseUrl = this.getVcenterApiBase(endpoint);
    const headers = {
      Authorization: this.buildBasicAuthHeader(
        trimmedUsername,
        trimmedPassword,
      ),
      Accept: 'application/json',
    };

    const candidates: Array<{ apiFamily: VcenterApiFamily; path: string }> = [
      { apiFamily: 'api', path: '/api/session' },
      { apiFamily: 'rest', path: '/rest/com/vmware/cis/session' },
    ];

    let lastStatusCode = 0;

    for (const candidate of candidates) {
      const response = await this.requestJson<string | { value?: string }>(
        new URL(candidate.path, baseUrl),
        {
          method: 'POST',
          headers,
        },
      );

      lastStatusCode = response.statusCode;
      const sessionId = this.extractVcenterPayload(response.data);

      if (
        response.statusCode >= 200 &&
        response.statusCode < 300 &&
        typeof sessionId === 'string' &&
        sessionId
      ) {
        return {
          apiFamily: candidate.apiFamily,
          baseUrl,
          sessionId,
        } satisfies VcenterSession;
      }

      if (response.statusCode === 401 || response.statusCode === 403) {
        throw new Error(
          'Authentication failed. Check the username, password, and API permissions.',
        );
      }
    }

    throw new Error(
      `Unable to create a vCenter API session. Last response status: ${lastStatusCode || 'unknown'}.`,
    );
  }

  private async requestVcenterResource<T>(
    session: VcenterSession,
    paths: string[],
  ) {
    let lastStatusCode = 0;
    let lastBody = '';

    for (const path of paths) {
      const response = await this.requestJson<T | { value?: T }>(
        new URL(path, session.baseUrl),
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'vmware-api-session-id': session.sessionId,
          },
        },
      );

      lastStatusCode = response.statusCode;
      lastBody = response.rawBody;

      if (response.statusCode >= 200 && response.statusCode < 300) {
        return this.extractVcenterPayload(response.data);
      }

      if (response.statusCode === 404) {
        continue;
      }

      if (response.statusCode === 401 || response.statusCode === 403) {
        throw new Error(
          'The vCenter session is not authorized to read this resource.',
        );
      }
    }

    throw new Error(
      `vCenter API request failed with status ${lastStatusCode || 'unknown'}${lastBody ? `: ${lastBody}` : ''}`,
    );
  }

  private async getVcenterVersion(session: VcenterSession) {
    const versionInfo: VcenterApplianceVersion | null =
      await this.requestVcenterResource<VcenterApplianceVersion>(session, [
        '/rest/appliance/system/version',
        '/api/appliance/system/version',
      ]).catch((error): VcenterApplianceVersion | null => {
        const message = error instanceof Error ? error.message : '';
        if (
          message.toLowerCase().includes('not authorized') ||
          message.toLowerCase().includes('unauthorized')
        ) {
          return {
            version: 'Unavailable (insufficient privilege)',
          } satisfies VcenterApplianceVersion;
        }

        return null;
      });

    const version = versionInfo?.version?.trim();
    const buildValue = versionInfo;
    const build =
      typeof buildValue?.build === 'string'
        ? buildValue.build.trim()
        : undefined;

    if (version && build) {
      return `${version} (build ${build})`;
    }

    if (version) {
      return version;
    }

    return 'Detected after first sync';
  }

  private unwrapDeviceCollection(
    devices?:
      | Array<{ value?: Record<string, unknown> }>
      | Record<string, Record<string, unknown>>
      | null,
  ) {
    if (!devices) {
      return [] as Record<string, unknown>[];
    }

    if (Array.isArray(devices)) {
      return devices
        .map((device) => device.value ?? null)
        .filter((device): device is Record<string, unknown> => Boolean(device));
    }

    return Object.values(devices);
  }

  private mapPowerState(powerState?: string | null) {
    switch ((powerState ?? '').toUpperCase()) {
      case 'POWERED_ON':
      case 'RUNNING':
        return VmPowerState.RUNNING;
      case 'SUSPENDED':
        return VmPowerState.SUSPENDED;
      default:
        return VmPowerState.STOPPED;
    }
  }

  private extractMemoryGb(detail: VcenterVmDetail, summary: VcenterVmSummary) {
    const memoryMiB =
      detail.memory?.size_MiB ??
      detail.memory?.size_mib ??
      detail.hardware?.memory?.size_MiB ??
      detail.hardware?.memory?.size_mib ??
      summary.memory_size_mib ??
      0;

    return Math.max(1, Math.round(memoryMiB / 1024));
  }

  private extractDisks(detail: VcenterVmDetail) {
    const disks = this.unwrapDeviceCollection(
      detail.hardware?.disks ?? detail.disks ?? null,
    );

    return disks
      .map((disk, index) => {
        const rawDisk = disk as {
          capacity?: number;
          capacity_bytes?: number;
          capacity_MiB?: number;
          capacity_mib?: number;
          datastore?: string;
          label?: string;
          backing?: { datastore?: string } | null;
          vmdk_file?: string;
        };
        const capacityBytes = Number(
          rawDisk.capacity ?? rawDisk.capacity_bytes ?? 0,
        );
        const capacityMiB = Number(
          rawDisk.capacity_MiB ?? rawDisk.capacity_mib ?? 0,
        );
        const sizeGb = capacityBytes
          ? Math.max(1, Math.round(capacityBytes / 1024 / 1024 / 1024))
          : capacityMiB
            ? Math.max(1, Math.round(capacityMiB / 1024))
            : 0;

        const datastore =
          typeof rawDisk.datastore === 'string'
            ? rawDisk.datastore
            : typeof rawDisk.backing === 'object' &&
                rawDisk.backing &&
                'datastore' in rawDisk.backing
              ? String(rawDisk.backing.datastore ?? '')
              : typeof rawDisk.backing === 'object' &&
                  rawDisk.backing &&
                  'vmdk_file' in rawDisk.backing &&
                  typeof (rawDisk.backing as { vmdk_file?: string })
                    .vmdk_file === 'string'
                ? String(
                    (rawDisk.backing as { vmdk_file?: string }).vmdk_file ?? '',
                  ).match(/^\[([^\]]+)\]/)?.[1]
                : undefined;

        const label =
          typeof rawDisk.label === 'string' && rawDisk.label.trim()
            ? rawDisk.label
            : `Hard disk ${index + 1}`;

        return {
          label,
          sizeGb,
          ...(datastore ? { datastore } : {}),
        } satisfies VmDisk;
      })
      .filter((disk) => disk.sizeGb > 0);
  }

  private extractNetworkLabel(detail: VcenterVmDetail) {
    const firstNic = this.unwrapDeviceCollection(
      detail.hardware?.nics ?? detail.nics ?? null,
    )[0] as
      | {
          network_name?: string;
          network?: string;
          label?: string;
          backing?: { network_name?: string; network?: string } | null;
        }
      | undefined;

    if (!firstNic) {
      return '--';
    }

    const candidates = [
      firstNic.network_name,
      firstNic.network,
      typeof firstNic.backing === 'object' && firstNic.backing
        ? (firstNic.backing as { network_name?: string }).network_name
        : undefined,
      typeof firstNic.backing === 'object' && firstNic.backing
        ? (firstNic.backing as { network?: string }).network
        : undefined,
      firstNic.label,
    ];

    return (
      candidates
        .find((value) => typeof value === 'string' && value.trim())
        ?.trim() ?? '--'
    );
  }

  private async fetchSourceInventory(source: VmVCenterSource) {
    const session = await this.authenticateVcenter(
      source.endpoint,
      source.username,
      source.encryptedPassword
        ? this.credentialsService.decrypt(source.encryptedPassword)
        : null,
    );
    const version = await this.getVcenterVersion(session);
    const hosts =
      (await this.requestVcenterResource<VcenterHostSummary[]>(session, [
        '/rest/vcenter/host',
        '/api/vcenter/host',
      ]).catch(() => null)) ?? [];
    const clusters =
      (await this.requestVcenterResource<VcenterClusterSummary[]>(session, [
        '/rest/vcenter/cluster',
        '/api/vcenter/cluster',
      ]).catch(() => null)) ?? [];
    const fallbackHost = hosts.length === 1 ? (hosts[0]?.name ?? '--') : '--';
    const fallbackCluster =
      clusters.length === 1 ? (clusters[0]?.name ?? '--') : '--';

    const summaries = await this.requestVcenterResource<VcenterVmSummary[]>(
      session,
      ['/api/vcenter/vm', '/rest/vcenter/vm'],
    );
    if (
      !Array.isArray(summaries) ||
      summaries.some(
        (summary) =>
          !summary ||
          typeof summary.vm !== 'string' ||
          !summary.vm.trim() ||
          typeof summary.name !== 'string' ||
          !summary.name.trim(),
      )
    ) {
      throw new Error(
        'vCenter VM inventory response was invalid; synchronization was cancelled.',
      );
    }
    const moids = summaries.map((summary) => summary.vm.trim());
    if (new Set(moids).size !== moids.length) {
      throw new Error(
        'vCenter VM inventory response contains a duplicate MoID; synchronization was cancelled.',
      );
    }

    const records = await Promise.all(
      summaries.map(async (summary) => {
        const detail =
          (await this.requestVcenterResource<VcenterVmDetail>(session, [
            `/api/vcenter/vm/${summary.vm}`,
            `/rest/vcenter/vm/${summary.vm}`,
          ]).catch(() => null)) ?? null;

        const guestIdentity =
          (await this.requestVcenterResource<VcenterGuestIdentity>(session, [
            `/api/vcenter/vm/${summary.vm}/guest/identity`,
            `/rest/vcenter/vm/${summary.vm}/guest/identity`,
          ]).catch(() => null)) ?? null;

        const disks = detail ? this.extractDisks(detail) : [];
        const storageGb = disks.reduce((total, disk) => total + disk.sizeGb, 0);
        // vCenter facts do not establish business context. Keep environment
        // unset until an operator explicitly curates it; retain any heuristic
        // only as a display suggestion in the UI is intentionally avoided.
        const environment = undefined;

        const detailCluster =
          this.sanitizeText(detail?.cluster_name) ??
          this.sanitizeText(detail?.cluster);
        const detailHost =
          this.sanitizeText(detail?.host_name) ??
          this.sanitizeText(detail?.host);
        const confirmedCluster =
          detailCluster && detailCluster !== '--' ? detailCluster : null;
        const confirmedHost =
          detailHost && detailHost !== '--' ? detailHost : null;
        const clusterValue =
          confirmedCluster ?? (fallbackCluster !== '--' ? fallbackCluster : '--');
        const hostValue =
          confirmedHost ?? (fallbackHost !== '--' ? fallbackHost : '--');
        const computerName =
          this.sanitizeText(guestIdentity?.host_name) ??
          this.sanitizeText(guestIdentity?.name);
        const guestOs =
          this.sanitizeText(guestIdentity?.full_name?.localized) ??
          this.sanitizeText(guestIdentity?.full_name?.default_message) ??
          this.sanitizeText(detail?.guest_os) ??
          this.sanitizeText(detail?.guest_OS);
        const primaryIp = this.sanitizeText(guestIdentity?.ip_address);
        const cpuCores = [
          detail?.cpu?.count,
          detail?.hardware?.cpu?.count,
          summary.cpu_count,
        ].find(
          (value): value is number =>
            typeof value === 'number' && Number.isFinite(value) && value > 0,
        );
        const memoryMiB = [
          detail?.memory?.size_MiB,
          detail?.memory?.size_mib,
          detail?.hardware?.memory?.size_MiB,
          detail?.hardware?.memory?.size_mib,
          summary.memory_size_mib,
        ].find(
          (value): value is number =>
            typeof value === 'number' && Number.isFinite(value) && value > 0,
        );
        const rawDiskDetails = detail?.hardware?.disks ?? detail?.disks;
        const hasDiskDetails = Boolean(
          Array.isArray(rawDiskDetails) ||
            (typeof rawDiskDetails === 'object' && rawDiskDetails !== null),
        );
        const networkLabel =
          (detail ? this.extractNetworkLabel(detail) : '--').trim() || '--';
        const rawPowerState =
          this.sanitizeText(detail?.power_state) ??
          this.sanitizeText(summary.power_state) ??
          undefined;
        const confirmedFields = ['name'];
        const missingFields: string[] = [];

        if (clusterValue !== '--') {
          confirmedFields.push('cluster', 'clusterResolution');
        } else {
          missingFields.push('cluster');
        }
        if (hostValue !== '--') {
          confirmedFields.push('host', 'hostResolution');
        } else {
          missingFields.push('host');
        }
        if (computerName) confirmedFields.push('computerName');
        else missingFields.push('computerName');
        if (guestOs && guestOs !== '--') confirmedFields.push('guestOs');
        else missingFields.push('guestOs');
        if (primaryIp) confirmedFields.push('primaryIp');
        else missingFields.push('primaryIp');
        if (typeof cpuCores === 'number' && cpuCores > 0) {
          confirmedFields.push('cpuCores');
        } else {
          missingFields.push('cpuCores');
        }
        if (typeof memoryMiB === 'number' && memoryMiB > 0) {
          confirmedFields.push('memoryGb');
        } else {
          missingFields.push('memoryGb');
        }
        if (hasDiskDetails) {
          confirmedFields.push('storageGb', 'disks');
        } else {
          missingFields.push('storageGb', 'disks');
        }
        if (networkLabel !== '--') confirmedFields.push('networkLabel');
        else missingFields.push('networkLabel');
        if (rawPowerState) confirmedFields.push('powerState');
        else missingFields.push('powerState');

        return {
          moid: summary.vm,
          name: summary.name.trim(),
          cluster: clusterValue,
          clusterResolution: confirmedCluster
            ? 'DIRECT_VM'
            : fallbackCluster !== '--'
              ? 'SOURCE_SINGLE_CLUSTER'
              : 'UNKNOWN',
          host: hostValue,
          hostResolution: confirmedHost
            ? 'DIRECT_VM'
            : fallbackHost !== '--'
              ? 'SOURCE_SINGLE_HOST'
              : 'UNKNOWN',
          computerName: computerName ?? null,
          guestOs: guestOs ?? '--',
          primaryIp: primaryIp ?? '--',
          cpuCores: cpuCores ?? 1,
          memoryGb:
            typeof memoryMiB === 'number' && memoryMiB > 0
              ? Math.max(1, Math.round(memoryMiB / 1024))
              : 1,
          storageGb,
          disks,
          networkLabel,
          powerState: this.mapPowerState(rawPowerState),
          environment,
          criticality: VmCriticality.STANDARD,
          confirmedFields,
          missingFields,
        } satisfies VcenterVmRecord;
      }),
    );

    return {
      apiFamily: session.apiFamily,
      version,
      records,
    };
  }

  private async syncSourceData(sourceId: string, actorUserId?: string) {
    if (this.syncsInFlight.has(sourceId)) {
      throw new ConflictException(
        'A synchronization for this vCenter source is already in progress.',
      );
    }

    this.syncsInFlight.add(sourceId);
    try {
      return await this.performSourceSync(sourceId, actorUserId);
    } finally {
      this.syncsInFlight.delete(sourceId);
    }
  }

  private async performSourceSync(sourceId: string, actorUserId?: string) {
    const claimedSource = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.vmVCenterSource.updateMany({
        where: { id: sourceId, status: { not: VmSourceStatus.ARCHIVED } },
        data: { syncGeneration: { increment: 1 } },
      });
      if (claimed.count !== 1) return null;
      return tx.vmVCenterSource.findUnique({ where: { id: sourceId } });
    });
    if (!claimedSource) {
      const exists = await this.prisma.vmVCenterSource.findUnique({
        where: { id: sourceId },
        select: { id: true },
      });
      if (!exists)
        throw new NotFoundException(`VM source ${sourceId} not found`);
      throw new BadRequestException(
        'Archived vCenter sources cannot be synchronized. Restore the source first.',
      );
    }

    const startedAt = new Date();
    let snapshot: Awaited<ReturnType<VmService['fetchSourceInventory']>>;
    try {
      snapshot = await this.fetchSourceInventory(claimedSource);
    } catch (error) {
      await this.prisma.vmVCenterSource.updateMany({
        where: {
          id: sourceId,
          syncGeneration: claimedSource.syncGeneration,
          status: { not: VmSourceStatus.ARCHIVED },
        },
        data: {
          status: VmSourceStatus.CONNECTION_FAILED,
          lastSyncError: this.getHumanConnectionError(error).detail.slice(
            0,
            500,
          ),
        },
      });
      throw error;
    }
    const { records, version } = snapshot;
    const seenMoids = new Set(records.map((record) => record.moid));
    const outcomes: VmSyncOutcomes = { ...EMPTY_VM_SYNC_OUTCOMES };

    let applied: boolean;
    try {
      applied = await this.prisma.$transaction(async (tx) => {
        const sourceClaim = await tx.vmVCenterSource.updateMany({
          where: {
            id: sourceId,
            syncGeneration: claimedSource.syncGeneration,
            status: { not: VmSourceStatus.ARCHIVED },
          },
          data: {
            version,
            status: VmSourceStatus.HEALTHY,
            lastSyncAt: startedAt,
            lastSyncError: null,
          },
        });
        if (sourceClaim.count !== 1) return false;

        for (const record of records) {
          const existingDiscovery = await tx.vmDiscovery.findFirst({
            where: { sourceId, moid: record.moid },
            include: { guestAccounts: true },
          });
          const existingInventory = await tx.vmInventory.findFirst({
            where: { sourceId, moid: record.moid },
            select: {
              id: true,
              lifecycleState: true,
              lifecycleStateBeforeMissing: true,
              lifecycleStateBeforeArchive: true,
              syncState: true,
            },
          });

          const outcome = this.determineSyncOutcome(
            existingDiscovery,
            existingInventory,
            record,
          );
          this.incrementSyncOutcome(outcomes, outcome);
          if ((record.missingFields?.length ?? 0) > 0) {
            outcomes.incompleteDetails += 1;
          }

          const discoveryGuestAccountCount =
            existingDiscovery?.guestAccountsCount ?? 0;
          const completeness = this.computeCompleteness({
            systemName: existingDiscovery?.systemName,
            environment: existingDiscovery?.environment ?? record.environment,
            serviceRole: existingDiscovery?.serviceRole,
            description: existingDiscovery?.description,
            guestAccountsCount: discoveryGuestAccountCount,
          });
          const technicalMissingFields = record.missingFields ?? [];
          const missingFields = Array.from(
            new Set([...completeness.missingFields, ...technicalMissingFields]),
          );
          const facts = this.confirmedVcenterFacts(record);

          await tx.vmDiscovery.upsert({
            where: { sourceId_moid: { sourceId, moid: record.moid } },
            create: {
              name: record.name,
              moid: record.moid,
              sourceId,
              cluster: record.cluster,
              clusterResolution: record.clusterResolution,
              host: record.host,
              hostResolution: record.hostResolution,
              computerName: record.computerName,
              guestOs: record.guestOs,
              primaryIp: record.primaryIp,
              cpuCores: record.cpuCores,
              memoryGb: record.memoryGb,
              storageGb: record.storageGb,
              disks: record.disks,
              networkLabel: record.networkLabel,
              powerState: record.powerState,
              state: completeness.state,
              completeness: completeness.completeness,
              missingFields,
              lastSeenAt: startedAt,
              syncOutcome: outcome,
              tags: [],
              guestAccountsCount: 0,
              suggestedEnvironment: record.environment,
              suggestedCriticality: record.criticality,
              notes: 'Imported from vCenter sync.',
            },
            update: {
              sourceId,
              ...facts,
              lastSeenAt: startedAt,
              suggestedEnvironment: record.environment,
              suggestedCriticality: record.criticality,
              completeness: completeness.completeness,
              missingFields,
              syncOutcome: outcome,
              state:
                existingDiscovery?.state === VmDiscoveryState.ARCHIVED
                  ? VmDiscoveryState.ARCHIVED
                  : completeness.state,
            },
          });

          if (existingInventory) {
            const wasMissing =
              existingInventory.lifecycleState ===
                VmLifecycleState.DELETED_IN_VCENTER ||
              existingInventory.lifecycleStateBeforeMissing != null ||
              existingInventory.syncState === 'Missing from source';
            if (
              existingInventory.lifecycleState === VmLifecycleState.ARCHIVED
            ) {
              const restoredLifecycle =
                existingInventory.lifecycleStateBeforeMissing ??
                VmLifecycleState.ACTIVE;
              await tx.vmInventory.update({
                where: { id: existingInventory.id },
                data: {
                  syncOutcome: outcome,
                  ...(wasMissing
                    ? {
                        syncState: 'Synced',
                        lifecycleStateBeforeArchive: restoredLifecycle,
                        lifecycleStateBeforeMissing: null,
                      }
                    : {}),
                },
              });
            } else {
              await tx.vmInventory.update({
                where: { id: existingInventory.id },
                data: {
                  ...facts,
                  syncOutcome: outcome,
                  lastSyncAt: startedAt,
                  syncState: 'Synced',
                  ...(wasMissing
                    ? {
                        lifecycleState:
                          existingInventory.lifecycleStateBeforeMissing ??
                          VmLifecycleState.ACTIVE,
                        lifecycleStateBeforeMissing: null,
                      }
                    : {}),
                },
              });
            }
          }
        }

        const notSeen = seenMoids.size
          ? { moid: { notIn: Array.from(seenMoids) } }
          : {};
        const missingDiscoveries = await tx.vmDiscovery.findMany({
          where: {
            sourceId,
            ...notSeen,
          },
          select: { moid: true },
        });
        await tx.vmDiscovery.updateMany({
          where: {
            sourceId,
            state: { not: VmDiscoveryState.ARCHIVED },
            ...notSeen,
          },
          data: {
            state: VmDiscoveryState.DRIFTED,
            syncOutcome: VmSyncOutcome.MISSING,
          },
        });
        await tx.vmDiscovery.updateMany({
          where: {
            sourceId,
            state: VmDiscoveryState.ARCHIVED,
            ...notSeen,
          },
          data: { syncOutcome: VmSyncOutcome.MISSING },
        });

        const missingInventories = await tx.vmInventory.findMany({
          where: {
            sourceId,
            ...notSeen,
          },
          select: {
            id: true,
            moid: true,
            lifecycleState: true,
            lifecycleStateBeforeMissing: true,
            lifecycleStateBeforeArchive: true,
          },
        });
        for (const inventory of missingInventories) {
          const wasArchived =
            inventory.lifecycleState === VmLifecycleState.ARCHIVED;
          const wasAlreadyMissing =
            inventory.lifecycleState === VmLifecycleState.DELETED_IN_VCENTER;
          await tx.vmInventory.update({
            where: { id: inventory.id },
            data: {
              ...(!wasArchived
                ? { lifecycleState: VmLifecycleState.DELETED_IN_VCENTER }
                : {}),
              ...(!wasArchived &&
              !wasAlreadyMissing &&
              inventory.lifecycleStateBeforeMissing == null
                ? { lifecycleStateBeforeMissing: inventory.lifecycleState }
                : wasArchived
                  ? {
                      lifecycleStateBeforeMissing:
                        inventory.lifecycleStateBeforeMissing ??
                        inventory.lifecycleStateBeforeArchive ??
                        VmLifecycleState.ACTIVE,
                    }
                  : {}),
              syncOutcome: VmSyncOutcome.MISSING,
              syncState: 'Missing from source',
            },
          });
        }

        const missingMoids = new Set([
          ...missingDiscoveries.map(({ moid }) => moid),
          ...missingInventories.map(({ moid }) => moid),
        ]);
        outcomes.missing = missingMoids.size;

        if (actorUserId) {
          await tx.auditLog.create({
            data: {
              userId: actorUserId,
              action: AuditAction.VCENTER_SYNC,
              targetId: sourceId,
              details: `Manual sync of vCenter source: ${claimedSource.name}. Discovered ${records.length} VMs (${outcomes.new} new, ${outcomes.changed} changed, ${outcomes.unchanged} unchanged, ${outcomes.missing} missing, ${outcomes.returned} returned).`,
            },
          });
        }
        return true;
      });
    } catch (error) {
      throw new VcenterSyncPersistenceError(error);
    }

    if (!applied) {
      return {
        success: false,
        stale: true,
        message:
          'This sync result was discarded because a newer source change or sync started first.',
        discoveredCount: 0,
        outcomes: { ...EMPTY_VM_SYNC_OUTCOMES },
      };
    }

    return {
      success: true,
      message: `Synced ${records.length} VM${records.length === 1 ? '' : 's'} from ${claimedSource.name}`,
      discoveredCount: records.length,
      outcomes,
    };
  }

  async findSources() {
    this.ensureSeedData();
    const sources = await this.prisma.vmVCenterSource.findMany({
      include: {
        _count: {
          select: {
            discoveries: {
              where: {
                state: { not: VmDiscoveryState.ARCHIVED },
                inventory: { is: null },
              },
            },
            inventories: {
              where: { lifecycleState: { not: VmLifecycleState.ARCHIVED } },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return sources.map((source) => this.mapSource(source));
  }

  async findSource(id: string) {
    this.ensureSeedData();
    const source = await this.prisma.vmVCenterSource.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            discoveries: {
              where: {
                state: { not: VmDiscoveryState.ARCHIVED },
                inventory: { is: null },
              },
            },
            inventories: {
              where: { lifecycleState: { not: VmLifecycleState.ARCHIVED } },
            },
          },
        },
      },
    });
    if (!source) throw new NotFoundException(`VM source ${id} not found`);
    return this.mapSource(source);
  }

  async createSource(dto: SaveVmSourceDto, userId: string) {
    this.ensureSeedData();
    const session = await this.authenticateVcenter(
      dto.endpoint,
      dto.username,
      dto.password,
    );
    const version = await this.getVcenterVersion(session);
    const source = await this.prisma.$transaction(async (tx) => {
      const created = await tx.vmVCenterSource.create({
        data: {
          name: dto.name.trim(),
          endpoint: dto.endpoint.trim(),
          version,
          username: this.sanitizeText(dto.username),
          encryptedPassword: dto.password
            ? this.credentialsService.encrypt(dto.password)
            : null,
          syncInterval: this.parseSyncIntervalMinutes(dto.syncInterval),
          notes: this.sanitizeText(dto.notes),
          status: VmSourceStatus.READY_TO_SYNC,
          lastSyncAt: null,
          createdByUserId: userId,
        },
        include: {
          _count: {
            select: {
              discoveries: {
                where: {
                  state: { not: VmDiscoveryState.ARCHIVED },
                  inventory: { is: null },
                },
              },
              inventories: {
                where: { lifecycleState: { not: VmLifecycleState.ARCHIVED } },
              },
            },
          },
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.CREATE_SOURCE,
          targetId: created.id,
          details: `Created vCenter source: ${created.name} (${created.endpoint})`,
        },
      });
      return created;
    });

    return this.mapSource(source);
  }

  async updateSource(id: string, dto: SaveVmSourceDto, userId: string) {
    this.ensureSeedData();
    const currentSource = await this.prisma.vmVCenterSource.findUnique({
      where: { id },
    });

    if (!currentSource) {
      throw new NotFoundException(`VM source ${id} not found`);
    }
    if (currentSource.status === VmSourceStatus.ARCHIVED) {
      throw new ConflictException(
        'Archived vCenter sources are read-only until an Administrator restores them.',
      );
    }

    const suppliedUsername = this.sanitizeText(dto.username);
    const username = suppliedUsername ?? currentSource.username;
    const passwordChanged = Boolean(dto.password);
    const endpointChanged =
      this.getSourceConnectionEndpointKey(dto.endpoint) !==
      this.getSourceConnectionEndpointKey(currentSource.endpoint);
    const usernameChanged =
      suppliedUsername !== null && suppliedUsername !== currentSource.username;
    const connectionChanged =
      endpointChanged || usernameChanged || passwordChanged;

    let version = currentSource.version;
    if (connectionChanged) {
      const password = passwordChanged
        ? dto.password
        : currentSource.encryptedPassword
          ? this.credentialsService.decrypt(currentSource.encryptedPassword)
          : null;
      const session = await this.authenticateVcenter(
        dto.endpoint,
        username,
        password,
      );
      version = await this.getVcenterVersion(session);
    }

    const source = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.vmVCenterSource.updateMany({
        where: { id, status: { not: VmSourceStatus.ARCHIVED } },
        data: {
          name: dto.name.trim(),
          endpoint: dto.endpoint.trim(),
          version,
          ...(suppliedUsername !== null ? { username } : {}),
          ...(passwordChanged
            ? {
                encryptedPassword: this.credentialsService.encrypt(
                  dto.password!,
                ),
              }
            : {}),
          ...(dto.syncInterval !== undefined
            ? { syncInterval: this.parseSyncIntervalMinutes(dto.syncInterval) }
            : {}),
          notes: this.sanitizeText(dto.notes),
          ...(connectionChanged
            ? {
                status: VmSourceStatus.READY_TO_SYNC,
                lastSyncError: null,
              }
            : {}),
          syncGeneration: { increment: 1 },
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'The vCenter source was archived while the edit was being saved. Restore it before editing.',
        );
      }
      const source = await tx.vmVCenterSource.findUniqueOrThrow({
        where: { id },
        include: {
          _count: {
            select: {
              discoveries: {
                where: {
                  state: { not: VmDiscoveryState.ARCHIVED },
                  inventory: { is: null },
                },
              },
              inventories: {
                where: { lifecycleState: { not: VmLifecycleState.ARCHIVED } },
              },
            },
          },
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_SOURCE,
          targetId: source.id,
          details: `Updated vCenter source: ${source.name} (${source.endpoint})`,
        },
      });
      return source;
    });

    return this.mapSource(source);
  }

  async archiveSource(id: string, userId: string) {
    this.ensureSeedData();
    await this.prisma.$transaction(async (tx) => {
      const source = await tx.vmVCenterSource.findUnique({ where: { id } });
      if (!source) throw new NotFoundException(`VM source ${id} not found`);
      if (source.status === VmSourceStatus.ARCHIVED) {
        throw new ConflictException('vCenter source is already archived.');
      }
      await tx.vmVCenterSource.update({
        where: { id },
        data: {
          status: VmSourceStatus.ARCHIVED,
          syncGeneration: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.ARCHIVE_SOURCE,
          targetId: id,
          details: `Archived vCenter source: ${source.name}`,
        },
      });
    });

    return { success: true, status: VmSourceStatus.ARCHIVED };
  }

  async restoreSource(id: string, userId: string) {
    this.ensureSeedData();
    await this.prisma.$transaction(async (tx) => {
      const source = await tx.vmVCenterSource.findUnique({ where: { id } });
      if (!source) throw new NotFoundException(`VM source ${id} not found`);
      if (source.status !== VmSourceStatus.ARCHIVED) {
        throw new ConflictException('vCenter source is not archived.');
      }
      await tx.vmVCenterSource.update({
        where: { id },
        data: {
          status: VmSourceStatus.READY_TO_SYNC,
          syncGeneration: { increment: 1 },
          lastSyncError: null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.RESTORE_SOURCE,
          targetId: id,
          details: `Restored vCenter source: ${source.name}`,
        },
      });
    });
    return { success: true, status: VmSourceStatus.READY_TO_SYNC };
  }

  async syncAllSources(userId?: string) {
    this.ensureSeedData();
    const sources = await this.prisma.vmVCenterSource.findMany({
      orderBy: { createdAt: 'asc' },
    });
    const activeSources = sources.filter(
      (source) => source.status !== VmSourceStatus.ARCHIVED,
    );

    const results = await Promise.allSettled(
      activeSources.map((source) => this.syncSourceData(source.id, userId)),
    );
    const successfulResults = results.filter(
      (result) => result.status === 'fulfilled' && result.value.success,
    );
    const successCount = successfulResults.length;
    const staleResults = results.filter(
      (result) =>
        result.status === 'fulfilled' &&
        !result.value.success &&
        result.value.stale === true,
    );
    const failedResults = results.filter(
      (result) =>
        result.status === 'rejected' ||
        (result.status === 'fulfilled' &&
          !result.value.success &&
          result.value.stale !== true),
    );
    const hasIssues = staleResults.length > 0 || failedResults.length > 0;
    const sourceResults = results.map((result, index) => {
      const source = activeSources[index];
      if (!source) {
        return {
          sourceId: '',
          sourceName: '',
          success: false,
          message: 'The source result could not be matched to a vCenter source.',
          outcomes: { ...EMPTY_VM_SYNC_OUTCOMES },
        };
      }
      if (result.status === 'fulfilled') {
        return {
          sourceId: source.id,
          sourceName: source.name,
          success: result.value.success,
          message: result.value.message,
          outcomes: result.value.outcomes ?? { ...EMPTY_VM_SYNC_OUTCOMES },
        };
      }
      const message =
        result.reason instanceof ConflictException
          ? result.reason.message
          : this.getHumanConnectionError(result.reason).message;
      return {
        sourceId: source.id,
        sourceName: source.name,
        success: false,
        message,
        outcomes: { ...EMPTY_VM_SYNC_OUTCOMES },
      };
    });

    return {
      success: !hasIssues,
      message: !hasIssues
        ? `Synced all ${successCount} vCenter source${successCount === 1 ? '' : 's'}.`
        : `Synced ${successCount} source${successCount === 1 ? '' : 's'}, ${failedResults.length} failed, ${staleResults.length} stale result${staleResults.length === 1 ? '' : 's'} discarded.`,
      successCount,
      failedCount: failedResults.length,
      staleCount: staleResults.length,
      sourceResults,
    };
  }

  async testSourceConnection(dto: TestVmSourceConnectionDto) {
    try {
      const session = await this.authenticateVcenter(
        dto.endpoint,
        dto.username,
        dto.password,
      );
      const version = await this.getVcenterVersion(session);

      return {
        success: true,
        message: `Connected to ${session.baseUrl.origin} successfully`,
        detail: `Authenticated with the ${session.apiFamily.toUpperCase()} endpoint family and detected vCenter version ${version}.`,
        apiFamily: session.apiFamily,
        version,
      } satisfies VcenterConnectionResult;
    } catch (error) {
      const connectionError = this.getHumanConnectionError(error);

      return {
        success: false,
        message: connectionError.message,
        detail: connectionError.detail,
      } satisfies VcenterConnectionResult;
    }
  }

  async syncSource(id: string, userId: string) {
    this.ensureSeedData();
    const source = await this.prisma.vmVCenterSource.findUnique({
      where: { id },
    });

    if (!source) {
      throw new NotFoundException(`VM source ${id} not found`);
    }
    if (source.status === VmSourceStatus.ARCHIVED) {
      throw new BadRequestException(
        'Archived vCenter sources cannot be synchronized. Restore the source first.',
      );
    }

    try {
      return await this.syncSourceData(id, userId);
    } catch (error) {
      if (error instanceof ConflictException) {
        throw error;
      }
      if (error instanceof VcenterSyncPersistenceError) {
        return {
          success: false,
          message: error.message,
          outcomes: { ...EMPTY_VM_SYNC_OUTCOMES },
          detail:
            'The last successful inventory snapshot remains available. Retry after checking database and audit storage health.',
        };
      }
      const connectionError = this.getHumanConnectionError(error);

      return {
        success: false,
        message: connectionError.message,
        detail: connectionError.detail,
        outcomes: { ...EMPTY_VM_SYNC_OUTCOMES },
      };
    }
  }

  private normalizeListPage(value: number | string | undefined) {
    const page = value === undefined ? 1 : Number(value);
    if (!Number.isInteger(page) || page < 1) {
      throw new BadRequestException('VM list page must be a positive integer.');
    }
    return page;
  }

  private normalizeListLimit(value: number | string | undefined) {
    const limit = value === undefined ? 20 : Number(value);
    if (!Number.isInteger(limit) || limit < 1) {
      throw new BadRequestException(
        'VM list limit must be a positive integer.',
      );
    }
    return Math.min(limit, MAX_VM_LIST_LIMIT);
  }

  private parseEnvironment(value?: string) {
    if (value === undefined || value.trim() === '') return undefined;
    if (!Object.values(VmEnvironment).includes(value as VmEnvironment)) {
      throw new BadRequestException(`Unsupported VM environment: ${value}`);
    }
    return value as VmEnvironment;
  }

  private parseInventoryLifecycle(value?: string) {
    if (value === undefined || value.trim() === '') return undefined;
    if (!Object.values(VmLifecycleState).includes(value as VmLifecycleState)) {
      throw new BadRequestException(`Unsupported VM lifecycle: ${value}`);
    }
    return value as VmLifecycleState;
  }

  private parseDiscoveryState(value?: string) {
    if (value === undefined || value.trim() === '') return undefined;
    if (!Object.values(VmDiscoveryState).includes(value as VmDiscoveryState)) {
      throw new BadRequestException(`Unsupported VM discovery state: ${value}`);
    }
    return value as VmDiscoveryState;
  }

  private normalizeSourceId(value?: string) {
    const sourceId = value?.trim();
    return sourceId || undefined;
  }

  private inventorySearchWhere(q?: string): Prisma.VmInventoryWhereInput {
    const query = q?.trim();
    if (!query) return {};
    return {
      OR: [
        { name: { contains: query, mode: 'insensitive' } },
        { systemName: { contains: query, mode: 'insensitive' } },
        { moid: { contains: query, mode: 'insensitive' } },
        { primaryIp: { contains: query, mode: 'insensitive' } },
        { computerName: { contains: query, mode: 'insensitive' } },
        { cluster: { contains: query, mode: 'insensitive' } },
        { host: { contains: query, mode: 'insensitive' } },
        { guestOs: { contains: query, mode: 'insensitive' } },
        { source: { is: { name: { contains: query, mode: 'insensitive' } } } },
      ],
    };
  }

  private discoverySearchWhere(q?: string): Prisma.VmDiscoveryWhereInput {
    const query = q?.trim();
    if (!query) return {};
    return {
      OR: [
        { name: { contains: query, mode: 'insensitive' } },
        { systemName: { contains: query, mode: 'insensitive' } },
        { moid: { contains: query, mode: 'insensitive' } },
        { primaryIp: { contains: query, mode: 'insensitive' } },
        { computerName: { contains: query, mode: 'insensitive' } },
        { cluster: { contains: query, mode: 'insensitive' } },
        { host: { contains: query, mode: 'insensitive' } },
        { guestOs: { contains: query, mode: 'insensitive' } },
        { source: { is: { name: { contains: query, mode: 'insensitive' } } } },
      ],
    };
  }

  private inventoryViewWhere(view?: string): Prisma.VmInventoryWhereInput {
    switch (view?.trim().toUpperCase()) {
      case undefined:
      case '':
        return {};
      case 'ACTIVE':
        return {
          lifecycleState: VmLifecycleState.ACTIVE,
          syncState: { not: 'Missing from source' },
        };
      case 'ORPHANED':
        return {
          lifecycleState: { not: VmLifecycleState.ARCHIVED },
          OR: [
            { syncState: 'Missing from source' },
            { lifecycleState: VmLifecycleState.DELETED_IN_VCENTER },
          ],
        };
      case 'ARCHIVED':
        return { lifecycleState: VmLifecycleState.ARCHIVED };
      case 'PENDING':
        return { id: '__pending-discovery-view__' };
      default:
        throw new BadRequestException(`Unsupported VM inventory view: ${view}`);
    }
  }

  private discoveryViewWhere(view?: string): Prisma.VmDiscoveryWhereInput {
    switch (view?.trim().toUpperCase()) {
      case undefined:
      case '':
      case 'PENDING':
        return {
          state: { not: VmDiscoveryState.ARCHIVED },
        };
      case 'ARCHIVED':
        return { state: VmDiscoveryState.ARCHIVED };
      case 'ACTIVE':
      case 'ORPHANED':
        return { id: '__inventory-view__' };
      default:
        throw new BadRequestException(`Unsupported VM discovery view: ${view}`);
    }
  }

  private inventoryOrderBy(sortBy?: string, sortDir?: string) {
    const direction = sortDir === 'asc' ? 'asc' : 'desc';
    switch (sortBy) {
      case 'name':
      case 'systemName':
      case 'moid':
      case 'environment':
      case 'cluster':
      case 'host':
      case 'primaryIp':
      case 'powerState':
      case 'lifecycleState':
      case 'syncState':
      case 'createdAt':
      case 'updatedAt':
        return {
          [sortBy]: direction,
        } as Prisma.VmInventoryOrderByWithRelationInput;
      case 'sourceName':
        return {
          source: { name: direction },
        } as Prisma.VmInventoryOrderByWithRelationInput;
      default:
        return {
          updatedAt: 'desc',
        } as Prisma.VmInventoryOrderByWithRelationInput;
    }
  }

  private discoveryOrderBy(sortBy?: string, sortDir?: string) {
    const direction = sortDir === 'asc' ? 'asc' : 'desc';
    switch (sortBy) {
      case 'name':
      case 'systemName':
      case 'moid':
      case 'environment':
      case 'cluster':
      case 'host':
      case 'primaryIp':
      case 'powerState':
      case 'state':
      case 'lastSeenAt':
      case 'createdAt':
      case 'updatedAt':
        return {
          [sortBy]: direction,
        } as Prisma.VmDiscoveryOrderByWithRelationInput;
      case 'sourceName':
        return {
          source: { name: direction },
        } as Prisma.VmDiscoveryOrderByWithRelationInput;
      default:
        return {
          updatedAt: 'desc',
        } as Prisma.VmDiscoveryOrderByWithRelationInput;
    }
  }

  private async getViewCounts(filters: VmListFilters): Promise<VmViewCounts> {
    const environment = this.parseEnvironment(filters.environment);
    const sourceId = this.normalizeSourceId(filters.sourceId);
    const inventoryScope: Prisma.VmInventoryWhereInput = {
      ...(environment ? { environment } : {}),
      ...(sourceId ? { sourceId } : {}),
    };
    const discoveryScope: Prisma.VmDiscoveryWhereInput = {
      ...(environment ? { environment } : {}),
      ...(sourceId ? { sourceId } : {}),
    };

    const [active, pending, orphaned, archived] = await Promise.all([
      this.prisma.vmInventory.count({
        where: {
          ...inventoryScope,
          lifecycleState: VmLifecycleState.ACTIVE,
          syncState: { not: 'Missing from source' },
        },
      }),
      this.prisma.vmDiscovery.count({
        where: {
          ...discoveryScope,
          state: { not: VmDiscoveryState.ARCHIVED },
        },
      }),
      this.prisma.vmInventory.count({
        where: {
          ...inventoryScope,
          lifecycleState: { not: VmLifecycleState.ARCHIVED },
          OR: [
            { syncState: 'Missing from source' },
            { lifecycleState: VmLifecycleState.DELETED_IN_VCENTER },
          ],
        },
      }),
      this.prisma.vmInventory.count({
        where: { ...inventoryScope, lifecycleState: VmLifecycleState.ARCHIVED },
      }),
    ]);

    return { active, pending, orphaned, archived };
  }

  async findDiscoveries(
    page: number | string = 1,
    limit: number | string = 20,
    filters: VmListFilters = {},
  ) {
    this.ensureSeedData();
    const safePage = this.normalizeListPage(page);
    const take = this.normalizeListLimit(limit);
    const skip = (safePage - 1) * take;
    const environment = this.parseEnvironment(filters.environment);
    const state = this.parseDiscoveryState(filters.state);
    const sourceId = this.normalizeSourceId(filters.sourceId);
    const where: Prisma.VmDiscoveryWhereInput = {
      ...this.discoveryViewWhere(filters.view),
      ...(state ? { state } : {}),
      ...(environment ? { environment } : {}),
      ...(sourceId ? { sourceId } : {}),
      ...this.discoverySearchWhere(filters.q),
    };
    const [discoveries, total, viewCounts] = await Promise.all([
      this.prisma.vmDiscovery.findMany({
        skip,
        take,
        where,
        select: VM_DISCOVERY_LIST_SELECT,
        orderBy: this.discoveryOrderBy(filters.sortBy, filters.sortDir),
      }),
      this.prisma.vmDiscovery.count({ where }),
      this.getViewCounts(filters),
    ]);

    return {
      data: discoveries.map((discovery) => this.mapDiscoveryList(discovery)),
      total,
      page: safePage,
      limit: take,
      totalPages: Math.ceil(total / take),
      hasMore: safePage * take < total,
      viewCounts,
    };
  }

  async findDiscovery(id: string) {
    this.ensureSeedData();
    const discovery = await this.prisma.vmDiscovery.findUnique({
      where: { id },
      include: {
        source: true,
        guestAccounts: true,
      },
    });

    if (!discovery) {
      throw new NotFoundException(`VM discovery ${id} not found`);
    }

    return this.mapDiscovery(discovery);
  }

  async updateDiscovery(id: string, dto: SaveVmDraftDto, userId: string) {
    this.ensureSeedData();
    const current = await this.prisma.vmDiscovery.findUnique({
      where: { id },
      include: { guestAccounts: true },
    });
    if (!current) {
      throw new NotFoundException(`VM discovery ${id} not found`);
    }

    const guestAccounts =
      dto.guestAccounts !== undefined
        ? await this.buildVmGuestAccounts(dto.guestAccounts, {
            discoveryId: id,
          })
        : undefined;

    const merged = {
      systemName:
        dto.systemName !== undefined
          ? dto.systemName.trim()
          : current.systemName,
      environment: dto.environment ?? current.environment,
      serviceRole:
        dto.serviceRole !== undefined
          ? dto.serviceRole.trim()
          : current.serviceRole,
      description:
        dto.description !== undefined
          ? dto.description.trim()
          : current.description,
      guestAccountsCount: guestAccounts?.length ?? current.guestAccounts.length,
    };
    const completeness = this.computeCompleteness(merged);

    const updated = await this.prisma.vmDiscovery.update({
      where: { id },
      data: {
        ...(dto.systemName !== undefined
          ? { systemName: dto.systemName.trim() }
          : {}),
        ...(dto.owner !== undefined ? { owner: dto.owner.trim() } : {}),
        ...(dto.environment !== undefined
          ? { environment: dto.environment }
          : {}),
        ...(dto.businessUnit !== undefined
          ? { businessUnit: dto.businessUnit.trim() }
          : {}),
        ...(dto.slaTier !== undefined ? { slaTier: dto.slaTier.trim() } : {}),
        ...(dto.serviceRole !== undefined
          ? { serviceRole: dto.serviceRole.trim() }
          : {}),
        ...(dto.criticality !== undefined
          ? { criticality: dto.criticality }
          : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() } : {}),
        ...(dto.tags !== undefined ? { tags: this.parseTags(dto.tags) } : {}),
        ...(guestAccounts !== undefined
          ? {
              guestAccountsCount: guestAccounts.length,
              guestAccounts: {
                deleteMany: {},
                create: guestAccounts,
              },
            }
          : {}),
        state:
          current.state === VmDiscoveryState.ARCHIVED
            ? VmDiscoveryState.ARCHIVED
            : completeness.state,
        completeness: completeness.completeness,
        missingFields: this.mergeDiscoveryMissingFields(
          completeness.missingFields,
          current.missingFields,
        ),
      },
      include: {
        source: true,
        guestAccounts: true,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.UPDATE_VM,
        targetId: id,
        details: `Updated VM draft: ${updated.name} (moid: ${updated.moid})`,
      },
    });

    return this.mapDiscovery(updated);
  }

  private normalizeVmComponentLinks(dto: SaveVmDraftDto) {
    if (dto.componentLinks !== undefined && dto.componentIds !== undefined) {
      throw new BadRequestException(
        'Use either componentLinks or componentIds, not both.',
      );
    }
    const rawLinks =
      dto.componentLinks ??
      dto.componentIds?.map((componentId, index) => ({
        componentId,
        relationType: index === 0 ? ('PRIMARY' as const) : ('SHARED' as const),
        responsibleParty: undefined,
      }));
    if (rawLinks === undefined) return undefined;

    const links = rawLinks.map((link) => ({
      componentId: link.componentId.trim(),
      relationType: link.relationType,
      responsibleParty: link.responsibleParty?.trim() || null,
    }));
    if (links.some((link) => !link.componentId)) {
      throw new BadRequestException('VM component link IDs cannot be empty.');
    }
    const componentIds = links.map((link) => link.componentId);
    if (new Set(componentIds).size !== componentIds.length) {
      throw new BadRequestException('VM component links must be unique.');
    }
    if (links.filter((link) => link.relationType === 'PRIMARY').length > 1) {
      throw new BadRequestException(
        'A VM can have at most one PRIMARY Application Component relationship.',
      );
    }
    return links;
  }

  private async replaceVmComponentLinks(
    tx: Prisma.TransactionClient,
    vmId: string,
    links: Array<{
      componentId: string;
      relationType: 'PRIMARY' | 'SHARED';
      responsibleParty: string | null;
    }>,
    existingLinks: Array<{
      componentId: string;
      responsibleParty: string | null;
    }>,
  ) {
    const componentIds = links.map((link) => link.componentId);
    await tx.applicationComponentVm.deleteMany({
      where: {
        vmId,
        ...(componentIds.length
          ? { componentId: { notIn: componentIds } }
          : {}),
      },
    });

    const existingByComponentId = new Map(
      existingLinks.map((link) => [link.componentId, link]),
    );
    for (const link of links) {
      const existing = existingByComponentId.get(link.componentId);
      const responsibleParty =
        link.responsibleParty || existing?.responsibleParty || null;
      if (existing) {
        await tx.applicationComponentVm.update({
          where: { componentId_vmId: { componentId: link.componentId, vmId } },
          data: { relationType: link.relationType, responsibleParty },
        });
      } else {
        await tx.applicationComponentVm.create({
          data: { vmId, ...link, responsibleParty },
        });
      }
    }
  }

  private async validateVmComponentLinks(
    links: Array<{
      componentId: string;
      relationType: 'PRIMARY' | 'SHARED';
      responsibleParty: string | null;
    }>,
    vmEnvironment: VmEnvironment | null,
    vmId?: string,
    prisma: PrismaService | Prisma.TransactionClient = this.prisma,
  ) {
    if (!links.length) return;

    const componentIds = links.map((link) => link.componentId);
    const components = await prisma.applicationComponent.findMany({
      where: { id: { in: componentIds } },
      select: {
        id: true,
        environment: {
          select: {
            name: true,
            application: { select: { status: true } },
          },
        },
      },
    });
    if (components.length !== componentIds.length) {
      throw new BadRequestException(
        'VM component links must reference existing application components',
      );
    }

    const existingVmLinks = vmId
      ? await prisma.applicationComponentVm.findMany({
          where: { vmId },
          select: { componentId: true, relationType: true },
        })
      : [];
    const existingComponentIds = new Set(
      existingVmLinks.map((link) => link.componentId),
    );
    const archivedComponent = components.find(
      (component) =>
        component.environment.application.status ===
          ApplicationStatus.ARCHIVED && !existingComponentIds.has(component.id),
    );
    if (archivedComponent) {
      throw new BadRequestException(
        `Archived Application Component ${archivedComponent.id} cannot be newly selected.`,
      );
    }

    const mismatchedComponent = components.find(
      (component) => component.environment.name !== vmEnvironment,
    );
    if (mismatchedComponent) {
      throw new BadRequestException(
        `VM environment ${vmEnvironment ?? 'Unknown'} must match component environment ${mismatchedComponent.environment.name}.`,
      );
    }

    const requestedPrimaryComponentIds = new Set(
      links
        .filter((link) => link.relationType === 'PRIMARY')
        .map((link) => link.componentId),
    );
    if (vmId && requestedPrimaryComponentIds.size > 0) {
      const conflictingLink = existingVmLinks.find(
        (link) =>
          link.relationType === 'PRIMARY' &&
          !requestedPrimaryComponentIds.has(link.componentId),
      );
      if (conflictingLink) {
        throw new BadRequestException(
          'A VM can have at most one PRIMARY Application Component relationship.',
        );
      }
    }
  }

  private async validateHostedDatabaseEnvironment(
    vmId: string,
    environment: VmEnvironment | null,
    db: PrismaService | Prisma.TransactionClient = this.prisma,
  ) {
    const databases = await db.databaseInventory.findMany({
      where: {
        hostVmId: vmId,
        OR: [{ status: null }, { status: { not: 'ARCHIVED' } }],
      },
      select: { id: true, name: true, environment: true },
    });
    const affected = databases.filter(
      (database) => database.environment?.trim().toUpperCase() !== environment,
    );
    if (affected.length) {
      throw new ConflictException(
        `VM environment change would invalidate hosted Databases: ${affected
          .map((database) => `${database.name} (${database.id})`)
          .join(', ')}. Move or relink those Databases first.`,
      );
    }
  }

  async promoteDiscovery(id: string, dto: SaveVmDraftDto, userId: string) {
    this.ensureSeedData();

    const promoted = await this.prisma.$transaction<VmInventoryWithRelations>(
      async (tx) => {
        const discovery = await tx.vmDiscovery.findUnique({
          where: { id },
          include: {
            source: true,
            guestAccounts: true,
          },
        });

        if (!discovery) {
          throw new NotFoundException(`VM discovery ${id} not found`);
        }

        const guestAccounts =
          dto.guestAccounts !== undefined
            ? await this.buildVmGuestAccounts(dto.guestAccounts, {
                discoveryId: id,
              })
            : discovery.guestAccounts.map((account) => ({
                username: account.username,
                encryptedPassword: account.encryptedPassword,
                accessMethod: account.accessMethod,
                role: account.role,
                note: account.note,
              }));
        const systemName =
          dto.systemName?.trim() ||
          discovery.systemName?.trim() ||
          discovery.name;
        const environment = dto.environment ?? discovery.environment ?? null;
        const owner =
          dto.owner !== undefined
            ? dto.owner.trim()
            : discovery.owner?.trim() || '';
        const businessUnit =
          dto.businessUnit !== undefined
            ? dto.businessUnit.trim()
            : discovery.businessUnit?.trim() || '';
        const slaTier =
          dto.slaTier !== undefined
            ? dto.slaTier.trim()
            : discovery.slaTier?.trim() || '';
        const serviceRole =
          dto.serviceRole?.trim() || discovery.serviceRole?.trim() || '';
        const criticality =
          dto.criticality ?? discovery.criticality ?? VmCriticality.STANDARD;
        const description =
          dto.description?.trim() || discovery.description?.trim() || '';
        const notes = dto.notes?.trim() || discovery.notes?.trim() || '';
        const tags =
          dto.tags !== undefined ? this.parseTags(dto.tags) : discovery.tags;
        const completeness = this.computeCompleteness({
          systemName,
          environment,
          serviceRole,
          description,
          guestAccountsCount: guestAccounts.length,
        });

        const promotedDisks = (discovery.disks ?? undefined) as
          | Prisma.InputJsonValue
          | undefined;
        const existingInventory = await tx.vmInventory.findUnique({
          where: { discoveryId: id },
          select: { id: true },
        });
        if (existingInventory) {
          throw new BadRequestException(
            'This VM discovery has already been promoted. Edit the Inventory record instead.',
          );
        }
        const componentLinks = this.normalizeVmComponentLinks(dto) ?? [];
        await this.validateVmComponentLinks(
          componentLinks,
          environment,
          undefined,
          tx,
        );

        await tx.vmDiscovery.update({
          where: { id },
          data: {
            systemName,
            owner,
            environment,
            businessUnit,
            slaTier,
            serviceRole,
            criticality,
            description,
            notes,
            tags,
            guestAccountsCount: guestAccounts.length,
            completeness: completeness.completeness,
            missingFields: this.mergeDiscoveryMissingFields(
              completeness.missingFields,
              discovery.missingFields,
            ),
            state: VmDiscoveryState.ARCHIVED,
            ...(dto.guestAccounts !== undefined
              ? {
                  guestAccounts: {
                    deleteMany: {},
                    create: guestAccounts,
                  },
                }
              : {}),
          },
        });

        const inventory = await tx.vmInventory.create({
          data: {
            discoveryId: id,
            sourceId: discovery.sourceId,
            name: discovery.name,
            systemName,
            moid: discovery.moid,
            environment,
            cluster: discovery.cluster,
            clusterResolution: discovery.clusterResolution,
            host: discovery.host,
            hostResolution: discovery.hostResolution,
            computerName: discovery.computerName,
            guestOs: discovery.guestOs,
            primaryIp: discovery.primaryIp,
            cpuCores: discovery.cpuCores,
            memoryGb: discovery.memoryGb,
            storageGb: discovery.storageGb,
            disks: promotedDisks,
            networkLabel: discovery.networkLabel,
            powerState: discovery.powerState,
            lifecycleState:
              discovery.syncOutcome === VmSyncOutcome.MISSING
                ? VmLifecycleState.DELETED_IN_VCENTER
                : VmLifecycleState.ACTIVE,
            lifecycleStateBeforeMissing:
              discovery.syncOutcome === VmSyncOutcome.MISSING
                ? VmLifecycleState.ACTIVE
                : null,
            syncOutcome: discovery.syncOutcome,
            syncState:
              discovery.syncOutcome === VmSyncOutcome.MISSING
                ? 'Missing from source'
                : 'Synced',
            owner,
            businessUnit,
            slaTier,
            serviceRole,
            criticality,
            description,
            tags,
            lastSyncAt: discovery.lastSeenAt,
            syncedFields: SYNCED_FIELDS,
            managedFields: MANAGED_FIELDS,
            notes,
            discoveryState:
              completeness.missingFields.length > 0 ||
              componentLinks.length === 0
                ? VmDiscoveryState.NEEDS_CONTEXT
                : VmDiscoveryState.READY_TO_PROMOTE,
            createdByUserId: userId,
            guestAccounts: {
              create: guestAccounts,
            },
            ...(componentLinks.length
              ? {
                  componentLinks: {
                    create: componentLinks,
                  },
                }
              : {}),
          },
          include: VM_INVENTORY_INCLUDE,
        });

        await tx.auditLog.create({
          data: {
            userId,
            action: AuditAction.CREATE_VM,
            targetId: inventory.id,
            details: `Promoted VM to inventory: ${inventory.name} (moid: ${inventory.moid})`,
          },
        });

        return inventory;
      },
    );

    return this.mapInventory(promoted);
  }

  async archiveDiscovery(id: string, userId: string) {
    this.ensureSeedData();
    await this.prisma.vmDiscovery.update({
      where: { id },
      data: { state: VmDiscoveryState.ARCHIVED },
    });
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.UPDATE_VM,
        targetId: id,
        details: JSON.stringify({ status: VmDiscoveryState.ARCHIVED }),
      },
    });
    return { success: true };
  }

  async findInventory(
    page: number | string | boolean = 1,
    limit: number | string = 20,
    filters: VmListFilters = {},
  ) {
    this.ensureSeedData();
    const queryFilters =
      typeof page === 'boolean'
        ? { ...filters, includeArchived: page }
        : filters;
    const safePage = this.normalizeListPage(
      typeof page === 'boolean' ? undefined : page,
    );
    const take = this.normalizeListLimit(limit);
    const skip = (safePage - 1) * take;
    const environment = this.parseEnvironment(queryFilters.environment);
    const lifecycle = this.parseInventoryLifecycle(queryFilters.lifecycle);
    const sourceId = this.normalizeSourceId(queryFilters.sourceId);
    const view = this.inventoryViewWhere(queryFilters.view);
    const archiveWhere = queryFilters.includeArchived
      ? {}
      : { lifecycleState: { not: VmLifecycleState.ARCHIVED } };
    const where: Prisma.VmInventoryWhereInput = {
      ...archiveWhere,
      ...view,
      ...(lifecycle ? { lifecycleState: lifecycle } : {}),
      ...(environment ? { environment } : {}),
      ...(sourceId ? { sourceId } : {}),
      ...this.inventorySearchWhere(queryFilters.q),
    };
    const [inventories, total, viewCounts] = await Promise.all([
      this.prisma.vmInventory.findMany({
        skip,
        take,
        where,
        select: VM_INVENTORY_LIST_SELECT,
        orderBy: this.inventoryOrderBy(
          queryFilters.sortBy,
          queryFilters.sortDir,
        ),
      }),
      this.prisma.vmInventory.count({ where }),
      this.getViewCounts(queryFilters),
    ]);

    return {
      data: inventories.map((inventory) => this.mapInventoryList(inventory)),
      total,
      page: safePage,
      limit: take,
      totalPages: Math.ceil(total / take),
      hasMore: safePage * take < total,
      viewCounts,
    };
  }

  async getDataQualitySummary() {
    const [discoveries, inventory] = await Promise.all([
      this.prisma.vmDiscovery.findMany({
        select: {
          id: true,
          name: true,
          state: true,
          systemName: true,
          environment: true,
          serviceRole: true,
          description: true,
          guestAccountsCount: true,
        },
        where: { state: { not: VmDiscoveryState.ARCHIVED } },
      }),
      this.prisma.vmInventory.findMany({
        select: {
          id: true,
          name: true,
          syncState: true,
          lifecycleState: true,
          owner: true,
          businessUnit: true,
          serviceRole: true,
          criticality: true,
          componentLinks: { select: { id: true } },
        },
        where: { lifecycleState: { not: VmLifecycleState.ARCHIVED } },
      }),
    ]);

    const discoveryEvaluations = discoveries.map((vm) => ({
      vm,
      evaluation: evaluateVmDiscoveryCompleteness({
        systemName: vm.systemName,
        environment: vm.environment,
        serviceRole: vm.serviceRole,
        description: vm.description,
        guestAccountsCount: vm.guestAccountsCount,
      }),
    }));
    const inventoryEvaluations = inventory.map((vm) => ({
      vm,
      evaluation: evaluateVmInventoryCompleteness({
        owner: vm.owner,
        businessUnit: vm.businessUnit,
        serviceRole: vm.serviceRole,
        criticality: vm.criticality,
        componentCount: vm.componentLinks.length,
        lifecycleState: vm.lifecycleState,
        syncState: vm.syncState,
      }),
    }));

    const discoveryIssues = discoveryEvaluations.flatMap(
      ({ vm, evaluation }) =>
        evaluation.needsContext
          ? [
              {
                id: vm.id,
                name: vm.name,
                kind: 'discovery',
                issues: evaluation.missingFields,
                reasons: evaluation.reasons,
              },
            ]
          : [],
    );
    const inventoryIssues = inventoryEvaluations.flatMap(
      ({ vm, evaluation }) =>
        evaluation.needsContext
          ? [
              {
                id: vm.id,
                name: vm.name,
                kind: 'inventory',
                issues: evaluation.missingFields,
                reasons: evaluation.reasons,
              },
            ]
          : [],
    );
    const operationalIssues = inventoryEvaluations.flatMap(
      ({ vm, evaluation }) =>
        evaluation.operationalReasons.length
          ? [
              {
                id: vm.id,
                name: vm.name,
                kind: 'inventory',
                issues: evaluation.operationalReasons.map(
                  (reason) => reason.label,
                ),
                reasons: evaluation.operationalReasons,
              },
            ]
          : [],
    );

    const issues = [...discoveryIssues, ...inventoryIssues];
    return {
      totalVms: discoveries.length + inventory.length,
      completeVms: discoveries.length + inventory.length - issues.length,
      issueCount: issues.length,
      issues,
      operationalIssueCount: operationalIssues.length,
      operationalIssues,
    };
  }

  async findInventoryById(id: string) {
    this.ensureSeedData();
    const inventory = await this.prisma.vmInventory.findUnique({
      where: { id },
      include: VM_INVENTORY_INCLUDE,
    });

    if (!inventory) {
      throw new NotFoundException(`VM inventory ${id} not found`);
    }

    return this.mapInventory(inventory);
  }

  async updateInventory(id: string, dto: SaveVmDraftDto, userId: string) {
    this.ensureSeedData();
    const current = await this.prisma.vmInventory.findUnique({
      where: { id },
      include: VM_INVENTORY_INCLUDE,
    });
    if (!current) {
      throw new NotFoundException(`VM inventory ${id} not found`);
    }
    if (current.lifecycleState === VmLifecycleState.ARCHIVED) {
      throw new BadRequestException(
        'Archived VM inventory is read-only. Restore it before editing.',
      );
    }

    const guestAccounts =
      dto.guestAccounts !== undefined
        ? await this.buildVmGuestAccounts(dto.guestAccounts, {
            inventoryId: id,
          })
        : undefined;
    const systemName =
      dto.systemName !== undefined
        ? dto.systemName.trim() || current.systemName
        : current.systemName;
    const environment =
      dto.environment !== undefined ? dto.environment : current.environment;
    const owner = dto.owner !== undefined ? dto.owner.trim() : current.owner;
    const businessUnit =
      dto.businessUnit !== undefined
        ? dto.businessUnit.trim()
        : current.businessUnit;
    const slaTier =
      dto.slaTier !== undefined ? dto.slaTier.trim() : current.slaTier;
    const serviceRole =
      dto.serviceRole !== undefined
        ? dto.serviceRole.trim()
        : current.serviceRole;
    const criticality =
      dto.criticality !== undefined ? dto.criticality : current.criticality;
    const description =
      dto.description !== undefined
        ? dto.description.trim()
        : current.description;
    const notes = dto.notes !== undefined ? dto.notes.trim() : current.notes;
    const tags =
      dto.tags !== undefined ? this.parseTags(dto.tags) : current.tags;
    const guestAccountsCount =
      guestAccounts !== undefined
        ? guestAccounts.length
        : current.guestAccounts.length;
    const completeness = this.computeCompleteness({
      systemName,
      environment,
      serviceRole,
      description,
      guestAccountsCount,
    });

    const componentLinks = this.normalizeVmComponentLinks(dto);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "VmInventory" WHERE id = ${id} FOR UPDATE`;
      const locked = await tx.vmInventory.findUnique({
        where: { id },
        select: { lifecycleState: true, environment: true },
      });
      if (!locked) throw new NotFoundException(`VM inventory ${id} not found`);
      if (locked.lifecycleState === VmLifecycleState.ARCHIVED) {
        throw new BadRequestException(
          'Archived VM inventory is read-only. Restore it before editing.',
        );
      }
      const nextEnvironment = dto.environment ?? locked.environment;
      const environmentChanged = nextEnvironment !== locked.environment;
      const currentVmLinks = await tx.applicationComponentVm.findMany({
        where: { vmId: id },
        select: {
          componentId: true,
          relationType: true,
          responsibleParty: true,
        },
      });
      const existingByComponentId = new Map(
        currentVmLinks.map((link) => [link.componentId, link]),
      );
      const reconciledComponentLinks = componentLinks?.map((link) => ({
        ...link,
        responsibleParty:
          link.responsibleParty ||
          existingByComponentId.get(link.componentId)?.responsibleParty ||
          null,
      }));
      const compatibilityLinks =
        reconciledComponentLinks ??
        currentVmLinks.map((link) => ({
          componentId: link.componentId,
          relationType: link.relationType as 'PRIMARY' | 'SHARED',
          responsibleParty: link.responsibleParty,
        }));
      if (environmentChanged || reconciledComponentLinks !== undefined) {
        await this.validateVmComponentLinks(
          compatibilityLinks,
          nextEnvironment,
          id,
          tx,
        );
        if (environmentChanged) {
          await this.validateHostedDatabaseEnvironment(id, nextEnvironment, tx);
        }
      }
      const componentLinkCount =
        reconciledComponentLinks !== undefined
          ? reconciledComponentLinks.length
          : currentVmLinks.length;
      if (reconciledComponentLinks !== undefined) {
        await this.replaceVmComponentLinks(
          tx,
          id,
          reconciledComponentLinks,
          currentVmLinks,
        );
      }
      const updated = await tx.vmInventory.update({
        where: { id },
        data: {
          systemName,
          environment: nextEnvironment,
          owner,
          businessUnit,
          slaTier,
          serviceRole,
          criticality,
          description,
          notes,
          tags,
          discoveryState:
            completeness.missingFields.length > 0 || componentLinkCount === 0
              ? VmDiscoveryState.NEEDS_CONTEXT
              : VmDiscoveryState.READY_TO_PROMOTE,
          ...(guestAccounts !== undefined
            ? {
                guestAccounts: {
                  deleteMany: {},
                  create: guestAccounts,
                },
              }
            : {}),
        },
        include: VM_INVENTORY_INCLUDE,
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_VM,
          targetId: id,
          details: `Updated VM inventory curation: ${updated.name} (moid: ${updated.moid})`,
        },
      });
      return updated;
    });

    return this.mapInventory(updated);
  }

  async archiveInventory(
    id: string,
    userId: string,
    _lifecycleState?: VmLifecycleState,
  ) {
    void _lifecycleState;
    this.ensureSeedData();
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "VmInventory" WHERE id = ${id} FOR UPDATE`;
      const current = await tx.vmInventory.findUnique({
        where: { id },
        select: { id: true, lifecycleState: true },
      });
      if (!current) throw new NotFoundException(`VM inventory ${id} not found`);
      if (current.lifecycleState === VmLifecycleState.ARCHIVED) return;
      await tx.vmInventory.update({
        where: { id },
        data: {
          lifecycleState: VmLifecycleState.ARCHIVED,
          lifecycleStateBeforeArchive: current.lifecycleState,
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.ARCHIVE_VM,
          targetId: id,
          details: JSON.stringify({ status: VmLifecycleState.ARCHIVED }),
        },
      });
    });
    return { success: true };
  }

  async restoreInventory(id: string, userId: string) {
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "VmInventory" WHERE id = ${id} FOR UPDATE`;
      const current = await tx.vmInventory.findUnique({
        where: { id },
        select: {
          id: true,
          lifecycleState: true,
          lifecycleStateBeforeArchive: true,
          syncState: true,
        },
      });
      if (!current) throw new NotFoundException(`VM inventory ${id} not found`);
      if (current.lifecycleState !== VmLifecycleState.ARCHIVED) {
        throw new BadRequestException('Only archived VMs can be restored.');
      }
      const lifecycleState =
        current.syncState === 'Missing from source'
          ? VmLifecycleState.DELETED_IN_VCENTER
          : current.lifecycleStateBeforeArchive === VmLifecycleState.DRAFT
            ? VmLifecycleState.DRAFT
            : VmLifecycleState.ACTIVE;
      const updated = await tx.vmInventory.update({
        where: { id },
        data: { lifecycleState, lifecycleStateBeforeArchive: null },
        include: VM_INVENTORY_INCLUDE,
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.RESTORE_VM,
          targetId: id,
          details: JSON.stringify({ status: lifecycleState, restored: true }),
        },
      });
      return updated;
    });
    return this.mapInventory(updated);
  }

  async revealGuestAccountPassword(id: string, userId: string) {
    const account = await this.prisma.vmGuestAccount.findUnique({
      where: { id },
    });

    if (!account) {
      throw new NotFoundException(`VM Guest Account ${id} not found`);
    }

    if (!account.encryptedPassword) {
      throw new BadRequestException('No password set for this account');
    }

    const hostVmId = account.inventoryId || account.discoveryId;

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.VIEW_PASSWORD,
        targetId: id,
        details: `Revealed password for VM guest account ${account.username} on VM ${hostVmId}`,
      },
    });

    return {
      password: this.credentialsService.decrypt(account.encryptedPassword),
    };
  }

  async recordGuestAccountCopy(id: string, userId: string) {
    const account = await this.prisma.vmGuestAccount.findUnique({
      where: { id },
      select: {
        id: true,
        username: true,
        inventoryId: true,
        discoveryId: true,
      },
    });
    if (!account)
      throw new NotFoundException(`VM Guest Account ${id} not found`);
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.COPY_PASSWORD,
        targetId: id,
        details: JSON.stringify({
          username: account.username,
          vmId: account.inventoryId || account.discoveryId,
        }),
      },
    });
    return { recorded: true };
  }
}
