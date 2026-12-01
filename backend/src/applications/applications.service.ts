import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationStatus,
  AuditAction,
  DatabaseStatus,
  Prisma,
  Role,
  VmLifecycleState,
} from '../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { UpdateApplicationDto } from './dto/update-application.dto';
import {
  AccessDto,
  ComponentDto,
  EnvironmentDto,
  UpdateAccessDto,
} from './dto/topology.dto';
import { evaluateApplicationCompleteness } from './completeness';
import { lockTopologyWrites } from '../common/topology-write-lock';

const include = {
  environments: {
    include: {
      components: {
        include: {
          assetLinks: {
            include: {
              asset: {
                select: {
                  id: true,
                  name: true,
                  assetId: true,
                  status: true,
                },
              },
            },
          },
          vmLinks: {
            include: {
              vm: {
                select: {
                  id: true,
                  name: true,
                  systemName: true,
                  environment: true,
                  lifecycleState: true,
                },
              },
            },
          },
          logicalDatabases: {
            select: {
              id: true,
              name: true,
              status: true,
              databaseInventory: {
                select: {
                  id: true,
                  name: true,
                  environment: true,
                  status: true,
                },
              },
            },
          },
        },
        orderBy: { sortOrder: 'asc' as const },
      },
      access: {
        include: { credentials: true, environment: true },
        orderBy: [
          { sortOrder: 'asc' as const },
          { createdAt: 'asc' as const },
          { id: 'asc' as const },
        ],
      },
    },
    orderBy: { sortOrder: 'asc' as const },
  },
  access: {
    include: { credentials: true, environment: true },
    orderBy: [
      { sortOrder: 'asc' as const },
      { createdAt: 'asc' as const },
      { id: 'asc' as const },
    ],
  },
  documentLinks: {
    include: {
      document: { select: { id: true, title: true, updatedAt: true } },
    },
  },
  createdByUser: { select: { id: true, displayName: true, username: true } },
} satisfies Prisma.ApplicationInclude;
type ApplicationWithRelations = Prisma.ApplicationGetPayload<{
  include: typeof include;
}>;

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: CredentialsService,
  ) {}

  private text(value?: string | null) {
    return value?.trim() || null;
  }

  private async validateAccessEnvironment(
    applicationId: string,
    environmentId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const environment = await db.applicationEnvironment.findUnique({
      where: { id: environmentId },
      select: { id: true, applicationId: true, name: true },
    });
    if (!environment) {
      throw new NotFoundException('Application environment not found');
    }
    if (environment.applicationId !== applicationId) {
      throw new BadRequestException(
        'Application access must belong to an environment owned by the application.',
      );
    }
    return environment;
  }

  private async validateComponentRelations(
    environmentName: string,
    vmIds: string[] | undefined,
    logicalDatabaseIds: string[] | undefined,
    retained: {
      assetIds?: Set<string>;
      vmIds?: Set<string>;
      logicalDatabaseIds?: Set<string>;
    } = {},
    assetIds?: string[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
    noDatabase = false,
  ) {
    const uniqueAssetIds = [...new Set(assetIds ?? [])];
    if (uniqueAssetIds.length) {
      if ('$queryRaw' in db) {
        for (const assetId of [...uniqueAssetIds].sort()) {
          await db.$queryRaw`SELECT id FROM "Asset" WHERE id = ${assetId} FOR UPDATE`;
        }
      }
      const assets = await db.asset.findMany({
        where: { id: { in: uniqueAssetIds } },
        select: { id: true, status: true, environment: true },
      });
      if (assets.length !== uniqueAssetIds.length) {
        throw new BadRequestException(
          'Every selected Asset must exist before it can be linked to a component.',
        );
      }
      for (const asset of assets) {
        const isRetainedArchived =
          asset.status === 'ARCHIVED' && retained.assetIds?.has(asset.id);
        if (asset.status === 'ARCHIVED' && !isRetainedArchived) {
          throw new BadRequestException(
            `Archived Asset ${asset.id} cannot be newly linked to a component.`,
          );
        }
        if (
          asset.status !== 'ARCHIVED' &&
          asset.environment?.trim() &&
          asset.environment.trim().toUpperCase() !== environmentName
        ) {
          throw new BadRequestException(
            `Asset ${asset.id} environment must match component environment ${environmentName}.`,
          );
        }
      }
    }

    const uniqueVmIds = [...new Set(vmIds ?? [])];
    if (uniqueVmIds.length) {
      for (const vmId of [...uniqueVmIds].sort()) {
        await db.$queryRaw`SELECT id FROM "VmInventory" WHERE id = ${vmId} FOR UPDATE`;
      }
      const vms = await db.vmInventory.findMany({
        where: { id: { in: uniqueVmIds } },
        select: { id: true, environment: true, lifecycleState: true },
      });
      if (vms.length !== uniqueVmIds.length) {
        throw new BadRequestException(
          'Every selected VM must exist before it can be linked to a component.',
        );
      }
      for (const vm of vms) {
        const isRetainedArchived =
          vm.lifecycleState === VmLifecycleState.ARCHIVED &&
          retained.vmIds?.has(vm.id);
        if (
          vm.lifecycleState === VmLifecycleState.ARCHIVED &&
          !isRetainedArchived
        ) {
          throw new BadRequestException(
            `Archived VM ${vm.id} cannot be newly linked to a component.`,
          );
        }
        if (
          vm.lifecycleState !== VmLifecycleState.ARCHIVED &&
          vm.environment !== environmentName
        ) {
          throw new BadRequestException(
            `VM ${vm.id} environment must match component environment ${environmentName}.`,
          );
        }
      }
    }

    const uniqueLogicalDatabaseIds = [...new Set(logicalDatabaseIds ?? [])];
    if (uniqueLogicalDatabaseIds.length) {
      if ('$queryRaw' in db) {
        for (const logicalDatabaseId of [...uniqueLogicalDatabaseIds].sort()) {
          await db.$queryRaw`SELECT id FROM "LogicalDatabase" WHERE id = ${logicalDatabaseId} FOR UPDATE`;
        }
      }
      const logicalDatabaseParents = await db.logicalDatabase.findMany({
        where: { id: { in: uniqueLogicalDatabaseIds } },
        select: { id: true, databaseInventoryId: true },
      });
      if (logicalDatabaseParents.length !== uniqueLogicalDatabaseIds.length) {
        throw new BadRequestException(
          'Every selected Logical Database must exist before it can be linked to a component.',
        );
      }
      if ('$queryRaw' in db) {
        const databaseIds = [
          ...new Set(
            logicalDatabaseParents
              .map((logical) => logical.databaseInventoryId)
              .filter((databaseId): databaseId is string => Boolean(databaseId)),
          ),
        ].sort();
        for (const databaseId of databaseIds) {
          await db.$queryRaw`SELECT id FROM "DatabaseInventory" WHERE id = ${databaseId} FOR UPDATE`;
        }
      }
      const logicalDatabases = await db.logicalDatabase.findMany({
        where: { id: { in: uniqueLogicalDatabaseIds } },
        select: {
          id: true,
          status: true,
          databaseInventory: {
            select: { id: true, environment: true, status: true },
          },
        },
      });
      if (logicalDatabases.length !== uniqueLogicalDatabaseIds.length) {
        throw new BadRequestException(
          'Every selected Logical Database must exist before it can be linked to a component.',
        );
      }
      const activeLogicalDatabase = logicalDatabases.find(
        (logical) =>
          logical.status !== DatabaseStatus.ARCHIVED &&
          logical.databaseInventory.status !== DatabaseStatus.ARCHIVED,
      );
      if (noDatabase && activeLogicalDatabase) {
        throw new BadRequestException(
          `Application environment is marked No Database and cannot link Logical Database ${activeLogicalDatabase.id}.`,
        );
      }
      for (const logical of logicalDatabases) {
        const isArchived =
          logical.status === DatabaseStatus.ARCHIVED ||
          logical.databaseInventory.status === DatabaseStatus.ARCHIVED;
        const isRetainedArchived =
          isArchived && retained.logicalDatabaseIds?.has(logical.id);
        if (isArchived && !isRetainedArchived) {
          throw new BadRequestException(
            `Archived Logical Database ${logical.id} cannot be newly linked to a component.`,
          );
        }
        if (
          !isArchived &&
          logical.databaseInventory.environment !== environmentName
        ) {
          throw new BadRequestException(
            `Logical Database ${logical.id} parent Database environment must match component environment ${environmentName}.`,
          );
        }
      }
    }
  }

  private project(app: ApplicationWithRelations, role: Role = Role.VIEWER) {
    const canViewSensitive = role === Role.ADMIN || role === Role.EDITOR;
    const projectAccess = (item: (typeof app.access)[number]) => ({
      id: item.id,
      applicationId: item.applicationId,
      environmentId: item.environmentId,
      environment: item.environment
        ? { id: item.environment.id, name: item.environment.name }
        : null,
      label: item.label,
      address: canViewSensitive ? item.address : '[restricted]',
      method: item.method,
      sortOrder: item.sortOrder,
      isPrimary: item.isPrimary,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      credentials: item.credentials.map((c) => ({
        id: c.id,
        username: c.username,
        role: c.role,
        hasPassword: Boolean(c.encryptedPassword),
        lastChangedDate: c.lastChangedDate,
      })),
    });
    const completeness = evaluateApplicationCompleteness({
      name: app.name,
      description: app.description,
      technicalOwner: app.technicalOwner,
      businessUnit: app.businessUnit,
      environments: app.environments.map((environment) => ({
        name: environment.name,
        noDatabase: environment.noDatabase,
        components: environment.components.map((component) => ({
          assetCount: component.assetLinks.length,
          vmCount: component.vmLinks.length,
          logicalDatabaseCount: component.logicalDatabases.length,
        })),
      })),
    });
    return {
      id: app.id,
      name: app.name,
      technicalOwner: app.technicalOwner,
      businessUnit: app.businessUnit,
      description: app.description,
      status: app.status,
      createdAt: app.createdAt,
      updatedAt: app.updatedAt,
      completeness,
      createdByUser: app.createdByUser,
      environments: app.environments.map((env) => ({
        ...env,
        access: env.access.map(projectAccess),
        components: env.components.map((component) => ({
          ...component,
          assets: component.assetLinks.map((link) => ({
            ...link.asset,
            relationType: link.relationType,
            responsibleParty: link.responsibleParty,
          })),
          virtualMachines: component.vmLinks.map((link) => ({
            ...link.vm,
            relationType: link.relationType,
            responsibleParty: link.responsibleParty,
            archived: link.vm.lifecycleState === VmLifecycleState.ARCHIVED,
          })),
          logicalDatabases: component.logicalDatabases.map((logical) => ({
            ...logical,
            archived:
              logical.status === DatabaseStatus.ARCHIVED ||
              logical.databaseInventory.status === DatabaseStatus.ARCHIVED,
          })),
        })),
      })),
      access: app.access.map(projectAccess),
      documentLinks: app.documentLinks.map(({ document }) => document),
    };
  }

  private async findExistingPrimaryAssetIds(
    assetIds: string[],
    options: {
      excludeApplicationId?: string;
      excludeComponentId?: string;
    } = {},
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const uniqueAssetIds = [...new Set(assetIds.filter(Boolean))];
    if (!uniqueAssetIds.length) return new Set<string>();

    const excludedComponentIds = new Set<string>();
    if (options.excludeApplicationId) {
      const components = await db.applicationComponent.findMany({
        where: { environment: { applicationId: options.excludeApplicationId } },
        select: { id: true },
      });
      components.forEach((component) => excludedComponentIds.add(component.id));
    }
    if (options.excludeComponentId) {
      excludedComponentIds.add(options.excludeComponentId);
    }

    const links = await db.applicationComponentAsset.findMany({
      where: {
        assetId: { in: uniqueAssetIds },
        relationType: 'PRIMARY',
        ...(excludedComponentIds.size
          ? { componentId: { notIn: [...excludedComponentIds] } }
          : {}),
      },
      select: { assetId: true },
    });

    return new Set(links.map((link) => link.assetId));
  }

  private async buildComponentAssetLinks(
    assetIds: string[] | undefined,
    options: {
      excludeComponentId?: string;
      preserveComponentId?: string;
    } = {},
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    if (!assetIds) return undefined;
    const uniqueAssetIds = [...new Set(assetIds.filter(Boolean))];
    const existingPrimaryAssetIds = await this.findExistingPrimaryAssetIds(
      uniqueAssetIds,
      options,
      db,
    );

    const existingLinks = options.preserveComponentId
      ? await db.applicationComponentAsset.findMany({
          where: { componentId: options.preserveComponentId },
          select: { assetId: true, relationType: true, responsibleParty: true },
        })
      : [];
    const existingByAssetId = new Map(
      existingLinks.map((link) => [link.assetId, link]),
    );

    return uniqueAssetIds.map((assetId) => {
      const existing = existingByAssetId.get(assetId);
      return existing
        ? {
            assetId,
            relationType: existing.relationType,
            responsibleParty: existing.responsibleParty,
          }
        : {
            assetId,
            relationType: existingPrimaryAssetIds.has(assetId)
              ? 'SHARED'
              : 'PRIMARY',
          };
    });
  }

  private async findExistingPrimaryVmIds(
    vmIds: string[],
    options: {
      excludeApplicationId?: string;
      excludeComponentId?: string;
    } = {},
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const uniqueVmIds = [...new Set(vmIds.filter(Boolean))];
    if (!uniqueVmIds.length) return new Set<string>();

    const excludedComponentIds = new Set<string>();
    if (options.excludeApplicationId) {
      const components = await db.applicationComponent.findMany({
        where: { environment: { applicationId: options.excludeApplicationId } },
        select: { id: true },
      });
      components.forEach((component) => excludedComponentIds.add(component.id));
    }
    if (options.excludeComponentId) {
      excludedComponentIds.add(options.excludeComponentId);
    }

    const links = await db.applicationComponentVm.findMany({
      where: {
        vmId: { in: uniqueVmIds },
        relationType: 'PRIMARY',
        ...(excludedComponentIds.size
          ? { componentId: { notIn: [...excludedComponentIds] } }
          : {}),
      },
      select: { vmId: true },
    });

    return new Set(links.map((link) => link.vmId));
  }

  private async buildComponentVmLinks(
    vmIds: string[] | undefined,
    options: {
      excludeComponentId?: string;
      preserveComponentId?: string;
    } = {},
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    if (!vmIds) return undefined;
    const uniqueVmIds = [...new Set(vmIds.filter(Boolean))];
    const existingPrimaryVmIds = await this.findExistingPrimaryVmIds(
      uniqueVmIds,
      options,
      db,
    );

    const existingLinks = options.preserveComponentId
      ? await db.applicationComponentVm.findMany({
          where: { componentId: options.preserveComponentId },
          select: { vmId: true, relationType: true, responsibleParty: true },
        })
      : [];
    const existingByVmId = new Map(
      existingLinks.map((link) => [link.vmId, link]),
    );

    return uniqueVmIds.map((vmId) => {
      const existing = existingByVmId.get(vmId);
      return existing
        ? {
            vmId,
            relationType: existing.relationType,
            responsibleParty: existing.responsibleParty,
          }
        : {
            vmId,
            relationType: existingPrimaryVmIds.has(vmId) ? 'SHARED' : 'PRIMARY',
          };
    });
  }

  private async nested(
    dto: CreateApplicationDto,
    applicationId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    for (const environment of dto.environments ?? []) {
      for (const component of environment.components ?? []) {
        await this.validateComponentRelations(
          environment.name,
          component.vmIds,
          component.logicalDatabaseIds,
          {},
          component.assetIds,
          db,
          Boolean(environment.noDatabase),
        );
      }
    }

    for (const access of dto.access ?? []) {
      if (!access.environmentId) {
        throw new BadRequestException(
          'Application access must specify an owning environment.',
        );
      }
      await this.validateAccessEnvironment(
        applicationId,
        access.environmentId,
        db,
      );
    }

    const requestedAssetIds =
      dto.environments?.flatMap((environment) =>
        (environment.components ?? []).flatMap(
          (component) => component.assetIds ?? [],
        ),
      ) ?? [];
    const existingPrimaryAssetIds = await this.findExistingPrimaryAssetIds(
      requestedAssetIds,
      applicationId ? { excludeApplicationId: applicationId } : {},
      db,
    );
    const assignedPrimaryAssetIds = new Set<string>();
    const requestedVmIds =
      dto.environments?.flatMap((environment) =>
        (environment.components ?? []).flatMap(
          (component) => component.vmIds ?? [],
        ),
      ) ?? [];
    const existingPrimaryVmIds = await this.findExistingPrimaryVmIds(
      requestedVmIds,
      applicationId ? { excludeApplicationId: applicationId } : {},
      db,
    );
    const assignedPrimaryVmIds = new Set<string>();

    const environments = dto.environments?.map((env, index) => {
      const environmentId = randomUUID();
      return {
        id: environmentId,
        name: env.name,
        noDatabase: Boolean(env.noDatabase),
        sortOrder: index,
        components: {
          create: (env.components ?? [])
            .filter((c) => c.name.trim())
            .map((c, componentIndex) => ({
              name: c.name.trim(),
              description: this.text(c.description),
              sortOrder: c.sortOrder ?? componentIndex,
              ...(c.assetIds?.length
                ? {
                    assetLinks: {
                      create: [...new Set(c.assetIds)].map((assetId) => {
                        const relationType =
                          existingPrimaryAssetIds.has(assetId) ||
                          assignedPrimaryAssetIds.has(assetId)
                            ? 'SHARED'
                            : 'PRIMARY';
                        assignedPrimaryAssetIds.add(assetId);
                        return {
                          asset: { connect: { id: assetId } },
                          relationType,
                        };
                      }),
                    },
                  }
                : {}),
              ...(c.vmIds?.length
                ? {
                    vmLinks: {
                      create: [...new Set(c.vmIds)].map((vmId) => {
                        const relationType =
                          existingPrimaryVmIds.has(vmId) ||
                          assignedPrimaryVmIds.has(vmId)
                            ? 'SHARED'
                            : 'PRIMARY';
                        assignedPrimaryVmIds.add(vmId);
                        return {
                          vm: { connect: { id: vmId } },
                          relationType,
                        };
                      }),
                    },
                  }
                : {}),
              ...(c.logicalDatabaseIds?.length
                ? {
                    logicalDatabases: {
                      connect: c.logicalDatabaseIds.map((id) => ({ id })),
                    },
                  }
                : {}),
            })),
        },
        access: {
          create: this.buildEnvironmentAccess(env.access, {
            applicationId,
            environmentId,
          }),
        },
      };
    });
    const access = dto.access ? this.buildAccess(dto.access) : undefined;
    return { environments, access };
  }

  private buildAccess(
    items:
      | Array<{
          label: string;
          address: string;
          method: string;
          environmentId?: string;
          isPrimary?: boolean;
          sortOrder?: number;
          credentials?: Array<{
            username: string;
            password: string;
            role?: string;
          }>;
        }>
      | undefined,
  ) {
    const primaryCountByEnvironment = new Map<string | undefined, number>();
    for (const item of items ?? []) {
      if (item.isPrimary) {
        const count =
          (primaryCountByEnvironment.get(item.environmentId) ?? 0) + 1;
        primaryCountByEnvironment.set(item.environmentId, count);
        if (count > 1) {
          throw new BadRequestException(
            'Only one Primary Access may be assigned to an environment.',
          );
        }
      }
    }
    return (items ?? []).map((item, index) => ({
      label: item.label.trim(),
      address: item.address.trim(),
      method: item.method.trim(),
      sortOrder: item.sortOrder ?? index,
      isPrimary: item.isPrimary ?? false,
      environment: { connect: { id: item.environmentId! } },
      credentials: {
        create: (item.credentials ?? [])
          .filter((c) => c.username.trim())
          .map((c) => ({
            username: c.username.trim(),
            encryptedPassword: this.credentials.encrypt(c.password ?? ''),
            role: this.text(c.role),
          })),
      },
    }));
  }

  private buildEnvironmentAccess(
    items:
      | Array<{
          label: string;
          address: string;
          method: string;
          isPrimary?: boolean;
          sortOrder?: number;
          credentials?: Array<{
            username: string;
            password: string;
            role?: string;
          }>;
        }>
      | undefined,
    options: { applicationId: string; environmentId: string },
  ) {
    const primaryCount = (items ?? []).filter((item) => item.isPrimary).length;
    if (primaryCount > 1) {
      throw new BadRequestException(
        'Only one Primary Access may be assigned to an environment.',
      );
    }
    return (items ?? []).map((item, index) => ({
      label: item.label.trim(),
      address: item.address.trim(),
      method: item.method.trim(),
      sortOrder: item.sortOrder ?? index,
      isPrimary: item.isPrimary ?? false,
      application: { connect: { id: options.applicationId } },
      credentials: {
        create: (item.credentials ?? [])
          .filter((c) => c.username.trim())
          .map((c) => ({
            username: c.username.trim(),
            encryptedPassword: this.credentials.encrypt(c.password ?? ''),
            role: this.text(c.role),
          })),
      },
    }));
  }

  async findAll(
    includeArchived = false,
    q?: string,
    role: Role = Role.VIEWER,
    page = 1,
    limit = 20,
  ) {
    const safePage = Math.max(1, Number.isFinite(page) ? Math.floor(page) : 1);
    const safeLimit = Math.min(
      Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 20),
      100,
    );
    const where: Prisma.ApplicationWhereInput = {
      ...(includeArchived ? {} : { status: ApplicationStatus.ACTIVE }),
      ...(q?.trim()
        ? {
            OR: [
              { name: { contains: q.trim(), mode: 'insensitive' } },
              { technicalOwner: { contains: q.trim(), mode: 'insensitive' } },
              { businessUnit: { contains: q.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [apps, total] = await Promise.all([
      this.prisma.application.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.application.count({ where }),
    ]);
    return {
      data: apps.map((app) => this.project(app, role)),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }

  async findOne(id: string, role: Role = Role.VIEWER) {
    const app = await this.prisma.application.findUnique({
      where: { id },
      include,
    });
    if (!app) throw new NotFoundException(`Application ${id} not found`);
    return this.project(app, role);
  }

  async getDataQualitySummary() {
    const applications = await this.prisma.application.findMany({
      where: { status: ApplicationStatus.ACTIVE },
      select: {
        id: true,
        name: true,
        description: true,
        technicalOwner: true,
        businessUnit: true,
        environments: {
          select: {
            name: true,
            noDatabase: true,
            components: {
              select: {
                assetLinks: { select: { id: true } },
                vmLinks: { select: { id: true } },
                logicalDatabases: { select: { id: true } },
              },
            },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const evaluations = applications.map((app) => ({
      app,
      evaluation: evaluateApplicationCompleteness({
        name: app.name,
        description: app.description,
        technicalOwner: app.technicalOwner,
        businessUnit: app.businessUnit,
        environments: app.environments.map((environment) => ({
          name: environment.name,
          noDatabase: environment.noDatabase,
          components: environment.components.map((component) => ({
            assetCount: component.assetLinks.length,
            vmCount: component.vmLinks.length,
            logicalDatabaseCount: component.logicalDatabases.length,
          })),
        })),
      }),
    }));

    const issues = evaluations.flatMap(({ app, evaluation }) =>
      evaluation.needsContext
        ? [
            {
              id: app.id,
              name: app.name,
              issues: evaluation.missingFields,
              reasons: evaluation.reasons,
            },
          ]
        : [],
    );

    return {
      totalApplications: applications.length,
      completeApplications: applications.length - issues.length,
      issueCount: issues.length,
      issues,
      operationalIssues: [],
      operationalIssueCount: 0,
    };
  }

  async create(dto: CreateApplicationDto, userId: string) {
    const applicationId = randomUUID();
    const app = await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      const nested = await this.nested(dto, applicationId, tx);
      const created = await tx.application.create({
        data: {
          id: applicationId,
          name: dto.name.trim(),
          technicalOwner: this.text(dto.technicalOwner),
          businessUnit: this.text(dto.businessUnit),
          description: this.text(dto.description),
          createdByUserId: userId,
          ...(nested.environments
            ? { environments: { create: nested.environments } }
            : {}),
          ...(nested.access ? { access: { create: nested.access } } : {}),
        },
        include,
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.CREATE_APPLICATION,
          targetId: created.id,
          details: JSON.stringify({ name: created.name }),
        },
      });
      return created;
    });
    return this.project(app);
  }

  async update(id: string, dto: UpdateApplicationDto, userId: string) {
    await this.findOne(id);
    const app = await this.prisma.$transaction(async (tx) => {
      const app = await tx.application.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.technicalOwner !== undefined
            ? { technicalOwner: this.text(dto.technicalOwner) }
            : {}),
          ...(dto.businessUnit !== undefined
            ? { businessUnit: this.text(dto.businessUnit) }
            : {}),
          ...(dto.description !== undefined
            ? { description: this.text(dto.description) }
            : {}),
        },
        include,
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_APPLICATION,
          targetId: id,
          details: JSON.stringify({ name: app.name }),
        },
      });
      return app;
    });
    return this.project(app);
  }

  async archive(id: string, userId: string) {
    return this.setStatus(
      id,
      ApplicationStatus.ARCHIVED,
      userId,
      AuditAction.ARCHIVE_APPLICATION,
    );
  }

  async createEnvironment(
    applicationId: string,
    dto: EnvironmentDto,
    userId: string,
  ) {
    await this.findOne(applicationId);
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      const sortOrder = await tx.applicationEnvironment.count({
        where: { applicationId },
      });
      const environment = await tx.applicationEnvironment.create({
        data: {
          applicationId,
          name: dto.name,
          noDatabase: Boolean(dto.noDatabase),
          sortOrder,
        },
      });
      await this.recordTopologyAudit(
        userId,
        applicationId,
        { environment: environment.name, action: 'create' },
        tx,
      );
    });
    return this.findOne(applicationId);
  }

  async createAccess(applicationId: string, dto: AccessDto, userId: string) {
    await this.findOne(applicationId);
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${dto.environmentId} FOR UPDATE`;
      await this.validateAccessEnvironment(
        applicationId,
        dto.environmentId,
        tx,
      );
      const lastAccess = await tx.applicationAccess.findFirst({
        where: { environmentId: dto.environmentId },
        orderBy: [{ sortOrder: 'desc' }, { id: 'desc' }],
        select: { sortOrder: true },
      });
      if (dto.isPrimary) {
        await tx.applicationAccess.updateMany({
          where: { environmentId: dto.environmentId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      await tx.applicationAccess.create({
        data: {
          applicationId,
          environmentId: dto.environmentId,
          label: dto.label.trim(),
          address: dto.address.trim(),
          method: dto.method.trim(),
          sortOrder: dto.sortOrder ?? (lastAccess?.sortOrder ?? -1) + 1,
          isPrimary: dto.isPrimary,
          credentials: {
            create: (dto.credentials ?? [])
              .filter((credential) => credential.username.trim())
              .map((credential) => ({
                username: credential.username.trim(),
                encryptedPassword: this.credentials.encrypt(
                  credential.password ?? '',
                ),
                role: this.text(credential.role),
              })),
          },
        },
      });
      await this.recordTopologyAudit(
        userId,
        applicationId,
        { access: dto.label.trim(), action: 'create' },
        tx,
      );
    });
    return this.findOne(applicationId);
  }

  async updateAccess(
    applicationId: string,
    accessId: string,
    dto: UpdateAccessDto,
    userId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "ApplicationAccess" WHERE id = ${accessId} AND "applicationId" = ${applicationId} FOR UPDATE`;
      const access = await tx.applicationAccess.findFirst({
        where: { id: accessId, applicationId },
        select: {
          id: true,
          label: true,
          environmentId: true,
          isPrimary: true,
          sortOrder: true,
        },
      });
      if (!access)
        throw new NotFoundException('Application access point not found');

      const targetEnvironmentId = dto.environmentId ?? access.environmentId;
      await tx.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${targetEnvironmentId} FOR UPDATE`;
      await this.validateAccessEnvironment(
        applicationId,
        targetEnvironmentId,
        tx,
      );
      const targetIsPrimary = dto.isPrimary ?? access.isPrimary;

      if (targetIsPrimary) {
        await tx.applicationAccess.updateMany({
          where: {
            environmentId: targetEnvironmentId,
            isPrimary: true,
            id: { not: accessId },
          },
          data: { isPrimary: false },
        });
      }
      const data: Prisma.ApplicationAccessUpdateInput = {
        ...(dto.label !== undefined ? { label: dto.label.trim() } : {}),
        ...(dto.address !== undefined ? { address: dto.address.trim() } : {}),
        ...(dto.method !== undefined ? { method: dto.method.trim() } : {}),
        ...(dto.environmentId !== undefined
          ? { environment: { connect: { id: dto.environmentId } } }
          : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.isPrimary !== undefined ? { isPrimary: dto.isPrimary } : {}),
      };
      if (Object.keys(data).length) {
        await tx.applicationAccess.update({ where: { id: accessId }, data });
      }

      // Credential passwords are write-only. Existing credential IDs retain
      // their encrypted value when a rotation is not requested; entries
      // without an ID are appended as new credentials.
      for (const credential of dto.credentials ?? []) {
        if (credential.id) {
          const existing = await tx.applicationCredential.findFirst({
            where: { id: credential.id, accessId },
            select: { id: true, encryptedPassword: true },
          });
          if (!existing)
            throw new NotFoundException('Application credential not found');
          await tx.applicationCredential.update({
            where: { id: existing.id },
            data: {
              username: credential.username.trim(),
              role: this.text(credential.role),
              ...(credential.password !== undefined
                ? {
                    encryptedPassword: this.credentials.encrypt(
                      credential.password,
                    ),
                    lastChangedDate: new Date(),
                  }
                : {}),
            },
          });
        } else {
          await tx.applicationCredential.create({
            data: {
              accessId,
              username: credential.username.trim(),
              encryptedPassword: this.credentials.encrypt(
                credential.password ?? '',
              ),
              role: this.text(credential.role),
            },
          });
        }
      }
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_APPLICATION,
          targetId: applicationId,
          details: JSON.stringify({
            access: access.label,
            accessId,
            action: 'update',
          }),
        },
      });
    });
    return this.findOne(applicationId);
  }

  async deleteAccess(applicationId: string, accessId: string, userId: string) {
    const access = await this.prisma.applicationAccess.findFirst({
      where: { id: accessId, applicationId },
      select: { id: true, label: true },
    });
    if (!access)
      throw new NotFoundException('Application access point not found');
    await this.prisma.$transaction([
      this.prisma.applicationAccess.delete({ where: { id: accessId } }),
      this.prisma.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_APPLICATION,
          targetId: applicationId,
          details: JSON.stringify({
            access: access.label,
            accessId,
            action: 'delete',
          }),
        },
      }),
    ]);
    return this.findOne(applicationId);
  }

  async deleteAccessCredential(
    applicationId: string,
    accessId: string,
    credentialId: string,
    userId: string,
  ) {
    const credential = await this.prisma.applicationCredential.findFirst({
      where: { id: credentialId, accessId, access: { applicationId } },
      select: { id: true, username: true },
    });
    if (!credential)
      throw new NotFoundException('Application credential not found');
    await this.prisma.$transaction([
      this.prisma.applicationCredential.delete({ where: { id: credentialId } }),
      this.prisma.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_APPLICATION,
          targetId: applicationId,
          details: JSON.stringify({
            accessId,
            credentialId,
            username: credential.username,
            action: 'delete-credential',
          }),
        },
      }),
    ]);
    return this.findOne(applicationId);
  }

  async updateEnvironment(
    applicationId: string,
    environmentId: string,
    dto: EnvironmentDto,
    userId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${environmentId} FOR UPDATE`;
      const environment = await tx.applicationEnvironment.findFirst({
        where: { id: environmentId, applicationId },
        select: { id: true, name: true, noDatabase: true },
      });
      if (!environment)
        throw new NotFoundException('Application environment not found');
      const nextNoDatabase = dto.noDatabase ?? environment.noDatabase;

      const components = await tx.applicationComponent.findMany({
        where: { environmentId },
        select: {
          assetLinks: {
            select: {
              asset: {
                select: { id: true, name: true, environment: true, status: true },
              },
            },
          },
          vmLinks: {
            select: {
              vm: {
                select: {
                  id: true,
                  name: true,
                  environment: true,
                  lifecycleState: true,
                },
              },
            },
          },
          logicalDatabases: {
            select: {
              id: true,
              name: true,
              status: true,
              databaseInventory: {
                select: {
                  id: true,
                  name: true,
                  environment: true,
                  status: true,
                },
              },
            },
          },
        },
      });
      const mismatches: string[] = [];
      for (const component of components) {
        for (const { asset } of component.assetLinks) {
          if (
            asset.status !== 'ARCHIVED' &&
            asset.environment?.trim().toUpperCase() &&
            asset.environment.trim().toUpperCase() !== dto.name
          ) {
            mismatches.push(`Asset ${asset.name} (${asset.id})`);
          }
        }
        for (const { vm } of component.vmLinks) {
          if (
            vm.lifecycleState !== VmLifecycleState.ARCHIVED &&
            vm.environment !== dto.name
          ) {
            mismatches.push(`VM ${vm.name} (${vm.id})`);
          }
        }
        for (const logical of component.logicalDatabases) {
          const archived =
            logical.status === DatabaseStatus.ARCHIVED ||
            logical.databaseInventory.status === DatabaseStatus.ARCHIVED;
          const environmentMismatch =
            logical.databaseInventory.environment?.trim().toUpperCase() !==
            dto.name;
          if (!archived && environmentMismatch) {
            mismatches.push(
              `Logical Database ${logical.name} (${logical.id}) on ${logical.databaseInventory.name}`,
            );
          }
          if (
            nextNoDatabase &&
            logical.status !== DatabaseStatus.ARCHIVED &&
            logical.databaseInventory.status !== DatabaseStatus.ARCHIVED
          ) {
            mismatches.push(
              `Logical Database ${logical.name} (${logical.id}) conflicts with No Database`,
            );
          }
        }
      }
      if (mismatches.length) {
        throw new ConflictException(
          `Environment change would invalidate existing links: ${[...new Set(mismatches)].join('; ')}. Move or relink these records first.`,
        );
      }

      await tx.applicationEnvironment.update({
        where: { id: environmentId },
        data: {
          name: dto.name,
          ...(dto.noDatabase !== undefined
            ? { noDatabase: dto.noDatabase }
            : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_APPLICATION,
          targetId: applicationId,
          details: JSON.stringify({
            environment: dto.name,
            ...(dto.noDatabase !== undefined ? { noDatabase: dto.noDatabase } : {}),
            action: 'update',
          }),
        },
      });
    });
    return this.findOne(applicationId);
  }

  async deleteEnvironment(
    applicationId: string,
    environmentId: string,
    userId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${environmentId} FOR UPDATE`;
      const environment = await tx.applicationEnvironment.findFirst({
        where: { id: environmentId, applicationId },
      });
      if (!environment)
        throw new NotFoundException('Application environment not found');
      await tx.applicationEnvironment.delete({
        where: { id: environmentId },
      });
      await this.recordTopologyAudit(
        userId,
        applicationId,
        { environment: environment.name, action: 'delete' },
        tx,
      );
    });
    return this.findOne(applicationId);
  }

  async createComponent(
    applicationId: string,
    environmentId: string,
    dto: ComponentDto,
    userId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${environmentId} FOR UPDATE`;
      const environment = await tx.applicationEnvironment.findFirst({
        where: { id: environmentId, applicationId },
        select: { id: true, name: true, noDatabase: true },
      });
      if (!environment)
        throw new NotFoundException('Application environment not found');
      await this.validateComponentRelations(
        environment.name,
        dto.vmIds,
        dto.logicalDatabaseIds,
        {},
        dto.assetIds,
        tx,
        environment.noDatabase,
      );
      const assetLinks = await this.buildComponentAssetLinks(dto.assetIds, {}, tx);
      const vmLinks = await this.buildComponentVmLinks(dto.vmIds, {}, tx);
      await tx.applicationComponent.create({
        data: {
          environmentId,
          name: dto.name.trim(),
          description: this.text(dto.description),
          sortOrder:
            dto.sortOrder ??
            (await tx.applicationComponent.count({ where: { environmentId } })),
          ...(assetLinks?.length ? { assetLinks: { create: assetLinks } } : {}),
          ...(vmLinks?.length ? { vmLinks: { create: vmLinks } } : {}),
          ...(dto.logicalDatabaseIds?.length
            ? { logicalDatabases: { connect: dto.logicalDatabaseIds.map((id) => ({ id })) } }
            : {}),
        },
      });
      await this.recordTopologyAudit(userId, applicationId, {
        component: dto.name.trim(),
        action: 'create',
      }, tx);
    });
    return this.findOne(applicationId);
  }

  async updateComponent(
    applicationId: string,
    environmentId: string,
    componentId: string,
    dto: ComponentDto,
    userId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${environmentId} FOR UPDATE`;
      const environment = await tx.applicationEnvironment.findFirst({
        where: { id: environmentId, applicationId },
        select: { id: true, name: true, noDatabase: true },
      });
      if (!environment)
        throw new NotFoundException('Application environment not found');
      const component = await tx.applicationComponent.findFirst({
        where: { id: componentId, environmentId, environment: { applicationId } },
      });
      if (!component)
        throw new NotFoundException('Application component not found');
      const [existingVmLinks, existingLogicalDatabases, existingAssetLinks] = await Promise.all([
        dto.vmIds !== undefined
          ? tx.applicationComponentVm.findMany({ where: { componentId }, select: { vmId: true } })
          : Promise.resolve([]),
        dto.logicalDatabaseIds !== undefined
          ? tx.logicalDatabase.findMany({ where: { components: { some: { id: componentId } } }, select: { id: true } })
          : Promise.resolve([]),
        dto.assetIds !== undefined
          ? tx.applicationComponentAsset.findMany({ where: { componentId }, select: { assetId: true } })
          : Promise.resolve([]),
      ]);
      await this.validateComponentRelations(
        environment.name,
        dto.vmIds,
        dto.logicalDatabaseIds,
        {
          assetIds: new Set(existingAssetLinks.map((link) => link.assetId)),
          vmIds: new Set(existingVmLinks.map((link) => link.vmId)),
          logicalDatabaseIds: new Set(existingLogicalDatabases.map((logical) => logical.id)),
        },
        dto.assetIds,
        tx,
        environment.noDatabase,
      );
      const assetLinks = await this.buildComponentAssetLinks(dto.assetIds, {
        excludeComponentId: componentId,
        preserveComponentId: componentId,
      }, tx);
      const vmLinks = await this.buildComponentVmLinks(dto.vmIds, {
        excludeComponentId: componentId,
        preserveComponentId: componentId,
      }, tx);
      await tx.applicationComponent.update({
        where: { id: componentId },
        data: {
          name: dto.name.trim(),
          description: this.text(dto.description),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(assetLinks !== undefined
            ? {
                assetLinks: {
                  deleteMany: dto.assetIds?.length
                    ? { assetId: { notIn: [...new Set(dto.assetIds)] } }
                    : {},
                  upsert: assetLinks.map((link) => ({
                    where: { componentId_assetId: { componentId, assetId: link.assetId } },
                    update: { relationType: link.relationType, responsibleParty: link.responsibleParty ?? null },
                    create: link,
                  })),
                },
              }
            : {}),
          ...(vmLinks !== undefined
            ? {
                vmLinks: {
                  deleteMany: dto.vmIds?.length
                    ? { vmId: { notIn: [...new Set(dto.vmIds)] } }
                    : {},
                  upsert: vmLinks.map((link) => ({
                    where: { componentId_vmId: { componentId, vmId: link.vmId } },
                    update: { relationType: link.relationType, responsibleParty: link.responsibleParty ?? null },
                    create: link,
                  })),
                },
              }
            : {}),
          ...(dto.logicalDatabaseIds
            ? { logicalDatabases: { set: dto.logicalDatabaseIds.map((id) => ({ id })) } }
            : {}),
        },
      });
      await this.recordTopologyAudit(userId, applicationId, {
        component: dto.name.trim(),
        action: 'update',
      }, tx);
    });
    return this.findOne(applicationId);
  }

  async deleteComponent(
    applicationId: string,
    environmentId: string,
    componentId: string,
    userId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockTopologyWrites(tx);
      await tx.$queryRaw`SELECT id FROM "ApplicationEnvironment" WHERE id = ${environmentId} FOR UPDATE`;
      const component = await tx.applicationComponent.findFirst({
        where: { id: componentId, environmentId, environment: { applicationId } },
      });
      if (!component)
        throw new NotFoundException('Application component not found');
      await tx.applicationComponent.delete({ where: { id: componentId } });
      await this.recordTopologyAudit(userId, applicationId, {
        component: component.name,
        action: 'delete',
      }, tx);
    });
    return this.findOne(applicationId);
  }

  private recordTopologyAudit(
    userId: string,
    applicationId: string,
    details: Record<string, string>,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return db.auditLog.create({
      data: {
        userId,
        action: AuditAction.UPDATE_APPLICATION,
        targetId: applicationId,
        details: JSON.stringify(details),
      },
    });
  }
  async restore(id: string, userId: string) {
    return this.setStatus(
      id,
      ApplicationStatus.ACTIVE,
      userId,
      AuditAction.RESTORE_APPLICATION,
    );
  }

  private async setStatus(
    id: string,
    status: ApplicationStatus,
    userId: string,
    action: AuditAction,
  ) {
    const app = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.application.update({
        where: { id },
        data: { status },
        include,
      });
      await tx.auditLog.create({
        data: {
          userId,
          action,
          targetId: id,
          details: JSON.stringify({ name: updated.name, status }),
        },
      });
      return updated;
    });
    return this.project(app);
  }

  async revealCredential(id: string, credentialId: string, userId: string) {
    const credential = await this.prisma.applicationCredential.findFirst({
      where: { id: credentialId, access: { applicationId: id } },
      include: { access: true },
    });
    if (!credential)
      throw new NotFoundException('Application credential not found');
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.VIEW_APPLICATION_PASSWORD,
        targetId: credential.id,
        details: JSON.stringify({
          applicationId: id,
          username: credential.username,
        }),
      },
    });
    return { password: this.credentials.decrypt(credential.encryptedPassword) };
  }

  async recordCredentialCopy(id: string, credentialId: string, userId: string) {
    const credential = await this.prisma.applicationCredential.findFirst({
      where: { id: credentialId, access: { applicationId: id } },
      select: { id: true, username: true, accessId: true },
    });
    if (!credential)
      throw new NotFoundException('Application credential not found');
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.COPY_APPLICATION_PASSWORD,
        targetId: credential.id,
        details: JSON.stringify({
          applicationId: id,
          accessId: credential.accessId,
          username: credential.username,
        }),
      },
    });
    return { recorded: true };
  }
}
