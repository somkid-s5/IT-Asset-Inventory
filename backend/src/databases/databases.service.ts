import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  ApplicationStatus,
  AssetStatus,
  DatabaseAccountScope,
  DatabaseStatus,
  Prisma,
  VmLifecycleState,
} from '../generated/prisma/client';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { evaluateDatabaseCompleteness } from '../data-quality/completeness';
import { CreateDatabaseDto } from './dto/create-database.dto';
import { UpdateDatabaseDto } from './dto/update-database.dto';
import { LogicalDatabaseDto } from './dto/logical-database.dto';
import {
  assertLifecycleWriteAllowed,
  getRestoreStatus,
} from '../common/lifecycle-policy';
import { lockTopologyWrites } from '../common/topology-write-lock';

type DatabaseWithAccounts = Prisma.DatabaseInventoryGetPayload<{
  include: {
    accounts: {
      include: { logicalDatabases: { select: { id: true; name: true } } };
    };
    logicalDatabases: {
      include: {
        components: {
          select: {
            id: true;
            name: true;
            environment: {
              select: {
                id: true;
                name: true;
                application: { select: { id: true; name: true } };
              };
            };
          };
        };
      };
    };
    documentLinks: {
      include: {
        document: { select: { id: true; title: true; updatedAt: true } };
      };
    };
    hostAsset: { select: { id: true; name: true; assetId: true } };
    hostVm: { select: { id: true; name: true; systemName: true } };
    createdByUser: true;
  };
}>;

@Injectable()
export class DatabasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentialsService: CredentialsService,
  ) {}

  private sanitizeText(value?: string | null) {
    return value?.trim() || null;
  }

  private getOperationalClientIps(dto: {
    operationalClientIps?: string[];
    linkedApps?: string[];
  }) {
    return (dto.operationalClientIps ?? dto.linkedApps ?? [])
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  private normalizeEnvironment(
    value?: string | null,
    existing?: string | null,
  ) {
    const normalized = this.sanitizeText(value)?.toUpperCase() ?? null;
    if (!normalized) return null;
    if (['PROD', 'UAT', 'TEST'].includes(normalized)) return normalized;
    if (existing && normalized === existing.trim().toUpperCase())
      return existing;
    throw new BadRequestException(
      'Database environment must be one of PROD, UAT, or TEST.',
    );
  }

  private buildAccounts(accounts: CreateDatabaseDto['accounts']) {
    return (accounts ?? [])
      .filter((account) => account.username.trim())
      .map((account) => {
        if (!account.password) {
          throw new BadRequestException(
            `Password is required for new database account ${account.username.trim()}`,
          );
        }
        const logicalDatabaseIds = [
          ...new Set(account.logicalDatabaseIds ?? []),
        ];
        const scope =
          account.scope ??
          (logicalDatabaseIds.length > 0
            ? DatabaseAccountScope.LOGICAL_DATABASES
            : DatabaseAccountScope.INSTANCE);
        return {
          username: account.username.trim(),
          role: this.sanitizeText(account.role),
          encryptedPassword: this.credentialsService.encrypt(account.password),
          privileges: (account.privileges ?? [])
            .map((privilege) => privilege.trim())
            .filter(Boolean),
          note: this.sanitizeText(account.note),
          scope,
        };
      });
  }

  private async validateLogicalDatabaseScopes(
    databaseId: string | undefined,
    accounts: CreateDatabaseDto['accounts'],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const ids = new Set<string>();
    for (const account of accounts ?? []) {
      const logicalDatabaseIds = [...new Set(account.logicalDatabaseIds ?? [])];
      const scope =
        account.scope ??
        (logicalDatabaseIds.length > 0
          ? DatabaseAccountScope.LOGICAL_DATABASES
          : DatabaseAccountScope.INSTANCE);

      if (
        scope === DatabaseAccountScope.INSTANCE &&
        logicalDatabaseIds.length > 0
      ) {
        throw new BadRequestException(
          `Instance-wide account ${account.username.trim()} cannot select Logical Databases`,
        );
      }
      if (
        scope === DatabaseAccountScope.LOGICAL_DATABASES &&
        logicalDatabaseIds.length === 0
      ) {
        throw new BadRequestException(
          `Logical-database-scoped account ${account.username.trim()} must select at least one Logical Database`,
        );
      }
      logicalDatabaseIds.forEach((logicalId) => ids.add(logicalId));
    }

    if (!ids.size) return;
    if (!databaseId) {
      throw new BadRequestException(
        'Logical database scopes require a saved database inventory',
      );
    }
    const matches = await db.logicalDatabase.count({
      where: { id: { in: [...ids] }, databaseInventoryId: databaseId },
    });
    if (matches !== ids.size) {
      throw new BadRequestException(
        'Each logical database scope must belong to this database inventory',
      );
    }
  }

  private async validateHostIdentity(
    input: {
      host?: string | null;
      hostAssetId?: string | null;
      hostVmId?: string | null;
      environment?: string | null;
      existingHostAssetId?: string | null;
      existingHostVmId?: string | null;
    },
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const host = this.sanitizeText(input.host);
    const hostAssetId = this.sanitizeText(input.hostAssetId);
    const hostVmId = this.sanitizeText(input.hostVmId);
    const environment = this.sanitizeText(input.environment)?.toUpperCase();
    const existingHostAssetId = this.sanitizeText(input.existingHostAssetId);
    const existingHostVmId = this.sanitizeText(input.existingHostVmId);

    if (hostAssetId && hostVmId) {
      throw new BadRequestException(
        'Choose either a Host Asset or Host VM, not both.',
      );
    }
    if (!host && !hostAssetId && !hostVmId) {
      throw new BadRequestException(
        'Database identity requires a host name, Host Asset, or Host VM.',
      );
    }
    if (hostAssetId) {
      if ('$queryRaw' in db) {
        await db.$queryRaw`SELECT id FROM "Asset" WHERE id = ${hostAssetId} FOR UPDATE`;
      }
      const asset = await db.asset.findUnique({
        where: { id: hostAssetId },
        select: { id: true, status: true },
      });
      if (!asset) {
        throw new BadRequestException(
          `Host Asset ${hostAssetId} was not found.`,
        );
      }
      if (
        asset.status === AssetStatus.ARCHIVED &&
        existingHostAssetId !== hostAssetId
      ) {
        throw new BadRequestException(
          `Archived Host Asset ${hostAssetId} cannot be newly selected.`,
        );
      }
    }
    if (hostVmId) {
      if ('$queryRaw' in db) {
        await db.$queryRaw`SELECT id FROM "VmInventory" WHERE id = ${hostVmId} FOR UPDATE`;
      }
      const vm = await db.vmInventory.findUnique({
        where: { id: hostVmId },
        select: { id: true, environment: true, lifecycleState: true },
      });
      if (!vm) {
        throw new BadRequestException(`Host VM ${hostVmId} was not found.`);
      }
      if (
        vm.lifecycleState === VmLifecycleState.ARCHIVED &&
        existingHostVmId !== hostVmId
      ) {
        throw new BadRequestException(
          `Archived Host VM ${hostVmId} cannot be newly selected.`,
        );
      }
      if ((environment ?? null) !== (vm.environment ?? null)) {
        throw new BadRequestException(
          `Database environment ${environment ?? 'Unknown'} must match Host VM environment ${vm.environment ?? 'Unknown'}.`,
        );
      }
    }

    return { host, hostAssetId, hostVmId };
  }

  private async validateLogicalDatabaseComponentSelection(
    databaseEnvironment: string | null | undefined,
    componentIds: string[] | undefined,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const ids = [...new Set(componentIds ?? [])].filter(Boolean);
    if (!ids.length) return;

    const selected = await db.applicationComponent.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        environment: { select: { id: true } },
      },
    });
    const environmentIds = [
      ...new Set(selected.map((component) => component.environment.id)),
    ].sort();
    for (const environmentId of environmentIds) {
      await db.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${environmentId} FOR UPDATE`;
    }

    const components = await db.applicationComponent.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        environment: {
          select: {
            id: true,
            name: true,
            noDatabase: true,
            application: { select: { status: true } },
          },
        },
      },
    });
    if (components.length !== ids.length) {
      throw new BadRequestException(
        'Logical database component links must reference existing application components',
      );
    }

    const archived = components.find(
      (component) =>
        component.environment.application.status === ApplicationStatus.ARCHIVED,
    );
    if (archived) {
      throw new BadRequestException(
        `Archived Application Component ${archived.id} cannot be newly selected.`,
      );
    }

    const noDatabase = components.find(
      (component) => component.environment.noDatabase,
    );
    if (noDatabase) {
      throw new BadRequestException(
        `Application Component ${noDatabase.id} belongs to a No Database environment.`,
      );
    }

    const environment = databaseEnvironment?.trim().toUpperCase() || null;
    if (!environment) {
      throw new BadRequestException(
        'Database environment is required before linking Application Components.',
      );
    }
    const mismatch = components.find(
      (component) => component.environment.name !== environment,
    );
    if (mismatch) {
      throw new BadRequestException(
        `Logical Database component ${mismatch.id} must use the Database environment ${environment}.`,
      );
    }
  }

  private async validateExistingLogicalDatabaseTopology(
    databaseId: string,
    databaseEnvironment: string | null,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const selected = await db.logicalDatabase.findMany({
      where: { databaseInventoryId: databaseId },
      select: {
        components: {
          select: { environment: { select: { id: true } } },
        },
      },
    });
    const environmentIds = [
      ...new Set(
        selected
          .flatMap((logical) => logical.components)
          .map((component) => component.environment.id),
      ),
    ].sort();
    for (const environmentId of environmentIds) {
      await db.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${environmentId} FOR UPDATE`;
    }
    const logicalDatabases = await db.logicalDatabase.findMany({
      where: { databaseInventoryId: databaseId },
      select: {
        components: {
          select: {
            id: true,
            environment: { select: { id: true, name: true } },
          },
        },
      },
    });
    const environment = databaseEnvironment?.trim().toUpperCase() || null;
    const mismatch = logicalDatabases
      .flatMap((logical) => logical.components)
      .find(
        (component) =>
          !environment || component.environment.name !== environment,
      );
    if (mismatch) {
      throw new BadRequestException(
        `Database environment ${environment} must match every linked Application Component environment.`,
      );
    }
  }

  private validateAccountUsernames(accounts: CreateDatabaseDto['accounts']) {
    const usernames = (accounts ?? [])
      .map((account) => account.username.trim())
      .filter(Boolean);
    if (new Set(usernames).size !== usernames.length) {
      throw new BadRequestException(
        'Database account usernames must be unique within an Instance.',
      );
    }
  }

  private async syncLogicalDatabases(
    databaseId: string,
    names: string[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const desired = [
      ...new Set(names.map((name) => name.trim()).filter(Boolean)),
    ];
    const existing = await db.logicalDatabase.findMany({
      where: { databaseInventoryId: databaseId },
      select: {
        id: true,
        name: true,
        status: true,
      },
    });
    const existingByName = new Map(existing.map((item) => [item.name, item]));

    for (const name of desired) {
      const current = existingByName.get(name);
      if (!current) {
        await db.logicalDatabase.create({
          data: { databaseInventoryId: databaseId, name },
        });
        continue;
      }
      if (current.status === DatabaseStatus.ARCHIVED) {
        throw new ConflictException(
          `Logical Database "${name}" is archived. Restore it explicitly before including it in the Database metadata.`,
        );
      }
    }

    const desiredSet = new Set(desired);
    for (const item of existing) {
      if (
        !desiredSet.has(item.name) &&
        item.status !== DatabaseStatus.ARCHIVED
      ) {
        await db.logicalDatabase.update({
          where: { id: item.id },
          data: { status: DatabaseStatus.ARCHIVED },
        });
      }
    }
  }

  private toListItem(database: DatabaseWithAccounts) {
    const quality = evaluateDatabaseCompleteness({
      host: database.host,
      hostAssetId: database.hostAssetId,
      hostVmId: database.hostVmId,
      ipAddress: database.ipAddress,
      owner: database.owner,
      environment: database.environment,
      backupPolicy: database.backupPolicy,
      accountCount: database.accounts.length,
    });

    return {
      id: database.id,
      name: database.name,
      engine: database.engine,
      version: database.version,
      environment: database.environment,
      host: database.host,
      ipAddress: database.ipAddress,
      port: database.port,
      serviceName: database.serviceName,
      owner: database.owner,
      backupPolicy: database.backupPolicy,
      replication: database.replication,
      operationalClientIps: database.linkedApps,
      maintenanceWindow: database.maintenanceWindow,
      status: database.status,
      note: database.note,
      responsibleParty: database.responsibleParty,
      hostAsset: database.hostAsset,
      hostVm: database.hostVm,
      quality,
      documentLinks: database.documentLinks.map(({ document }) => document),
      accountsCount: database.accounts.length,
      logicalDatabases: database.logicalDatabases.map((logicalDatabase) => ({
        id: logicalDatabase.id,
        name: logicalDatabase.name,
        description: logicalDatabase.description,
        status: logicalDatabase.status,
        componentIds: logicalDatabase.components.map(
          (component) => component.id,
        ),
        components: logicalDatabase.components.map((component) => ({
          id: component.id,
          name: component.name,
          environment: {
            id: component.environment.id,
            name: component.environment.name,
          },
          application: component.environment.application,
        })),
      })),
      createdAt: database.createdAt,
      updatedAt: database.updatedAt,
    };
  }

  private toDetail(database: DatabaseWithAccounts) {
    return {
      ...this.toListItem(database),
      accounts: database.accounts.map((account) => ({
        id: account.id,
        username: account.username,
        role: account.role,
        hasPassword: !!account.encryptedPassword,
        privileges: account.privileges,
        note: account.note,
        scope: account.scope,
        logicalDatabaseIds: account.logicalDatabases.map(
          (logical) => logical.id,
        ),
        logicalDatabaseNames: account.logicalDatabases.map(
          (logical) => logical.name,
        ),
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
      })),
    };
  }

  async create(createDatabaseDto: CreateDatabaseDto, userId: string) {
    if (createDatabaseDto.status === DatabaseStatus.ARCHIVED) {
      throw new BadRequestException(
        'Create the Database first, then use the dedicated archive action.',
      );
    }
    this.validateAccountUsernames(createDatabaseDto.accounts);
    await this.validateLogicalDatabaseScopes(
      undefined,
      createDatabaseDto.accounts,
    );
    const environment = this.normalizeEnvironment(
      createDatabaseDto.environment,
    );
    const accountCreates = this.buildAccounts(createDatabaseDto.accounts);

    const created = await this.prisma.$transaction(async (tx) => {
      const hostIdentity = await this.validateHostIdentity(
        {
          host: createDatabaseDto.host,
          hostAssetId: createDatabaseDto.hostAssetId,
          hostVmId: createDatabaseDto.hostVmId,
          environment,
        },
        tx,
      );
      const created = await tx.databaseInventory.create({
        data: {
          name: createDatabaseDto.name.trim(),
          engine: createDatabaseDto.engine.trim(),
          version: this.sanitizeText(createDatabaseDto.version),
          environment,
          host: hostIdentity.host,
          ipAddress: this.sanitizeText(createDatabaseDto.ipAddress),
          port: this.sanitizeText(createDatabaseDto.port),
          serviceName: this.sanitizeText(createDatabaseDto.serviceName),
          owner: this.sanitizeText(createDatabaseDto.owner),
          backupPolicy: this.sanitizeText(createDatabaseDto.backupPolicy),
          replication: this.sanitizeText(createDatabaseDto.replication),
          linkedApps: this.getOperationalClientIps(createDatabaseDto),
          maintenanceWindow: this.sanitizeText(
            createDatabaseDto.maintenanceWindow,
          ),
          status: createDatabaseDto.status
            ? (this.sanitizeText(createDatabaseDto.status) as DatabaseStatus)
            : undefined,
          note: this.sanitizeText(createDatabaseDto.note),
          responsibleParty: this.sanitizeText(
            createDatabaseDto.responsibleParty,
          ),
          hostAssetId: hostIdentity.hostAssetId,
          hostVmId: hostIdentity.hostVmId,
          createdByUserId: userId,
          ...(accountCreates.length
            ? {
                accounts: {
                  create: accountCreates,
                },
              }
            : {}),
          logicalDatabases: {
            create: (createDatabaseDto.logicalDatabases ?? [])
              .filter(Boolean)
              .map((name) => ({ name: name.trim() })),
          },
        },
        include: {
          accounts: {
            include: { logicalDatabases: { select: { id: true, name: true } } },
          },
          logicalDatabases: {
            include: {
              components: {
                select: {
                  id: true,
                  name: true,
                  environment: {
                    select: {
                      id: true,
                      name: true,
                      application: { select: { id: true, name: true } },
                    },
                  },
                },
              },
            },
          },
          hostAsset: { select: { id: true, name: true, assetId: true } },
          hostVm: { select: { id: true, name: true, systemName: true } },
          createdByUser: true,
          documentLinks: {
            include: {
              document: { select: { id: true, title: true, updatedAt: true } },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.CREATE_DATABASE,
          targetId: created.id,
          details: JSON.stringify({
            name: created.name,
            engine: created.engine,
            host: created.host,
            hostAssetId: created.hostAssetId,
            hostVmId: created.hostVmId,
          }),
        },
      });
      return created;
    });

    return this.toDetail(created);
  }

  async getHostOptions(q = '') {
    const query = q.trim();
    const [assets, vms] = await Promise.all([
      this.prisma.asset.findMany({
        where: {
          status: { not: 'ARCHIVED' },
          ...(query
            ? {
                OR: [
                  { name: { contains: query, mode: 'insensitive' as const } },
                  {
                    assetId: { contains: query, mode: 'insensitive' as const },
                  },
                ],
              }
            : {}),
        },
        take: 25,
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          assetId: true,
          type: true,
          location: true,
        },
      }),
      this.prisma.vmInventory.findMany({
        where: {
          lifecycleState: { not: 'ARCHIVED' },
          ...(query
            ? {
                OR: [
                  { name: { contains: query, mode: 'insensitive' as const } },
                  {
                    systemName: {
                      contains: query,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    primaryIp: {
                      contains: query,
                      mode: 'insensitive' as const,
                    },
                  },
                ],
              }
            : {}),
        },
        take: 25,
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          systemName: true,
          primaryIp: true,
          lifecycleState: true,
        },
      }),
    ]);

    return { assets, vms };
  }

  async getLogicalDatabaseOptions() {
    const logicalDatabases = await this.prisma.logicalDatabase.findMany({
      where: {
        status: { not: DatabaseStatus.ARCHIVED },
        databaseInventory: { status: { not: DatabaseStatus.ARCHIVED } },
      },
      orderBy: [{ databaseInventory: { name: 'asc' } }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        databaseInventory: { select: { id: true, name: true } },
      },
    });

    return logicalDatabases.map((logical) => ({
      id: logical.id,
      name: logical.name,
      databaseId: logical.databaseInventory.id,
      databaseName: logical.databaseInventory.name,
      label: `${logical.databaseInventory.name} · ${logical.name}`,
    }));
  }

  async findAll(
    page = 1,
    limit = 20,
    filters: {
      q?: string;
      environment?: string;
      includeArchived?: boolean;
      sortBy?: string;
      sortDir?: string;
      hostAssetId?: string;
      hostVmId?: string;
    } = {},
  ) {
    const safePage = Math.max(page, 1);
    const take = Math.min(Math.max(limit, 1), 200);
    const skip = (safePage - 1) * take;
    const q = filters.q?.trim();
    const hostAssetId = this.sanitizeText(filters.hostAssetId);
    const hostVmId = this.sanitizeText(filters.hostVmId);
    if (hostAssetId && hostVmId) {
      throw new BadRequestException(
        'Filter by a Host Asset or Host VM, not both.',
      );
    }

    const searchConditions: Prisma.DatabaseInventoryWhereInput[] = q
      ? [
          { name: { contains: q, mode: 'insensitive' } },
          { engine: { contains: q, mode: 'insensitive' } },
          { version: { contains: q, mode: 'insensitive' } },
          { environment: { contains: q, mode: 'insensitive' } },
          { host: { contains: q, mode: 'insensitive' } },
          { ipAddress: { contains: q, mode: 'insensitive' } },
          { port: { contains: q, mode: 'insensitive' } },
          { serviceName: { contains: q, mode: 'insensitive' } },
          { owner: { contains: q, mode: 'insensitive' } },
          {
            hostAsset: {
              is: { name: { contains: q, mode: 'insensitive' } },
            },
          },
          {
            hostVm: {
              is: {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { systemName: { contains: q, mode: 'insensitive' } },
                ],
              },
            },
          },
        ]
      : [];

    const baseWhere: Prisma.DatabaseInventoryWhereInput = {
      ...(filters.includeArchived
        ? {}
        : { status: { not: DatabaseStatus.ARCHIVED } }),
      ...(hostAssetId ? { hostAssetId } : {}),
      ...(hostVmId ? { hostVmId } : {}),
      ...(searchConditions.length ? { OR: searchConditions } : {}),
    };
    const where: Prisma.DatabaseInventoryWhereInput = {
      ...baseWhere,
      ...(filters.environment ? { environment: filters.environment } : {}),
    };

    const sortableFields = [
      'name',
      'engine',
      'version',
      'environment',
      'host',
      'ipAddress',
      'status',
      'createdAt',
      'updatedAt',
    ] as const;
    const sortField = sortableFields.includes(
      filters.sortBy as (typeof sortableFields)[number],
    )
      ? (filters.sortBy as (typeof sortableFields)[number])
      : 'createdAt';
    const sortDirection = filters.sortDir === 'asc' ? 'asc' : 'desc';
    const orderBy = {
      [sortField]: sortDirection,
    } as Prisma.DatabaseInventoryOrderByWithRelationInput;

    const listSelect = {
      id: true,
      name: true,
      engine: true,
      version: true,
      environment: true,
      host: true,
      ipAddress: true,
      port: true,
      serviceName: true,
      status: true,
      owner: true,
      backupPolicy: true,
      replication: true,
      maintenanceWindow: true,
      responsibleParty: true,
      linkedApps: true,
      hostAsset: { select: { id: true, name: true, assetId: true } },
      hostVm: { select: { id: true, name: true, systemName: true } },
      _count: { select: { accounts: true } },
      createdAt: true,
      updatedAt: true,
    } satisfies Prisma.DatabaseInventorySelect;

    const [databases, total, prodCount, uatCount, testCount] =
      await Promise.all([
        this.prisma.databaseInventory.findMany({
          skip,
          take,
          where,
          select: listSelect,
          orderBy,
        }),
        this.prisma.databaseInventory.count({ where }),
        this.prisma.databaseInventory.count({
          where: { ...baseWhere, environment: 'PROD' },
        }),
        this.prisma.databaseInventory.count({
          where: { ...baseWhere, environment: 'UAT' },
        }),
        this.prisma.databaseInventory.count({
          where: { ...baseWhere, environment: 'TEST' },
        }),
      ]);

    const data = databases.map((database) => {
      const evaluation = evaluateDatabaseCompleteness({
        host: database.host,
        hostAssetId: database.hostAsset?.id,
        hostVmId: database.hostVm?.id,
        ipAddress: database.ipAddress,
        owner: database.owner,
        environment: database.environment,
        backupPolicy: database.backupPolicy,
        accountCount: database._count.accounts,
      });
      return {
        id: database.id,
        name: database.name,
        engine: database.engine,
        version: database.version,
        environment: database.environment,
        host: database.host,
        ipAddress: database.ipAddress,
        port: database.port,
        serviceName: database.serviceName,
        status: database.status,
        owner: database.owner,
        backupPolicy: database.backupPolicy,
        replication: database.replication,
        maintenanceWindow: database.maintenanceWindow,
        responsibleParty: database.responsibleParty,
        operationalClientIps: database.linkedApps,
        hostAsset: database.hostAsset,
        hostVm: database.hostVm,
        accountsCount: database._count.accounts,
        needsContext: evaluation.needsContext,
        contextIssues: evaluation.missingFields,
        contextReasons: evaluation.reasons,
        createdAt: database.createdAt,
        updatedAt: database.updatedAt,
      };
    });

    return {
      data,
      total,
      page: safePage,
      limit: take,
      totalPages: Math.ceil(total / take),
      environmentCounts: {
        ALL: await this.prisma.databaseInventory.count({ where: baseWhere }),
        PROD: prodCount,
        UAT: uatCount,
        TEST: testCount,
      },
    };
  }

  async getDataQualitySummary() {
    const databases = await this.prisma.databaseInventory.findMany({
      where: { status: { not: DatabaseStatus.ARCHIVED } },
      select: {
        id: true,
        name: true,
        engine: true,
        host: true,
        hostAssetId: true,
        hostVmId: true,
        ipAddress: true,
        owner: true,
        environment: true,
        backupPolicy: true,
        accounts: { select: { id: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const evaluations = databases.map((database) => ({
      database,
      evaluation: evaluateDatabaseCompleteness({
        host: database.host,
        hostAssetId: database.hostAssetId,
        hostVmId: database.hostVmId,
        ipAddress: database.ipAddress,
        owner: database.owner,
        environment: database.environment,
        backupPolicy: database.backupPolicy,
        accountCount: database.accounts.length,
      }),
    }));

    const issues = evaluations.flatMap(({ database, evaluation }) =>
      evaluation.needsContext
        ? [
            {
              id: database.id,
              name: database.name,
              engine: database.engine,
              issues: evaluation.missingFields,
              reasons: evaluation.reasons,
            },
          ]
        : [],
    );

    return {
      totalDatabases: databases.length,
      completeDatabases: databases.length - issues.length,
      issueCount: issues.length,
      issues,
      operationalIssues: [],
      operationalIssueCount: 0,
    };
  }

  async findOne(id: string) {
    const database = await this.prisma.databaseInventory.findUnique({
      where: { id },
      include: {
        accounts: {
          include: { logicalDatabases: { select: { id: true, name: true } } },
        },
        logicalDatabases: {
          include: {
            components: {
              select: {
                id: true,
                name: true,
                environment: {
                  select: {
                    id: true,
                    name: true,
                    application: { select: { id: true, name: true } },
                  },
                },
              },
            },
          },
        },
        hostAsset: { select: { id: true, name: true, assetId: true } },
        hostVm: { select: { id: true, name: true, systemName: true } },
        createdByUser: true,
        documentLinks: {
          include: {
            document: { select: { id: true, title: true, updatedAt: true } },
          },
        },
      },
    });

    if (!database) {
      throw new NotFoundException(`Database ${id} not found`);
    }

    return this.toDetail(database);
  }

  private async prepareAccountMutation(
    databaseId: string,
    accounts: UpdateDatabaseDto['accounts'],
    removedAccountIds: string[] | undefined,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    if (accounts === undefined && removedAccountIds === undefined)
      return undefined;

    const existing = await db.databaseAccount.findMany({
      where: { databaseInventoryId: databaseId },
      select: { id: true, username: true },
    });
    const existingById = new Map(
      existing.map((account) => [account.id, account]),
    );
    const removedIds = [...new Set(removedAccountIds ?? [])];
    const removedSet = new Set(removedIds);

    for (const removedId of removedIds) {
      if (!existingById.has(removedId)) {
        throw new BadRequestException(
          `Database account ${removedId} does not belong to this Instance.`,
        );
      }
    }

    const incoming = accounts ?? [];
    this.validateAccountUsernames(incoming);
    const incomingIds = new Set<string>();
    for (const account of incoming) {
      if (!account.id) continue;
      if (incomingIds.has(account.id)) {
        throw new BadRequestException(
          `Database account ${account.id} was submitted more than once.`,
        );
      }
      incomingIds.add(account.id);
      if (!existingById.has(account.id)) {
        throw new BadRequestException(
          `Database account ${account.id} does not belong to this Instance.`,
        );
      }
      if (removedSet.has(account.id)) {
        throw new BadRequestException(
          `Database account ${account.id} cannot be updated and removed in the same request.`,
        );
      }
    }

    const finalUsernames = new Map<string, string>();
    for (const existingAccount of existing) {
      if (!removedSet.has(existingAccount.id)) {
        finalUsernames.set(existingAccount.id, existingAccount.username);
      }
    }
    incoming.forEach((account, index) => {
      finalUsernames.set(account.id ?? `new:${index}`, account.username.trim());
    });
    const usernames = [...finalUsernames.values()].filter(Boolean);
    if (new Set(usernames).size !== usernames.length) {
      throw new BadRequestException(
        'Database account usernames must be unique within an Instance.',
      );
    }

    const updates: Array<{
      where: { id: string };
      data: Prisma.DatabaseAccountUpdateWithoutDatabaseInventoryInput;
    }> = [];
    const creates: Prisma.DatabaseAccountCreateWithoutDatabaseInventoryInput[] =
      [];

    for (const account of incoming) {
      const logicalDatabaseIds = [...new Set(account.logicalDatabaseIds ?? [])];
      const scope =
        account.scope ??
        (logicalDatabaseIds.length > 0
          ? DatabaseAccountScope.LOGICAL_DATABASES
          : DatabaseAccountScope.INSTANCE);
      const common = {
        username: account.username.trim(),
        role: this.sanitizeText(account.role),
        privileges: (account.privileges ?? [])
          .map((privilege) => privilege.trim())
          .filter(Boolean),
        note: this.sanitizeText(account.note),
        scope,
      };

      if (account.id) {
        updates.push({
          where: { id: account.id },
          data: {
            ...common,
            ...(account.password
              ? {
                  encryptedPassword: this.credentialsService.encrypt(
                    account.password,
                  ),
                }
              : {}),
            logicalDatabases: {
              set:
                scope === DatabaseAccountScope.LOGICAL_DATABASES
                  ? logicalDatabaseIds.map((id) => ({ id }))
                  : [],
            },
          },
        });
      } else {
        if (!account.password) {
          throw new BadRequestException(
            `Password is required for new database account ${account.username.trim()}`,
          );
        }
        creates.push({
          ...common,
          encryptedPassword: this.credentialsService.encrypt(account.password),
          ...(scope === DatabaseAccountScope.LOGICAL_DATABASES
            ? {
                logicalDatabases: {
                  connect: logicalDatabaseIds.map((id) => ({ id })),
                },
              }
            : {}),
        });
      }
    }

    if (!removedIds.length && !updates.length && !creates.length)
      return undefined;
    return {
      ...(removedIds.length ? { deleteMany: { id: { in: removedIds } } } : {}),
      ...(updates.length ? { update: updates } : {}),
      ...(creates.length ? { create: creates } : {}),
    };
  }

  async update(
    id: string,
    updateDatabaseDto: UpdateDatabaseDto,
    userId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "DatabaseInventory" WHERE id = ${id} FOR UPDATE`;
      const current = await tx.databaseInventory.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          environment: true,
          host: true,
          hostAssetId: true,
          hostVmId: true,
        },
      });
      if (!current) throw new NotFoundException(`Database ${id} not found`);
      assertLifecycleWriteAllowed(
        'Database',
        current.status ?? DatabaseStatus.ACTIVE,
        DatabaseStatus.ARCHIVED,
        updateDatabaseDto.status,
      );
      const environment =
        updateDatabaseDto.environment !== undefined
          ? this.normalizeEnvironment(
              updateDatabaseDto.environment,
              current.environment,
            )
          : current.environment;
      await this.validateLogicalDatabaseScopes(
        id,
        updateDatabaseDto.accounts,
        tx,
      );
      const hostIdentity = await this.validateHostIdentity(
        {
          host:
            updateDatabaseDto.host !== undefined
              ? updateDatabaseDto.host
              : current.host,
          hostAssetId:
            updateDatabaseDto.hostAssetId !== undefined
              ? updateDatabaseDto.hostAssetId
              : current.hostAssetId,
          hostVmId:
            updateDatabaseDto.hostVmId !== undefined
              ? updateDatabaseDto.hostVmId
              : current.hostVmId,
          environment,
          existingHostAssetId: current.hostAssetId,
          existingHostVmId: current.hostVmId,
        },
        tx,
      );
      if (environment !== current.environment) {
        await this.validateExistingLogicalDatabaseTopology(id, environment, tx);
      }
      const accountMutation = await this.prepareAccountMutation(
        id,
        updateDatabaseDto.accounts,
        updateDatabaseDto.removedAccountIds,
        tx,
      );
      const updated = await tx.databaseInventory.update({
        where: { id },
        data: {
          ...(updateDatabaseDto.name !== undefined
            ? { name: updateDatabaseDto.name.trim() }
            : {}),
          ...(updateDatabaseDto.engine !== undefined
            ? { engine: updateDatabaseDto.engine.trim() }
            : {}),
          ...(updateDatabaseDto.version !== undefined
            ? { version: this.sanitizeText(updateDatabaseDto.version) }
            : {}),
          ...(updateDatabaseDto.environment !== undefined
            ? {
                environment,
              }
            : {}),
          host: hostIdentity.host,
          hostAssetId: hostIdentity.hostAssetId,
          hostVmId: hostIdentity.hostVmId,
          ...(updateDatabaseDto.ipAddress !== undefined
            ? { ipAddress: this.sanitizeText(updateDatabaseDto.ipAddress) }
            : {}),
          ...(updateDatabaseDto.port !== undefined
            ? { port: this.sanitizeText(updateDatabaseDto.port) }
            : {}),
          ...(updateDatabaseDto.serviceName !== undefined
            ? { serviceName: this.sanitizeText(updateDatabaseDto.serviceName) }
            : {}),
          ...(updateDatabaseDto.owner !== undefined
            ? { owner: this.sanitizeText(updateDatabaseDto.owner) }
            : {}),
          ...(updateDatabaseDto.backupPolicy !== undefined
            ? {
                backupPolicy: this.sanitizeText(updateDatabaseDto.backupPolicy),
              }
            : {}),
          ...(updateDatabaseDto.replication !== undefined
            ? { replication: this.sanitizeText(updateDatabaseDto.replication) }
            : {}),
          ...(updateDatabaseDto.operationalClientIps !== undefined ||
          updateDatabaseDto.linkedApps !== undefined
            ? {
                linkedApps: this.getOperationalClientIps(updateDatabaseDto),
              }
            : {}),
          ...(updateDatabaseDto.maintenanceWindow !== undefined
            ? {
                maintenanceWindow: this.sanitizeText(
                  updateDatabaseDto.maintenanceWindow,
                ),
              }
            : {}),
          ...(updateDatabaseDto.status !== undefined
            ? { status: updateDatabaseDto.status }
            : {}),
          ...(updateDatabaseDto.note !== undefined
            ? { note: this.sanitizeText(updateDatabaseDto.note) }
            : {}),
          ...(updateDatabaseDto.responsibleParty !== undefined
            ? {
                responsibleParty: this.sanitizeText(
                  updateDatabaseDto.responsibleParty,
                ),
              }
            : {}),
          ...(accountMutation ? { accounts: accountMutation } : {}),
        },
        include: {
          accounts: {
            include: { logicalDatabases: { select: { id: true, name: true } } },
          },
          logicalDatabases: {
            include: {
              components: {
                select: {
                  id: true,
                  name: true,
                  environment: {
                    select: {
                      id: true,
                      name: true,
                      application: { select: { id: true, name: true } },
                    },
                  },
                },
              },
            },
          },
          hostAsset: { select: { id: true, name: true, assetId: true } },
          hostVm: { select: { id: true, name: true, systemName: true } },
          createdByUser: true,
          documentLinks: {
            include: {
              document: { select: { id: true, title: true, updatedAt: true } },
            },
          },
        },
      });

      if (updateDatabaseDto.logicalDatabases !== undefined) {
        await this.syncLogicalDatabases(
          id,
          updateDatabaseDto.logicalDatabases,
          tx,
        );
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_DATABASE,
          targetId: updated.id,
          details: JSON.stringify({
            name: updated.name,
            engine: updated.engine,
          }),
        },
      });
      return updated;
    });

    return this.findOne(id);
  }

  async remove(id: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "DatabaseInventory" WHERE id = ${id} FOR UPDATE`;
      const db = await tx.databaseInventory.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          host: true,
          status: true,
        },
      });
      if (!db) throw new NotFoundException(`Database ${id} not found`);
      if (db.status === DatabaseStatus.ARCHIVED) {
        throw new ConflictException('Database is already archived.');
      }
      const archived = await tx.databaseInventory.update({
        where: { id },
        data: {
          status: DatabaseStatus.ARCHIVED,
          statusBeforeArchive: db.status,
          statusWasUnknownBeforeArchive: db.status === null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.ARCHIVE_DATABASE,
          targetId: id,
          details: JSON.stringify({ name: db.name, host: db.host }),
        },
      });
      return archived;
    });
  }

  async restore(id: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "DatabaseInventory" WHERE id = ${id} FOR UPDATE`;
      const archived = await tx.databaseInventory.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          status: true,
          statusBeforeArchive: true,
          statusWasUnknownBeforeArchive: true,
        },
      });
      if (!archived) throw new NotFoundException(`Database ${id} not found`);
      if (archived.status !== DatabaseStatus.ARCHIVED) {
        throw new ConflictException('Database is not archived.');
      }
      const status = archived.statusWasUnknownBeforeArchive
        ? null
        : getRestoreStatus(
            archived.statusBeforeArchive,
            DatabaseStatus.ARCHIVED,
            DatabaseStatus.ACTIVE,
          );
      await tx.databaseInventory.update({
        where: { id },
        data: {
          status,
          statusBeforeArchive: null,
          statusWasUnknownBeforeArchive: false,
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.RESTORE_DATABASE,
          targetId: id,
          details: JSON.stringify({
            name: archived.name,
            status,
            restored: true,
          }),
        },
      });
    });
    return this.findOne(id);
  }

  async createLogicalDatabase(
    id: string,
    dto: LogicalDatabaseDto,
    userId: string,
  ) {
    const logical = await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "DatabaseInventory" WHERE id = ${id} FOR UPDATE`;
      const database = await tx.databaseInventory.findUnique({
        where: { id },
        select: { id: true, environment: true, status: true },
      });
      if (!database) throw new NotFoundException(`Database ${id} not found`);
      if (database.status === DatabaseStatus.ARCHIVED) {
        throw new ConflictException(
          'Archived Database records are read-only until restored.',
        );
      }
      await this.validateLogicalDatabaseComponentSelection(
        database.environment,
        dto.componentIds,
        tx,
      );
      const logical = await tx.logicalDatabase.create({
        data: {
          databaseInventoryId: id,
          name: dto.name.trim(),
          description: this.sanitizeText(dto.description),
          ...(dto.componentIds?.length
            ? {
                components: {
                  connect: dto.componentIds.map((componentId) => ({
                    id: componentId,
                  })),
                },
              }
            : {}),
        },
        include: {
          components: {
            select: {
              id: true,
              name: true,
              environment: {
                select: {
                  id: true,
                  name: true,
                  application: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_DATABASE,
          targetId: id,
          details: JSON.stringify({ logicalDatabase: logical.name }),
        },
      });
      return logical;
    });
    return logical;
  }

  async updateLogicalDatabase(
    id: string,
    logicalId: string,
    dto: LogicalDatabaseDto,
    userId: string,
  ) {
    const logical = await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "DatabaseInventory" WHERE id = ${id} FOR UPDATE`;
      const database = await tx.databaseInventory.findUnique({
        where: { id },
        select: { id: true, environment: true, status: true },
      });
      if (!database) throw new NotFoundException(`Database ${id} not found`);
      if (database.status === DatabaseStatus.ARCHIVED) {
        throw new ConflictException(
          'Archived Database records are read-only until restored.',
        );
      }
      await tx.$queryRaw`SELECT id FROM "LogicalDatabase" WHERE id = ${logicalId} AND "databaseInventoryId" = ${id} FOR UPDATE`;
      const existing = await tx.logicalDatabase.findFirst({
        where: { id: logicalId, databaseInventoryId: id },
      });
      if (!existing)
        throw new NotFoundException(`Logical database ${logicalId} not found`);
      if (existing.status === DatabaseStatus.ARCHIVED) {
        throw new ConflictException(
          'Archived Logical Databases are read-only until restored.',
        );
      }
      await this.validateLogicalDatabaseComponentSelection(
        database.environment,
        dto.componentIds,
        tx,
      );
      const logical = await tx.logicalDatabase.update({
        where: { id: logicalId },
        data: {
          name: dto.name.trim(),
          description: this.sanitizeText(dto.description),
          ...(dto.componentIds
            ? {
                components: {
                  set: dto.componentIds.map((componentId) => ({
                    id: componentId,
                  })),
                },
              }
            : {}),
        },
        include: {
          components: {
            select: {
              id: true,
              name: true,
              environment: {
                select: {
                  id: true,
                  name: true,
                  application: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_DATABASE,
          targetId: id,
          details: JSON.stringify({ logicalDatabase: logical.name }),
        },
      });
      return logical;
    });
    return logical;
  }

  async deleteLogicalDatabase(id: string, logicalId: string, userId: string) {
    const archived = await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "DatabaseInventory" WHERE id = ${id} FOR UPDATE`;
      const database = await tx.databaseInventory.findUnique({
        where: { id },
        select: { id: true, status: true },
      });
      if (!database) throw new NotFoundException(`Database ${id} not found`);
      if (database.status === DatabaseStatus.ARCHIVED) {
        throw new ConflictException(
          'Restore the parent Database before changing a Logical Database.',
        );
      }
      await tx.$queryRaw`SELECT id FROM "LogicalDatabase" WHERE id = ${logicalId} AND "databaseInventoryId" = ${id} FOR UPDATE`;
      const existing = await tx.logicalDatabase.findFirst({
        where: { id: logicalId, databaseInventoryId: id },
      });
      if (!existing)
        throw new NotFoundException(`Logical database ${logicalId} not found`);
      if (existing.status === DatabaseStatus.ARCHIVED) {
        throw new ConflictException('Logical Database is already archived.');
      }
      const archived = await tx.logicalDatabase.update({
        where: { id: logicalId },
        data: { status: DatabaseStatus.ARCHIVED },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_DATABASE,
          targetId: id,
          details: JSON.stringify({
            logicalDatabase: existing.name,
            archived: true,
          }),
        },
      });
      return archived;
    });
    return archived;
  }

  async restoreLogicalDatabase(id: string, logicalId: string, userId: string) {
    const restored = await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "DatabaseInventory" WHERE id = ${id} FOR UPDATE`;
      const database = await tx.databaseInventory.findUnique({
        where: { id },
        select: { id: true, status: true, environment: true },
      });
      if (!database) throw new NotFoundException(`Database ${id} not found`);
      if (database.status === DatabaseStatus.ARCHIVED) {
        throw new ConflictException(
          'Restore the parent Database before restoring its Logical Database.',
        );
      }
      await tx.$queryRaw`SELECT id FROM "LogicalDatabase" WHERE id = ${logicalId} AND "databaseInventoryId" = ${id} FOR UPDATE`;
      const existing = await tx.logicalDatabase.findFirst({
        where: { id: logicalId, databaseInventoryId: id },
        include: { components: { select: { id: true } } },
      });
      if (!existing)
        throw new NotFoundException(`Logical database ${logicalId} not found`);
      if (existing.status !== DatabaseStatus.ARCHIVED) {
        throw new ConflictException('Logical Database is not archived.');
      }
      await this.validateLogicalDatabaseComponentSelection(
        database.environment,
        existing.components.map(({ id: componentId }) => componentId),
        tx,
      );
      const restored = await tx.logicalDatabase.update({
        where: { id: logicalId },
        data: { status: DatabaseStatus.ACTIVE },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_DATABASE,
          targetId: id,
          details: JSON.stringify({
            logicalDatabase: existing.name,
            restored: true,
          }),
        },
      });
      return restored;
    });
    return restored;
  }

  async revealPassword(id: string, accountId: string, userId: string) {
    const db = await this.findOne(id);
    const account = await this.prisma.databaseAccount.findUnique({
      where: { id: accountId },
    });

    if (!account || account.databaseInventoryId !== id) {
      throw new NotFoundException(
        `Account ${accountId} not found in database ${id}`,
      );
    }

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.VIEW_PASSWORD,
        targetId: account.id,
        details: JSON.stringify({
          databaseId: id,
          databaseName: db.name,
          account: account.username,
        }),
      },
    });

    return {
      password: this.credentialsService.decrypt(account.encryptedPassword),
    };
  }

  async recordCopy(id: string, accountId: string, userId: string) {
    const account = await this.prisma.databaseAccount.findFirst({
      where: { id: accountId, databaseInventoryId: id },
      select: { id: true, username: true },
    });
    if (!account)
      throw new NotFoundException(
        `Account ${accountId} not found in database ${id}`,
      );
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.COPY_PASSWORD,
        targetId: account.id,
        details: JSON.stringify({ databaseId: id, username: account.username }),
      },
    });
    return { recorded: true };
  }
}
