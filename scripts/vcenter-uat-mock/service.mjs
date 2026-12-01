export const UAT_SNAPSHOTS = Object.freeze([
  "baseline",
  "delta",
  "unavailable",
]);

const baselineCount = 100;
const listPaths = new Set(["/api/vcenter/vm", "/rest/vcenter/vm"]);

function assertSnapshot(snapshot) {
  if (!UAT_SNAPSHOTS.includes(snapshot)) {
    throw new Error(
      `Unknown vCenter UAT snapshot '${snapshot}'. Choose ${UAT_SNAPSHOTS.join(", ")}.`,
    );
  }
}

function makeVm(index, snapshot) {
  const suffix = String(index).padStart(3, "0");
  const changed = snapshot === "delta" && index === 2;
  const ipOctet = (index % 200) + 10;

  return {
    vm: `vm-${suffix}`,
    name: changed ? "FIN-APP-VM-002-RENAMED" : `FIN-APP-VM-${suffix}`,
    power_state: index % 10 === 0 ? "POWERED_OFF" : "POWERED_ON",
    cpu_count: changed ? 8 : 2 + (index % 4),
    memory_size_mib: changed ? 32768 : 4096 * (1 + (index % 4)),
    guest_os:
      index % 2 === 0
        ? "Microsoft Windows Server 2022 (64-bit)"
        : "Ubuntu Linux (64-bit)",
    cluster_name: `FIN-Cluster-${String((index % 3) + 1).padStart(2, "0")}`,
    host_name: `esxi-${String((index % 5) + 1).padStart(2, "0")}.uat.local`,
    ip_address: `10.42.${Math.floor((index - 1) / 200)}.${ipOctet}`,
  };
}

function getVmIndex(moid) {
  const match = /^vm-(\d{3})$/.exec(moid ?? "");
  return match ? Number(match[1]) : null;
}

export function snapshotVmList(snapshot) {
  assertSnapshot(snapshot);
  if (snapshot === "unavailable") return [];

  const indexes = Array.from({ length: baselineCount }, (_, offset) => offset + 1);
  if (snapshot === "delta") {
    indexes.splice(indexes.indexOf(100), 1);
    indexes.push(101);
  }

  return indexes.map((index) => {
    const vm = makeVm(index, snapshot);
    return {
      vm: vm.vm,
      name: vm.name,
      power_state: vm.power_state,
      cpu_count: vm.cpu_count,
      memory_size_mib: vm.memory_size_mib,
    };
  });
}

export function getMockResponse(snapshot, method, path) {
  assertSnapshot(snapshot);
  const normalizedPath = new URL(path, "https://vcenter-uat").pathname;

  if (snapshot === "unavailable") {
    return { resetConnection: true };
  }
  if (
    method === "POST" &&
    ["/api/session", "/rest/com/vmware/cis/session"].includes(normalizedPath)
  ) {
    return { status: 200, body: { value: "__SESSION_ID__" } };
  }
  if (method !== "GET") return { status: 405, body: { error: "Method not allowed" } };

  if (
    [
      "/rest/appliance/system/version",
      "/api/appliance/system/version",
    ].includes(normalizedPath)
  ) {
    return {
      status: 200,
      body: { version: "8.0.3", build: "synthetic-uat-build" },
    };
  }
  if (["/rest/vcenter/host", "/api/vcenter/host"].includes(normalizedPath)) {
    return {
      status: 200,
      body: Array.from({ length: 5 }, (_, offset) => {
        const number = String(offset + 1).padStart(2, "0");
        return {
          host: `host-${number}`,
          name: `esxi-${number}.uat.local`,
        };
      }),
    };
  }
  if (
    ["/rest/vcenter/cluster", "/api/vcenter/cluster"].includes(normalizedPath)
  ) {
    return {
      status: 200,
      body: Array.from({ length: 3 }, (_, offset) => {
        const number = String(offset + 1).padStart(2, "0");
        return {
          cluster: `domain-c${number}`,
          name: `FIN-Cluster-${number}`,
        };
      }),
    };
  }
  if (listPaths.has(normalizedPath)) {
    return { status: 200, body: snapshotVmList(snapshot) };
  }

  const identityMatch =
    /^\/(?:api|rest)\/vcenter\/vm\/(vm-\d{3})\/guest\/identity$/.exec(
      normalizedPath,
    );
  if (identityMatch) {
    const [, moid] = identityMatch;
    if (snapshot === "delta" && moid === "vm-003") {
      return {
        status: 503,
        body: { error: "Synthetic guest identity is temporarily unavailable." },
      };
    }
    const index = getVmIndex(moid);
    if (index === null || (snapshot === "delta" && index === 100)) {
      return { status: 404, body: { error: "Virtual machine not found." } };
    }
    const vm = makeVm(index, snapshot);
    return {
      status: 200,
      body: {
        host_name: `guest-${vm.name.toLowerCase()}.uat.local`,
        ip_address: vm.ip_address,
        full_name: { default_message: vm.guest_os },
      },
    };
  }

  const detailMatch = /^\/(?:api|rest)\/vcenter\/vm\/(vm-\d{3})$/.exec(
    normalizedPath,
  );
  if (detailMatch) {
    const [, moid] = detailMatch;
    const index = getVmIndex(moid);
    if (index === null || (snapshot === "delta" && index === 100)) {
      return { status: 404, body: { error: "Virtual machine not found." } };
    }
    const vm = makeVm(index, snapshot);
    return {
      status: 200,
      body: {
        name: vm.name,
        cluster_name: vm.cluster_name,
        host_name: vm.host_name,
        power_state: vm.power_state,
        guest_OS: vm.guest_os,
        hardware: {
          cpu: { count: vm.cpu_count },
          memory: { size_MiB: vm.memory_size_mib },
          disks: {
            "2000": {
              label: "Hard disk 1",
              capacity_bytes: 128 * 1024 * 1024 * 1024,
              backing: { datastore: "UAT-Shared-Datastore" },
            },
          },
          nics: {
            "4000": {
              label: "Network adapter 1",
              backing: { network_name: `FIN-VLAN-${(index % 3) + 1}` },
            },
          },
        },
      },
    };
  }

  return { status: 404, body: { error: "Resource not found." } };
}

function pathnameOnly(url) {
  try {
    return new URL(url, "https://vcenter-uat").pathname;
  } catch {
    return "/invalid-request";
  }
}

export function createRequestLogEntry(request, result) {
  const path = pathnameOnly(request.url);
  return {
    timestamp: new Date().toISOString(),
    method: String(request.method ?? "GET").toUpperCase(),
    path,
    status: result.status,
    snapshot: result.snapshot,
    ...(Number.isInteger(result.resultCount)
      ? { resultCount: result.resultCount }
      : {}),
  };
}

export function countVmListRequests(entries) {
  return entries.filter(
    (entry) =>
      entry.method === "GET" &&
      (entry.path === "/api/vcenter/vm" || entry.path === "/rest/vcenter/vm"),
  ).length;
}

export function parseRequestLog(contents) {
  return contents
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}
