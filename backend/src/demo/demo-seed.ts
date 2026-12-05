import * as bcrypt from 'bcrypt';
import * as crypto from 'node:crypto';
import {
  ApplicationEnvironmentName,
  AssetStatus,
  AssetType,
  DatabaseAccountScope,
  DatabaseStatus,
  Role,
} from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

export interface DemoSeedCounts {
  users: number;
  assets: number;
  vms: number;
  databases: number;
  applications: number;
  docs: number;
}

export async function resetAndSeedDemoDatabase(
  prisma: PrismaService,
  encrypt: (plain: string) => string,
): Promise<DemoSeedCounts> {
  // 1. Clear mutable demo tables in safe FK dependency order
  await prisma.tokenBlocklist.deleteMany({});
  await prisma.auditLog.deleteMany({});
  await prisma.knowledgeDocumentApplication.deleteMany({});
  await prisma.knowledgeDocumentAsset.deleteMany({});
  await prisma.knowledgeDocumentVm.deleteMany({});
  await prisma.knowledgeDocumentDatabase.deleteMany({});
  await prisma.knowledgeDocument.deleteMany({});
  await prisma.knowledgeCategory.deleteMany({});
  await prisma.assetAttachment.deleteMany({});
  await prisma.assetNote.deleteMany({});
  await prisma.iPAllocationCredential.deleteMany({});
  await prisma.credential.deleteMany({});
  await prisma.patchInfo.deleteMany({});
  await prisma.databaseAccount.deleteMany({});
  await prisma.logicalDatabase.deleteMany({});
  await prisma.databaseInventory.deleteMany({});
  await prisma.vmGuestAccount.deleteMany({});
  await prisma.vmDiscovery.deleteMany({});
  await prisma.vmInventory.deleteMany({});
  await prisma.vmVCenterSource.deleteMany({});
  await prisma.applicationCredential.deleteMany({});
  await prisma.applicationAccess.deleteMany({});
  await prisma.applicationComponentAsset.deleteMany({});
  await prisma.applicationComponentVm.deleteMany({});
  await prisma.applicationComponent.deleteMany({});
  await prisma.applicationEnvironment.deleteMany({});
  await prisma.application.deleteMany({});
  await prisma.iPAllocation.deleteMany({});
  await prisma.asset.deleteMany({});
  await prisma.user.deleteMany({});

  // 2. Seed 3 core demo users (Admin / Editor / Viewer)
  const fallbackPass = () => crypto.randomBytes(16).toString('hex');
  const [adminHash, editorHash, viewerHash] = await Promise.all([
    bcrypt.hash(process.env.DEFAULT_ADMIN_PASSWORD || fallbackPass(), 10),
    bcrypt.hash(process.env.DEFAULT_EDITOR_PASSWORD || fallbackPass(), 10),
    bcrypt.hash(process.env.DEFAULT_VIEWER_PASSWORD || fallbackPass(), 10),
  ]);

  const adminUser = await prisma.user.create({
    data: {
      username: 'admin',
      displayName: 'Infra Admin',
      avatarSeed: 'demo-admin-seed',
      email: 'admin@demo-sysops.smart-th.com',
      passwordHash: adminHash,
      mustChangePassword: false,
      role: Role.ADMIN,
    },
  });

  await prisma.user.create({
    data: {
      username: 'soc_analyst',
      displayName: 'SOC Analyst',
      avatarSeed: 'demo-editor-seed',
      email: 'editor@demo-sysops.smart-th.com',
      passwordHash: editorHash,
      mustChangePassword: false,
      role: Role.EDITOR,
    },
  });

  await prisma.user.create({
    data: {
      username: 'test_viewer',
      displayName: 'Audit Viewer',
      avatarSeed: 'demo-viewer-seed',
      email: 'viewer@demo-sysops.smart-th.com',
      passwordHash: viewerHash,
      mustChangePassword: false,
      role: Role.VIEWER,
    },
  });

  // 3. Seed 4 hardware assets + IP allocations + encrypted credentials
  const esxi01 = await prisma.asset.create({
    data: {
      assetId: 'SYS-ESXI-01',
      sn: 'SN-DELL-R750-001',
      name: 'ESXI-PROD-01',
      type: AssetType.SERVER,
      osVersion: 'VMware ESXi 8.0 U2',
      status: AssetStatus.ACTIVE,
      department: 'Infrastructure Operations',
      owner: 'infra-team',
      location: 'Bangkok DC1 · Rack A04',
      createdByUserId: adminUser.id,
      ipAllocations: {
        create: [
          { address: '10.10.1.11', type: 'Management', nodeLabel: 'MGMT' },
          { address: '10.10.2.11', type: 'vMotion', nodeLabel: 'VMOTION' },
        ],
      },
    },
    include: { ipAllocations: true },
  });

  const esxi02 = await prisma.asset.create({
    data: {
      assetId: 'SYS-ESXI-02',
      sn: 'SN-DELL-R750-002',
      name: 'ESXI-PROD-02',
      type: AssetType.SERVER,
      osVersion: 'VMware ESXi 8.0 U2',
      status: AssetStatus.ACTIVE,
      department: 'Infrastructure Operations',
      owner: 'infra-team',
      location: 'Bangkok DC1 · Rack A04',
      createdByUserId: adminUser.id,
      ipAllocations: {
        create: [
          { address: '10.10.1.12', type: 'Management', nodeLabel: 'MGMT' },
        ],
      },
    },
    include: { ipAllocations: true },
  });

  const san01 = await prisma.asset.create({
    data: {
      assetId: 'SYS-SAN-01',
      sn: 'SN-PURE-X50-001',
      name: 'SAN-PURE-01',
      type: AssetType.STORAGE,
      osVersion: 'Purity//FA 6.4',
      status: AssetStatus.ACTIVE,
      department: 'Storage & Backup',
      owner: 'storage-team',
      location: 'Bangkok DC1 · Rack A05',
      createdByUserId: adminUser.id,
      ipAllocations: {
        create: [
          { address: '10.10.5.10', type: 'Management', nodeLabel: 'CT0' },
        ],
      },
    },
  });

  const sw01 = await prisma.asset.create({
    data: {
      assetId: 'SYS-NET-01',
      sn: 'SN-CISCO-9300-01',
      name: 'SW-CORE-01',
      type: AssetType.SWITCH,
      osVersion: 'Cisco IOS-XE 17.9',
      status: AssetStatus.ACTIVE,
      department: 'Network Operations',
      owner: 'net-team',
      location: 'Bangkok DC1 · Core Row',
      createdByUserId: adminUser.id,
      ipAllocations: {
        create: [
          { address: '10.10.9.1', type: 'Management', nodeLabel: 'MGMT' },
        ],
      },
    },
  });

  const esxiCred = await prisma.credential.create({
    data: {
      assetId: esxi01.id,
      username: 'root',
      encryptedPassword: encrypt('DemoEsxi#2026!'),
      type: 'OS',
      nodeLabel: 'MGMT',
    },
  });

  if (esxi01.ipAllocations[0]) {
    await prisma.iPAllocationCredential.create({
      data: {
        ipAllocationId: esxi01.ipAllocations[0].id,
        credentialId: esxiCred.id,
      },
    });
  }

  // 4. Seed 1 vCenter source + 4 VMs + 2 VM Discoveries
  const vcSource = await prisma.vmVCenterSource.create({
    data: {
      name: 'vcenter-prod.demo.local',
      endpoint: 'https://vcenter-prod.demo.local',
      version: '8.0 U2',
      syncInterval: 60,
      status: 'HEALTHY',
      lastSyncAt: new Date(),
      notes: 'Simulated production vCenter cluster for interactive demo.',
      createdByUserId: adminUser.id,
    },
  });

  const vmApp01 = await prisma.vmInventory.create({
    data: {
      name: 'VM-APP-01',
      systemName: 'vm-app-01.demo.local',
      moid: 'vm-101',
      sourceId: vcSource.id,
      environment: 'PROD',
      cluster: 'Cluster-PROD-01',
      host: 'ESXI-PROD-01',
      guestOs: 'Ubuntu 24.04 LTS',
      primaryIp: '10.20.1.21',
      cpuCores: 8,
      memoryGb: 32,
      storageGb: 200,
      networkLabel: 'VLAN-120-APP',
      powerState: 'RUNNING',
      lifecycleState: 'ACTIVE',
      syncState: 'SYNCED',
      owner: 'app-ops',
      businessUnit: 'Digital Banking',
      slaTier: 'Tier-1',
      serviceRole: 'Core Web & API Gateway',
      criticality: 'BUSINESS_CRITICAL',
      description: 'Primary production application node behind F5 VIP.',
      notes: 'Managed via vCenter Cluster-PROD-01',
      lastSyncAt: new Date(),
      createdByUserId: adminUser.id,
    },
  });

  const vmDb01 = await prisma.vmInventory.create({
    data: {
      name: 'VM-DB-ORA01',
      systemName: 'vm-db-ora01.demo.local',
      moid: 'vm-102',
      sourceId: vcSource.id,
      environment: 'PROD',
      cluster: 'Cluster-PROD-01',
      host: 'ESXI-PROD-02',
      guestOs: 'Oracle Linux 8.9',
      primaryIp: '10.20.2.30',
      cpuCores: 16,
      memoryGb: 64,
      storageGb: 1024,
      networkLabel: 'VLAN-130-DB',
      powerState: 'RUNNING',
      lifecycleState: 'ACTIVE',
      syncState: 'SYNCED',
      owner: 'dba-team',
      businessUnit: 'Core Infrastructure',
      slaTier: 'Tier-1',
      serviceRole: 'Oracle 19c Primary Host',
      criticality: 'BUSINESS_CRITICAL',
      description: 'Primary Oracle 19c database virtual machine on Pure SAN.',
      notes: 'Backed up daily via NetBackup RMAN',
      lastSyncAt: new Date(),
      createdByUserId: adminUser.id,
    },
  });

  await prisma.vmInventory.createMany({
    data: [
      {
        name: 'VM-AD-DC01',
        systemName: 'vm-ad-dc01.demo.local',
        moid: 'vm-103',
        sourceId: vcSource.id,
        environment: 'PROD',
        cluster: 'Cluster-PROD-01',
        host: 'ESXI-PROD-01',
        guestOs: 'Windows Server 2022',
        primaryIp: '10.20.1.10',
        cpuCores: 4,
        memoryGb: 16,
        storageGb: 120,
        networkLabel: 'VLAN-110-IAM',
        powerState: 'RUNNING',
        lifecycleState: 'ACTIVE',
        syncState: 'SYNCED',
        owner: 'infra-team',
        businessUnit: 'Core Infrastructure',
        slaTier: 'Tier-1',
        serviceRole: 'Active Directory Domain Controller',
        criticality: 'BUSINESS_CRITICAL',
        description: 'Primary AD DS + DNS controller for 3,000 endpoints.',
        notes: 'FSMO role holder',
        lastSyncAt: new Date(),
        createdByUserId: adminUser.id,
      },
      {
        name: 'VM-MON-CMK01',
        systemName: 'vm-mon-cmk01.demo.local',
        moid: 'vm-104',
        sourceId: vcSource.id,
        environment: 'PROD',
        cluster: 'Cluster-PROD-01',
        host: 'ESXI-PROD-02',
        guestOs: 'Ubuntu 22.04 LTS',
        primaryIp: '10.20.4.50',
        cpuCores: 4,
        memoryGb: 16,
        storageGb: 250,
        networkLabel: 'VLAN-140-OPS',
        powerState: 'RUNNING',
        lifecycleState: 'ACTIVE',
        syncState: 'SYNCED',
        owner: 'infra-team',
        businessUnit: 'Operations',
        slaTier: 'Tier-2',
        serviceRole: 'Checkmk Monitoring Server',
        criticality: 'STANDARD',
        description: 'Centralized infrastructure monitoring and morning alerts.',
        notes: 'Polls 40+ ESXi hosts and 100+ VMs',
        lastSyncAt: new Date(),
        createdByUserId: adminUser.id,
      },
    ],
  });

  await prisma.vmDiscovery.createMany({
    data: [
      {
        name: 'vm-uat-payment-02',
        systemName: 'VM-UAT-PAY-02',
        moid: 'vm-disc-201',
        sourceId: vcSource.id,
        cluster: 'Cluster-UAT',
        host: 'ESXI-PROD-02',
        guestOs: 'Rocky Linux 9',
        primaryIp: '10.20.8.42',
        cpuCores: 4,
        memoryGb: 16,
        storageGb: 100,
        networkLabel: 'VLAN-220-UAT',
        powerState: 'RUNNING',
        state: 'READY_TO_PROMOTE',
        environment: 'UAT',
        serviceRole: 'Payment Worker',
        description: 'Ready to promote into managed VM inventory.',
        owner: 'app-ops',
        businessUnit: 'Digital Banking',
        slaTier: 'Tier-2',
        completeness: 100,
        missingFields: [],
        lastSeenAt: new Date(),
        tags: ['uat', 'ready'],
        guestAccountsCount: 0,
        createdByUserId: adminUser.id,
      },
      {
        name: 'vm-new-runner-01',
        systemName: 'VM-NEW-RUNNER-01',
        moid: 'vm-disc-202',
        sourceId: vcSource.id,
        cluster: 'Cluster-UAT',
        host: 'ESXI-PROD-01',
        guestOs: 'Ubuntu 24.04 LTS',
        primaryIp: '10.20.8.88',
        cpuCores: 2,
        memoryGb: 8,
        storageGb: 80,
        networkLabel: 'VLAN-220-UAT',
        powerState: 'RUNNING',
        state: 'DRIFTED',
        completeness: 40,
        missingFields: ['Environment', 'Service Role', 'Owner'],
        lastSeenAt: new Date(),
        tags: ['drifted'],
        guestAccountsCount: 0,
        notes: 'CPU resized in vCenter; awaiting owner context.',
        createdByUserId: adminUser.id,
      },
    ],
  });

  // 5. Seed 2 Databases + Logical Databases
  const oraDb = await prisma.databaseInventory.create({
    data: {
      name: 'ORA19C-CORE',
      engine: 'Oracle',
      version: '19c',
      environment: 'PROD',
      hostVmId: vmDb01.id,
      ipAddress: '10.20.2.30',
      port: '1521',
      serviceName: 'COREPDB',
      owner: 'dba-team',
      backupPolicy: 'RMAN Daily Incremental + Weekly Full (NetBackup)',
      replication: 'Data Guard Standby (DC2)',
      maintenanceWindow: 'Sun 01:00–03:00',
      status: DatabaseStatus.ACTIVE,
      note: 'Core production Oracle 19c instance.',
      createdByUserId: adminUser.id,
    },
  });

  const pgDb = await prisma.databaseInventory.create({
    data: {
      name: 'PG17-INVENTORY',
      engine: 'PostgreSQL',
      version: '17',
      environment: 'PROD',
      hostVmId: vmApp01.id,
      ipAddress: '10.20.1.21',
      port: '5432',
      serviceName: 'sysops_registry',
      owner: 'infra-team',
      backupPolicy: 'pg_dump hourly + daily snapshot',
      replication: 'Streaming Standby',
      maintenanceWindow: 'Sat 02:00–03:00',
      status: DatabaseStatus.ACTIVE,
      note: 'Backing database for internal operations tools.',
      createdByUserId: adminUser.id,
    },
  });

  // 6. Seed 2 Applications + Environments + Components
  const appPortal = await prisma.application.create({
    data: {
      name: 'Core Banking Portal',
      technicalOwner: 'app-ops',
      businessUnit: 'Digital Banking',
      description: 'Customer-facing portal and internal transaction API.',
      createdByUserId: adminUser.id,
    },
  });

  const appPortalProd = await prisma.applicationEnvironment.create({
    data: {
      applicationId: appPortal.id,
      name: ApplicationEnvironmentName.PROD,
      noDatabase: false,
      sortOrder: 0,
    },
  });

  const portalWeb = await prisma.applicationComponent.create({
    data: {
      environmentId: appPortalProd.id,
      name: 'Web Frontend',
      description: 'Next.js SSR portal behind load balancer',
      sortOrder: 0,
    },
  });

  const portalApi = await prisma.applicationComponent.create({
    data: {
      environmentId: appPortalProd.id,
      name: 'Transaction API',
      description: 'Core settlement & ledger service',
      sortOrder: 1,
    },
  });

  await prisma.applicationComponentVm.createMany({
    data: [
      { componentId: portalWeb.id, vmId: vmApp01.id, relationType: 'PRIMARY' },
      { componentId: portalApi.id, vmId: vmApp01.id, relationType: 'SHARED' },
    ],
  });

  await prisma.applicationComponentAsset.create({
    data: {
      componentId: portalApi.id,
      assetId: esxi01.id,
      relationType: 'HOST',
    },
  });

  await prisma.logicalDatabase.create({
    data: {
      databaseInventoryId: oraDb.id,
      name: 'CORE_LEDGER',
      description: 'Primary settlement schema',
      status: DatabaseStatus.ACTIVE,
      components: { connect: [{ id: portalApi.id }] },
    },
  });

  await prisma.logicalDatabase.create({
    data: {
      databaseInventoryId: pgDb.id,
      name: 'AUDIT_TRAIL',
      description: 'Operational event store',
      status: DatabaseStatus.ACTIVE,
    },
  });

  await prisma.databaseAccount.create({
    data: {
      databaseInventoryId: oraDb.id,
      username: 'svc_core_api',
      encryptedPassword: encrypt('OraSvcDemo#2026'),
      scope: DatabaseAccountScope.INSTANCE,
      note: 'Application service account',
    },
  });

  const appMonitor = await prisma.application.create({
    data: {
      name: 'Infra Monitoring Suite',
      technicalOwner: 'infra-team',
      businessUnit: 'Operations',
      description: 'Morning infrastructure health checks and alerting.',
      createdByUserId: adminUser.id,
    },
  });

  await prisma.applicationEnvironment.create({
    data: {
      applicationId: appMonitor.id,
      name: ApplicationEnvironmentName.PROD,
      noDatabase: true,
      sortOrder: 0,
    },
  });

  // 7. Seed 2 Knowledge Categories + 3 Runbooks
  const catRunbooks = await prisma.knowledgeCategory.create({
    data: { name: 'Incident Runbooks', icon: 'ShieldAlert' },
  });
  const catSop = await prisma.knowledgeCategory.create({
    data: { name: 'Standard Operating Procedures', icon: 'BookOpen' },
  });

  const doc1 = await prisma.knowledgeDocument.create({
    data: {
      title: 'SAN Fibre Channel Path Recovery Checklist',
      content:
        '# SAN Fibre Channel Path Recovery\n\n1. Check HBA link state on `ESXI-PROD-01` and `ESXI-PROD-02`.\n2. Verify Pure Storage `SAN-PURE-01` controller ports.\n3. Rescan storage adapters in vCenter after path restoration.',
      categoryId: catRunbooks.id,
      authorId: adminUser.id,
    },
  });

  await prisma.knowledgeDocumentAsset.createMany({
    data: [
      { documentId: doc1.id, assetId: esxi01.id },
      { documentId: doc1.id, assetId: esxi02.id },
      { documentId: doc1.id, assetId: san01.id },
    ],
  });

  const doc2 = await prisma.knowledgeDocument.create({
    data: {
      title: 'Oracle 19c RMAN Morning Verification',
      content:
        '# Oracle 19c RMAN Verification\n\n- Verify `ORA19C-CORE` listener status (`lsnrctl status`).\n- Confirm last NetBackup RMAN archivelog backup completed cleanly.',
      categoryId: catSop.id,
      authorId: adminUser.id,
    },
  });

  await prisma.knowledgeDocumentDatabase.create({
    data: { documentId: doc2.id, databaseId: oraDb.id },
  });

  const doc3 = await prisma.knowledgeDocument.create({
    data: {
      title: 'Core Switch VLAN & Port Audit SOP',
      content:
        '# Core Switch Audit\n\nReview trunk ports on `SW-CORE-01` before any maintenance window.',
      categoryId: catSop.id,
      authorId: adminUser.id,
    },
  });

  await prisma.knowledgeDocumentAsset.create({
    data: { documentId: doc3.id, assetId: sw01.id },
  });

  await prisma.knowledgeDocumentApplication.create({
    data: { documentId: doc1.id, applicationId: appPortal.id },
  });

  await prisma.knowledgeDocumentVm.create({
    data: { documentId: doc2.id, vmId: vmDb01.id },
  });

  return {
    users: 3,
    assets: 4,
    vms: 4,
    databases: 2,
    applications: 2,
    docs: 3,
  };
}
