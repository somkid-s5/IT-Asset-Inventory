import { writeFile } from "node:fs/promises";
import { createHmac, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function summarizeLatencies(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error("Expected at least one latency sample.");
  }
  if (samples.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error("Latency samples must be finite non-negative numbers.");
  }

  const sorted = [...samples].sort((left, right) => left - right);
  const nearestRank = (percentile) =>
    sorted[Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1)];

  return {
    count: sorted.length,
    p50Ms: roundMs(nearestRank(50)),
    p95Ms: roundMs(nearestRank(95)),
    maxMs: roundMs(sorted.at(-1)),
  };
}

export function getAccessTokenCookie(setCookieHeaders) {
  for (const header of setCookieHeaders) {
    const cookie = header.split(";", 1)[0]?.trim();
    if (
      cookie?.startsWith("access_token=") &&
      cookie.length > "access_token=".length
    ) {
      return cookie;
    }
  }
  throw new Error("Login response did not set the access_token cookie.");
}

export function createWorkloadToken(
  user,
  secret,
  issuedAt = Math.floor(Date.now() / 1000),
) {
  if (!user?.id || !user?.username || !user?.role || !secret) {
    throw new Error(
      "A persisted user and ephemeral signing secret are required.",
    );
  }
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      username: user.username,
      role: user.role.toUpperCase(),
      sv: 1,
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  ).toString("base64url");
  const unsignedToken = `${header}.${payload}`;
  const signature = createHmac("sha256", secret)
    .update(unsignedToken)
    .digest("base64url");
  return `${unsignedToken}.${signature}`;
}

function roundMs(value) {
  return Math.round(value * 10) / 10;
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for API load acceptance.`);
  return value;
}

async function login(baseUrl, credentials) {
  const response = await fetch(new URL("/api/auth/login", baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: credentials.username,
      password: credentials.password,
    }),
  });
  if (response.status !== 200) {
    throw new Error(
      `Login for the ${credentials.role} workload returned HTTP ${response.status}.`,
    );
  }
  const cookie = getAccessTokenCookie(response.headers.getSetCookie());
  await response.body?.cancel();
  return { role: credentials.role, cookie };
}

async function createLoadUsers(baseUrl, adminSession, concurrency) {
  const nonce = randomBytes(5).toString("hex");
  const createdUsers = [];
  const roles = ["ADMIN", "EDITOR", "VIEWER"];

  try {
    for (let index = 0; index < concurrency; index += 1) {
      const role = roles[index % roles.length];
      const username = `perf${nonce}${index + 1}`;
      const password = `Perf-${randomBytes(18).toString("base64url")}-Aa1!`;
      const response = await fetch(new URL("/api/users", baseUrl), {
        method: "POST",
        headers: {
          cookie: adminSession.cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          username,
          displayName: `Acceptance Load User ${index + 1}`,
          password,
          role,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status !== 201 || !body.id) {
        throw new Error(
          `Could not create a synthetic ${role} load user (HTTP ${response.status}).`,
        );
      }
      createdUsers.push({
        id: body.id,
        role: role.toLowerCase(),
        username,
        password,
      });
    }
  } catch (error) {
    await deleteLoadUsers(baseUrl, adminSession, createdUsers);
    throw error;
  }

  return createdUsers;
}

async function deleteLoadUsers(baseUrl, adminSession, users) {
  const failures = [];
  for (const user of users) {
    const response = await fetch(
      new URL(`/api/users/${encodeURIComponent(user.id)}`, baseUrl),
      {
        method: "DELETE",
        headers: { cookie: adminSession.cookie },
      },
    ).catch(() => null);
    if (!response || response.status < 200 || response.status >= 300) {
      failures.push(user.id);
    } else {
      await response.body?.cancel();
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Could not clean up ${failures.length} synthetic load user(s).`,
    );
  }
}

async function requestList(baseUrl, session, endpoint) {
  const started = performance.now();
  const response = await fetch(new URL(endpoint, baseUrl), {
    headers: {
      authorization: session.authorization,
      accept: "application/json",
    },
  });
  await response.arrayBuffer();
  const durationMs = roundMs(performance.now() - started);
  if (response.status !== 200) {
    throw new Error(
      `${session.role} ${endpoint} returned HTTP ${response.status}.`,
    );
  }
  return {
    role: session.role,
    endpoint,
    status: response.status,
    durationMs,
  };
}

async function runListWorkload(baseUrl, sessions, rounds, endpoints) {
  const samples = [];
  for (let round = 0; round < rounds; round += 1) {
    const currentRound = await Promise.all(
      sessions.map((session, clientIndex) =>
        requestList(
          baseUrl,
          session,
          endpoints[(clientIndex + round) % endpoints.length],
        ),
      ),
    );
    samples.push(
      ...currentRound.map((sample, clientIndex) => ({
        ...sample,
        client: clientIndex + 1,
        round: round + 1,
      })),
    );
  }
  return {
    ...summarizeLatencies(samples.map((sample) => sample.durationMs)),
    http200: samples.filter((sample) => sample.status === 200).length,
    samples,
  };
}

async function runExport(baseUrl, adminSession, adminPassword) {
  const started = performance.now();
  const response = await fetch(new URL("/api/export/inventory", baseUrl), {
    method: "POST",
    headers: {
      authorization: adminSession.authorization,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      passphrase: "synthetic-acceptance-workbook-passphrase",
      confirmPassphrase: "synthetic-acceptance-workbook-passphrase",
      currentPassword: adminPassword,
    }),
  });
  const workbook = await response.arrayBuffer();
  const result = {
    status: response.status,
    bytes: workbook.byteLength,
    durationMs: roundMs(performance.now() - started),
  };
  if (![200, 201].includes(response.status) || result.bytes === 0) {
    throw new Error(
      `Encrypted inventory export returned HTTP ${result.status} with ${result.bytes} bytes.`,
    );
  }
  return result;
}

async function runExportDuringTopologyChange(
  baseUrl,
  adminSession,
  adminPassword,
) {
  const marker = `Export Snapshot ${randomBytes(5).toString("hex")}`;
  const headers = {
    authorization: adminSession.authorization,
    accept: "application/json",
    "content-type": "application/json",
  };
  const requestJson = async (endpoint, options = {}, expectedStatus = 200) => {
    const response = await fetch(new URL(endpoint, baseUrl), {
      headers,
      ...options,
    });
    const body = await response.text();
    if (response.status !== expectedStatus) {
      throw new Error(
        `Topology acceptance ${endpoint} returned HTTP ${response.status}; expected ${expectedStatus}.`,
      );
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new Error(`Topology acceptance ${endpoint} returned invalid JSON.`);
    }
  };

  const assetOptions = await requestJson(
    "/api/relation-options?kind=assets&q=T16-DENSE-RELEASE-ASSET-&page=1&pageSize=25",
  );
  const firstAsset = assetOptions.items?.find(
    (asset) => asset.label === "T16-DENSE-RELEASE-ASSET-001",
  );
  const secondAsset = assetOptions.items?.find(
    (asset) => asset.label === "T16-DENSE-RELEASE-ASSET-002",
  );
  if (!firstAsset?.id || !secondAsset?.id) {
    throw new Error("Topology acceptance requires the two dense Asset fixtures.");
  }

  const application = await requestJson(
    "/api/applications",
    {
      method: "POST",
      body: JSON.stringify({
        name: marker,
        technicalOwner: "Synthetic acceptance owner",
        environments: [
          {
            name: "TEST",
            noDatabase: true,
            components: [
              {
                name: `${marker} component`,
                assetIds: [firstAsset.id],
              },
            ],
          },
        ],
      }),
    },
    201,
  );
  const applicationId = application.id;
  const environmentId = application.environments?.[0]?.id;
  const componentId = application.environments?.[0]?.components?.[0]?.id;
  if (!applicationId || !environmentId || !componentId) {
    throw new Error("Topology acceptance could not read created fixture IDs.");
  }

  try {
    const exportStartedAt = Date.now();
    let exportFinishedAt = 0;
    const exportPromise = runExport(baseUrl, adminSession, adminPassword).finally(
      () => {
        exportFinishedAt = Date.now();
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    const topologyStartedAt = Date.now();
    let topologyFinishedAt = 0;
    const topologyPromise = requestJson(
      `/api/applications/${applicationId}/environments/${environmentId}/components/${componentId}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          name: `${marker} component`,
          assetIds: [firstAsset.id, secondAsset.id],
        }),
      },
    ).finally(() => {
      topologyFinishedAt = Date.now();
    });
    const [exportResult, updatedApplication] = await Promise.all([
      exportPromise,
      topologyPromise,
    ]);
    const overlapMs =
      Math.min(exportFinishedAt, topologyFinishedAt) -
      Math.max(exportStartedAt, topologyStartedAt);
    if (overlapMs <= 0) {
      throw new Error(
        "The topology mutation did not overlap the active inventory export.",
      );
    }

    const persisted = await requestJson(`/api/applications/${applicationId}`);
    const persistedAssetIds = persisted.environments
      ?.flatMap((environment) => environment.components ?? [])
      .flatMap((component) => component.assets ?? [])
      .map((asset) => asset.id);
    if (
      !persistedAssetIds?.includes(firstAsset.id) ||
      !persistedAssetIds.includes(secondAsset.id) ||
      updatedApplication.id !== applicationId
    ) {
      throw new Error(
        "The export-time topology update did not persist both Asset relationships.",
      );
    }

    return {
      status: "PASS",
      exportStatus: exportResult.status,
      exportBytes: exportResult.bytes,
      overlapMs,
      topologyAssetCount: persistedAssetIds.length,
    };
  } finally {
    await requestJson(`/api/applications/${applicationId}/archive`, {
      method: "PATCH",
    });
  }
}

async function verifyDenseSearchCoverage(baseUrl, adminSession) {
  const marker = "T16-DENSE-RELEASE";
  const getJson = async (endpoint) => {
    const response = await fetch(new URL(endpoint, baseUrl), {
      headers: {
        authorization: adminSession.authorization,
        accept: "application/json",
      },
    });
    const body = await response.text();
    if (response.status !== 200) {
      throw new Error(
        `Dense search ${endpoint} returned HTTP ${response.status}.`,
      );
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new Error(`Dense search ${endpoint} returned invalid JSON.`);
    }
  };
  const requireCondition = (condition, message) => {
    if (!condition) throw new Error(`Dense search acceptance failed: ${message}`);
  };

  const assetPage = await getJson(
    `/api/relation-options?kind=assets&q=${marker}-ASSET-&page=3&pageSize=100`,
  );
  requireCondition(
    assetPage.total === 225 &&
      assetPage.items?.length === 25 &&
      assetPage.hasMore === false,
    "Asset search must reach the final page of all 225 fixture records.",
  );

  const databasePage = await getJson(
    `/api/relation-options?kind=databases&q=${marker}-DATABASE-&page=3&pageSize=100`,
  );
  requireCondition(
    databasePage.total === 225 &&
      databasePage.items?.length === 25 &&
      databasePage.hasMore === false,
    "Database search must reach the final page of all 225 fixture records.",
  );

  const vmBoundary = await getJson(
    `/api/vm/inventory?view=ACTIVE&page=1&limit=20&q=${marker}-VM-1001`,
  );
  requireCondition(
    vmBoundary.total === 1 &&
      vmBoundary.data?.some((item) => item.systemName === `${marker}-VM-1001`),
    "Active VM search must find fixture record 1001 beyond the first page.",
  );

  const discoveryBoundary = await getJson(
    `/api/vm/discoveries?view=PENDING&page=1&limit=20&q=${marker}-DISCOVERY-1001`,
  );
  requireCondition(
    discoveryBoundary.total === 1 &&
      discoveryBoundary.data?.some(
        (item) => item.systemName === `${marker}-DISCOVERY-1001`,
      ),
    "Pending discovery search must find fixture record 1001 beyond the first page.",
  );

  const oldAudit = await getJson(
    `/api/audit-logs?search=${marker}-AUDIT-001&page=1&limit=20`,
  );
  requireCondition(
    oldAudit.meta?.total === 1 &&
      oldAudit.data?.some((item) => item.details === `${marker}-AUDIT-001`),
    "Audit search must find the oldest fixture record beyond the first page.",
  );

  return {
    status: "PASS",
    assetPageThree: assetPage.items.length,
    assetsTotal: assetPage.total,
    databasePageThree: databasePage.items.length,
    databasesTotal: databasePage.total,
    vmBoundary: `${marker}-VM-1001`,
    discoveryBoundary: `${marker}-DISCOVERY-1001`,
    oldAuditSearch: `${marker}-AUDIT-001`,
  };
}

export async function runApiLoadAcceptance({
  baseUrl,
  adminPassword,
  jwtSecret,
  concurrency = 8,
  rounds = 5,
  maxP95Ms = 1000,
}) {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("Concurrency must be a positive integer.");
  }
  if (!Number.isInteger(rounds) || rounds < 1) {
    throw new Error("Rounds must be a positive integer.");
  }
  if (!jwtSecret)
    throw new Error("An ephemeral JWT signing secret is required.");

  const admin = await login(baseUrl, {
    role: "admin",
    username: "admin",
    password: adminPassword,
  });
  const createdUsers = await createLoadUsers(baseUrl, admin, concurrency);
  let baseline;
  let duringExport;
  let exportResult;
  let denseSearch;
  let topologyDuringExport;
  try {
    // Generate short-lived tokens only for the load harness. The real
    // application still validates every request against the persisted user,
    // current role, session version, and revocation state.
    const sessions = createdUsers.map((user) => ({
      role: user.role,
      authorization: `Bearer ${createWorkloadToken(user, jwtSecret)}`,
    }));
    denseSearch = await verifyDenseSearchCoverage(
      baseUrl,
      sessions.find((session) => session.role === "admin"),
    );
    topologyDuringExport = await runExportDuringTopologyChange(
      baseUrl,
      sessions.find((session) => session.role === "admin"),
      createdUsers.find((user) => user.role === "admin").password,
    );
    const endpoints = [
      "/api/applications?page=1&limit=25",
      "/api/assets?page=1&limit=25",
      "/api/databases?page=1&limit=25",
      "/api/vm/inventory?page=1&limit=25",
    ];

    baseline = await runListWorkload(baseUrl, sessions, rounds, endpoints);
    const exportAndTraffic = await Promise.all([
      runExport(
        baseUrl,
        sessions.find((session) => session.role === "admin"),
        createdUsers.find((user) => user.role === "admin").password,
      ),
      runListWorkload(baseUrl, sessions, rounds, endpoints),
    ]);
    exportResult = exportAndTraffic[0];
    duringExport = exportAndTraffic[1];
  } finally {
    await deleteLoadUsers(baseUrl, admin, createdUsers);
  }

  const latencyGatePassed =
    baseline.p95Ms <= maxP95Ms && duringExport.p95Ms <= maxP95Ms;

  return {
    status: latencyGatePassed ? "PASS" : "FAIL",
    database: "dense PostgreSQL acceptance fixture",
    roles: ["Admin", "Editor", "Viewer"],
    concurrency,
    distinctUsers: createdUsers.length,
    roleCounts: {
      admin: createdUsers.filter((user) => user.role === "admin").length,
      editor: createdUsers.filter((user) => user.role === "editor").length,
      viewer: createdUsers.filter((user) => user.role === "viewer").length,
    },
    roundsPerClient: rounds,
    requestsPerProfile: concurrency * rounds,
    p95LimitMs: maxP95Ms,
    baseline,
    duringExport,
    export: exportResult,
    denseSearch,
    topologyDuringExport,
  };
}

async function main() {
  const baseUrl = requiredEnv("API_LOAD_BASE_URL");
  const outputPath = requiredEnv("API_LOAD_RESULT_FILE");
  const result = await runApiLoadAcceptance({
    baseUrl,
    adminPassword: requiredEnv("DEFAULT_ADMIN_PASSWORD"),
    jwtSecret: requiredEnv("API_LOAD_JWT_SECRET"),
  });
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.status !== "PASS") {
    throw new Error(
      `API p95 exceeded ${result.p95LimitMs} ms (baseline ${result.baseline.p95Ms} ms, during export ${result.duringExport.p95Ms} ms); samples saved to the evidence file.`,
    );
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "API load acceptance failed."}\n`,
    );
    process.exitCode = 1;
  });
}
