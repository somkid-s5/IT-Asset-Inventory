import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  ApplicationStatus,
  AssetStatus,
  AuditAction,
  DatabaseStatus,
  Prisma,
  VmLifecycleState,
} from '../generated/prisma/client';
import { sanitizeHtml } from '../utils/sanitize';

@Injectable()
export class KnowledgeBaseService {
  constructor(private prisma: PrismaService) {}

  private async assertNewDocumentLinksAreEligible(
    tx: Prisma.TransactionClient,
    links: {
      applicationIds?: string[];
      assetIds?: string[];
      vmIds?: string[];
      databaseIds?: string[];
    },
    retained: {
      applicationIds?: Set<string>;
      assetIds?: Set<string>;
      vmIds?: Set<string>;
      databaseIds?: Set<string>;
    } = {},
  ) {
    const submitted = {
      applications: [...new Set(links.applicationIds ?? [])].filter((id) => !retained.applicationIds?.has(id)),
      assets: [...new Set(links.assetIds ?? [])].filter((id) => !retained.assetIds?.has(id)),
      vms: [...new Set(links.vmIds ?? [])].filter((id) => !retained.vmIds?.has(id)),
      databases: [...new Set(links.databaseIds ?? [])].filter((id) => !retained.databaseIds?.has(id)),
    };
    const [applications, assets, vms, databases] = await Promise.all([
      submitted.applications.length ? tx.application.findMany({ where: { id: { in: submitted.applications }, status: { not: ApplicationStatus.ARCHIVED } }, select: { id: true } }) : Promise.resolve([]),
      submitted.assets.length ? tx.asset.findMany({ where: { id: { in: submitted.assets }, status: { not: AssetStatus.ARCHIVED } }, select: { id: true } }) : Promise.resolve([]),
      submitted.vms.length ? tx.vmInventory.findMany({ where: { id: { in: submitted.vms }, lifecycleState: { not: VmLifecycleState.ARCHIVED } }, select: { id: true } }) : Promise.resolve([]),
      submitted.databases.length ? tx.databaseInventory.findMany({ where: { id: { in: submitted.databases }, status: { not: DatabaseStatus.ARCHIVED } }, select: { id: true } }) : Promise.resolve([]),
    ]);
    const rejected = [
      ['Application', submitted.applications, applications],
      ['Asset', submitted.assets, assets],
      ['VM', submitted.vms, vms],
      ['Database', submitted.databases, databases],
    ] as const;
    const details = rejected.flatMap(([kind, requested, eligible]) => {
      const eligibleIds = new Set(eligible.map((item) => item.id));
      const missing = requested.filter((id) => !eligibleIds.has(id));
      return missing.length ? [`${kind}: ${missing.join(', ')}`] : [];
    });
    if (details.length) {
      throw new ConflictException(
        `Archived or unavailable inventory records cannot be newly linked (${details.join('; ')}). Existing archived links may be retained or removed.`,
      );
    }
  }

  // --- Category CRUD ---
  async createCategory(name: string, icon?: string, userId?: string) {
    const category = await this.prisma.knowledgeCategory.create({
      data: { name, icon },
    });

    if (userId) {
      await this.prisma.auditLog.create({
        data: {
          userId,
          action: AuditAction.CREATE_KB_CATEGORY,
          targetId: category.id,
          details: JSON.stringify({ name: category.name }),
        },
      });
    }

    return category;
  }

  async initializeDefaults(authorId: string) {
    const defaults = [
      {
        name: 'Infrastructure',
        icon: 'cloud',
        documents: [
          {
            title: 'How to Resize Storage on Azure Managed Disks',
            content: `## How to Resize Storage on Azure Managed Disks
A complete guide to resizing virtual machine disks on Azure without causing downtime.

### 1. Prerequisites
* Verify that the VM is in a healthy state.
* Always take a snapshot or back up your data before proceeding.

### 2. Steps in the Azure Portal
1. Navigate to the VM's Resource Group.
2. Select **Disks** from the left-hand menu.
3. Click on the disk you wish to resize.
4. Go to **Size + Performance** and enter the desired size.
5. Click **Save** to apply changes.

### 3. Expanding the Volume at the OS Level
* **Windows:** Use Disk Management or the PowerShell command \`Resize-Partition\`.
* **Linux:** Use the command \`resize2fs\` or \`xfs_growfs\` depending on the filesystem type.`,
          },
          {
            title: 'Troubleshooting Network Latency in Branches',
            content: `## Troubleshooting Network Latency in Branches
Troubleshooting guide for branch IT staff to diagnose network latency using MTR and Traceroute.

### 1. Basic Ping Test
\`\`\`bash
ping -c 50 gateway.branch.local
\`\`\`

### 2. Using MTR (My Traceroute)
Identify packet loss and latency across the network path:
\`\`\`bash
mtr -c 100 -r destination.ip
\`\`\``,
          },
        ],
      },
      {
        name: 'Security',
        icon: 'admin_panel_settings',
        documents: [
          {
            title: 'Annual Backup Policy 2024',
            content: `## Annual Backup Policy 2024
Official policy defining backup frequency (RPO/RTO) for all infrastructure servers.

### 1. Backup Frequency
* **Production Database:** Backup every 4 hours (RPO = 4 hours).
* **Application Config & Server Image:** Backup daily at 01:00 AM.

### 2. Storage Targets
* **Local Storage:** Stored on the branch NAS for 7 days.
* **Cloud Storage:** Archived in Azure Blob or AWS S3 Cold Storage for 30 days.`,
          },
        ],
      },
      {
        name: 'User Guides',
        icon: 'library_books',
        documents: [
          {
            title: 'VPN Configuration for Onboarding (macOS & Windows 11)',
            content: `## VPN Configuration Guide (macOS & Windows 11)
Step-by-step instructions for installing GlobalProtect VPN and registering MFA via Microsoft Authenticator.

### 1. GlobalProtect VPN Client Installation
* **Windows 11:** Download the installer from the IT Portal and double-click the \`.msi\` file.
* **macOS:** Download the macOS version, install via the \`.pkg\` file, and allow System Extension in System Settings.

### 2. Multi-Factor Authentication (MFA) Registration
1. Open the **Microsoft Authenticator** app on your mobile device.
2. Add a **Work or School** account.
3. Scan the QR code displayed on your computer screen to pair your account.`,
          },
        ],
      },
      { name: 'Troubleshooting', icon: 'build' },
      { name: 'Compliance & Standards', icon: 'verified_user' },
      { name: 'Release Notes', icon: 'new_releases' },
    ];

    for (const item of defaults) {
      const category = await this.prisma.knowledgeCategory.upsert({
        where: { name: item.name },
        update: {},
        create: { name: item.name, icon: item.icon },
      });

      // Create sample documents if provided
      if (item.documents) {
        for (const doc of item.documents) {
          const exists = await this.prisma.knowledgeDocument.findFirst({
            where: { title: doc.title, categoryId: category.id },
          });
          if (!exists) {
            await this.prisma.knowledgeDocument.create({
              data: {
                ...doc,
                categoryId: category.id,
                authorId: authorId,
              },
            });
          }
        }
      }
    }
    return { success: true };
  }

  async deleteCategory(id: string, userId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const count = await tx.knowledgeDocument.count({
        where: { categoryId: id },
      });

      if (count > 0) {
        throw new ConflictException(
          'Cannot delete category with existing documents. Move or delete documents first.',
        );
      }

      const deleted = await tx.knowledgeCategory.delete({ where: { id } });
      if (userId) {
        await tx.auditLog.create({
          data: {
            userId,
            action: AuditAction.DELETE_KB_CATEGORY,
            targetId: id,
            details: JSON.stringify({ name: deleted.name }),
          },
        });
      }
      return deleted;
    });
  }

  async findAllCategories() {
    return this.prisma.knowledgeCategory.findMany({
      include: {
        _count: {
          select: { documents: true },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  async findCategory(
    id: string,
    options: { page?: number; limit?: number; q?: string; sortBy?: string } = {},
  ) {
    const page = Math.max(1, Math.floor(options.page || 1));
    const limit = Math.min(Math.max(1, Math.floor(options.limit || 20)), 100);
    const query = options.q?.trim();
    const category = await this.prisma.knowledgeCategory.findUnique({
      where: { id },
      include: {
        _count: { select: { documents: true } },
      },
    });
    if (!category) throw new NotFoundException('Category not found');

    const where: Prisma.KnowledgeDocumentWhereInput = {
      categoryId: id,
      ...(query
        ? {
            OR: [
              { title: { contains: query, mode: 'insensitive' } },
              { content: { contains: query, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const orderBy =
      options.sortBy === 'popular'
        ? [{ viewCount: 'desc' as const }, { id: 'asc' as const }]
        : options.sortBy === 'az'
          ? [{ title: 'asc' as const }, { id: 'asc' as const }]
          : [{ createdAt: 'desc' as const }, { id: 'asc' as const }];
    const [documents, total, viewSummary] = await Promise.all([
      this.prisma.knowledgeDocument.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        include: {
          category: true,
          author: { select: { displayName: true, avatarSeed: true } },
        },
        orderBy,
      }),
      this.prisma.knowledgeDocument.count({ where }),
      this.prisma.knowledgeDocument.aggregate({
        where: { categoryId: id },
        _sum: { viewCount: true },
      }),
    ]);
    return {
      ...category,
      documents,
      totalDocuments: category._count.documents,
      totalViews: viewSummary._sum.viewCount ?? 0,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // --- Document CRUD ---
  async createDocument(data: {
    title: string;
    content: string;
    categoryId: string;
    authorId: string;
    applicationIds?: string[];
    assetIds?: string[];
    vmIds?: string[];
    databaseIds?: string[];
  }) {
    const sanitizedContent = sanitizeHtml(data.content);
    const links = {
      applicationIds: [...new Set(data.applicationIds ?? [])],
      assetIds: [...new Set(data.assetIds ?? [])],
      vmIds: [...new Set(data.vmIds ?? [])],
      databaseIds: [...new Set(data.databaseIds ?? [])],
    };
    const document = await this.prisma.$transaction(async (tx) => {
      await this.assertNewDocumentLinksAreEligible(tx, links);
      const created = await tx.knowledgeDocument.create({
      data: {
        title: data.title,
        categoryId: data.categoryId,
        authorId: data.authorId,
        content: sanitizedContent,
        applicationLinks: {
          create: links.applicationIds.map((applicationId) => ({
            applicationId,
          })),
        },
        assetLinks: {
          create: links.assetIds.map((assetId) => ({ assetId })),
        },
        vmLinks: {
          create: links.vmIds.map((vmId) => ({ vmId })),
        },
        databaseLinks: {
          create: links.databaseIds.map((databaseId) => ({
            databaseId,
          })),
        },
      },
      include: {
        category: true,
        author: { select: { displayName: true } },
        applicationLinks: {
          include: { application: { select: { id: true, name: true } } },
        },
        assetLinks: {
          include: {
            asset: { select: { id: true, name: true, assetId: true } },
          },
        },
        vmLinks: {
          include: {
            vm: { select: { id: true, systemName: true, primaryIp: true } },
          },
        },
        databaseLinks: {
          include: {
            database: { select: { id: true, name: true, engine: true } },
          },
        },
      },
    });

      await tx.auditLog.create({
      data: {
        userId: data.authorId,
        action: AuditAction.CREATE_KB_DOCUMENT,
        targetId: created.id,
        details: JSON.stringify({
          title: created.title,
          categoryId: created.categoryId,
        }),
      },
    });
      return created;
    });

    return document;
  }

  async findAllDocuments(categoryId?: string, page = 1, limit = 50) {
    const safePage = Math.max(1, Math.floor(page || 1));
    const safeLimit = Math.min(Math.max(1, Math.floor(limit || 50)), 100);
    const where = categoryId ? { categoryId } : undefined;
    const [documents, total] = await Promise.all([
      this.prisma.knowledgeDocument.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: {
        category: true,
        author: {
          select: { id: true, displayName: true, username: true },
        },
        applicationLinks: {
          include: { application: { select: { id: true, name: true } } },
        },
        assetLinks: {
          include: {
            asset: { select: { id: true, name: true, assetId: true } },
          },
        },
        vmLinks: {
          include: {
            vm: { select: { id: true, systemName: true, primaryIp: true } },
          },
        },
        databaseLinks: {
          include: {
            database: { select: { id: true, name: true, engine: true } },
          },
        },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      }),
      this.prisma.knowledgeDocument.count({ where }),
    ]);
    return {
      data: documents,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }

  async searchDocuments(q: string, limit = 50) {
    const query = q.trim();
    if (!query) return [];

    return this.prisma.knowledgeDocument.findMany({
      where: {
        OR: [
          { title: { contains: query, mode: 'insensitive' } },
          { content: { contains: query, mode: 'insensitive' } },
          { category: { name: { contains: query, mode: 'insensitive' } } },
        ],
      },
      take: Math.min(Math.max(limit, 1), 100),
      select: {
        id: true,
        title: true,
        content: true,
        viewCount: true,
        createdAt: true,
        updatedAt: true,
        categoryId: true,
        category: { select: { id: true, name: true, icon: true } },
        authorId: true,
        author: { select: { displayName: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async findDocument(id: string) {
    const doc = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      include: {
        category: true,
        author: {
          select: { id: true, displayName: true, username: true },
        },
        applicationLinks: {
          include: { application: { select: { id: true, name: true } } },
        },
        assetLinks: {
          include: {
            asset: { select: { id: true, name: true, assetId: true } },
          },
        },
        vmLinks: {
          include: {
            vm: { select: { id: true, systemName: true, primaryIp: true } },
          },
        },
        databaseLinks: {
          include: {
            database: { select: { id: true, name: true, engine: true } },
          },
        },
      },
    });

    if (!doc) throw new NotFoundException('Document not found');

    // Increment view count (optional but good practice)
    await this.prisma.knowledgeDocument.update({
      where: { id },
      data: { viewCount: { increment: 1 } },
    });

    return doc;
  }

  async findPublicDocument(id: string) {
    const doc = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        content: true,
        categoryId: true,
        category: { select: { id: true, name: true, icon: true } },
        author: { select: { displayName: true } },
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!doc) throw new NotFoundException('Document not found');

    await this.prisma.knowledgeDocument.update({
      where: { id },
      data: { viewCount: { increment: 1 } },
    });

    return doc;
  }

  async updateDocument(
    id: string,
    data: Prisma.KnowledgeDocumentUpdateInput & {
      applicationIds?: string[];
      assetIds?: string[];
      vmIds?: string[];
      databaseIds?: string[];
    },
    userId?: string,
  ) {
    const { applicationIds, assetIds, vmIds, databaseIds, ...documentData } =
      data;
    const submittedIds = {
      applicationIds: applicationIds === undefined ? undefined : [...new Set(applicationIds)],
      assetIds: assetIds === undefined ? undefined : [...new Set(assetIds)],
      vmIds: vmIds === undefined ? undefined : [...new Set(vmIds)],
      databaseIds: databaseIds === undefined ? undefined : [...new Set(databaseIds)],
    };
    const updateData = { ...documentData };
    if (typeof updateData.content === 'string') {
      updateData.content = sanitizeHtml(updateData.content);
    } else if (
      updateData.content &&
      typeof updateData.content === 'object' &&
      'set' in updateData.content
    ) {
      const setVal = updateData.content.set;
      if (typeof setVal === 'string') {
        updateData.content = { set: sanitizeHtml(setVal) };
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const retained: {
        applicationIds?: Set<string>;
        assetIds?: Set<string>;
        vmIds?: Set<string>;
        databaseIds?: Set<string>;
      } = {};
      if (submittedIds.applicationIds !== undefined) {
        const links = await tx.knowledgeDocumentApplication.findMany({ where: { documentId: id }, select: { applicationId: true } });
        retained.applicationIds = new Set(links.map((link) => link.applicationId));
      }
      if (submittedIds.assetIds !== undefined) {
        const links = await tx.knowledgeDocumentAsset.findMany({ where: { documentId: id }, select: { assetId: true } });
        retained.assetIds = new Set(links.map((link) => link.assetId));
      }
      if (submittedIds.vmIds !== undefined) {
        const links = await tx.knowledgeDocumentVm.findMany({ where: { documentId: id }, select: { vmId: true } });
        retained.vmIds = new Set(links.map((link) => link.vmId));
      }
      if (submittedIds.databaseIds !== undefined) {
        const links = await tx.knowledgeDocumentDatabase.findMany({ where: { documentId: id }, select: { databaseId: true } });
        retained.databaseIds = new Set(links.map((link) => link.databaseId));
      }
      await this.assertNewDocumentLinksAreEligible(tx, submittedIds, retained);
      if (
        submittedIds.applicationIds !== undefined ||
        submittedIds.assetIds !== undefined ||
        submittedIds.vmIds !== undefined ||
        submittedIds.databaseIds !== undefined
      ) {
        await Promise.all([
          submittedIds.applicationIds !== undefined
            ? tx.knowledgeDocumentApplication.deleteMany({
                where: { documentId: id },
              })
            : Promise.resolve(),
          submittedIds.assetIds !== undefined
            ? tx.knowledgeDocumentAsset.deleteMany({
                where: { documentId: id },
              })
            : Promise.resolve(),
          submittedIds.vmIds !== undefined
            ? tx.knowledgeDocumentVm.deleteMany({ where: { documentId: id } })
            : Promise.resolve(),
          submittedIds.databaseIds !== undefined
            ? tx.knowledgeDocumentDatabase.deleteMany({
                where: { documentId: id },
              })
            : Promise.resolve(),
        ]);
      }

      const result = await tx.knowledgeDocument.update({
        where: { id },
        data: {
          ...updateData,
          ...(submittedIds.applicationIds !== undefined
            ? {
                applicationLinks: {
                  create: submittedIds.applicationIds.map((applicationId) => ({
                    applicationId,
                  })),
                },
              }
            : {}),
          ...(submittedIds.assetIds !== undefined
            ? {
                assetLinks: {
                  create: submittedIds.assetIds.map((assetId) => ({ assetId })),
                },
              }
            : {}),
          ...(submittedIds.vmIds !== undefined
            ? { vmLinks: { create: submittedIds.vmIds.map((vmId) => ({ vmId })) } }
            : {}),
          ...(submittedIds.databaseIds !== undefined
            ? {
                databaseLinks: {
                  create: submittedIds.databaseIds.map((databaseId) => ({ databaseId })),
                },
              }
            : {}),
        },
        include: {
          category: true,
          author: { select: { id: true, displayName: true, username: true } },
          applicationLinks: {
            include: { application: { select: { id: true, name: true } } },
          },
          assetLinks: {
            include: {
              asset: { select: { id: true, name: true, assetId: true } },
            },
          },
          vmLinks: {
            include: {
              vm: { select: { id: true, systemName: true, primaryIp: true } },
            },
          },
          databaseLinks: {
            include: {
              database: { select: { id: true, name: true, engine: true } },
            },
          },
        },
      });
      if (userId) {
        await tx.auditLog.create({
          data: {
            userId,
            action: AuditAction.UPDATE_KB_DOCUMENT,
            targetId: id,
            details: JSON.stringify({ title: result.title, categoryId: result.categoryId }),
          },
        });
      }
      return result;
    });

    return updated;
  }

  async removeDocument(id: string, userId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const deleted = await tx.knowledgeDocument.delete({ where: { id } });
      if (userId) {
        await tx.auditLog.create({
          data: {
            userId,
            action: AuditAction.DELETE_KB_DOCUMENT,
            targetId: id,
            details: JSON.stringify({ title: deleted.title }),
          },
        });
      }
      return deleted;
    });
  }

  async recordImageUpload(filename: string, userId: string) {
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.UPLOAD_KB_IMAGE,
        details: JSON.stringify({ filename }),
      },
    });
  }

  async getRecentDocuments(limit: number = 5) {
    return this.prisma.knowledgeDocument.findMany({
      take: limit,
      include: {
        category: true,
        author: { select: { displayName: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }
}
