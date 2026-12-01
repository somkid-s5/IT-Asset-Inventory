import { randomBytes, timingSafeEqual } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  countVmListRequests,
  createRequestLogEntry,
  getMockResponse,
  parseRequestLog,
  snapshotVmList,
  UAT_SNAPSHOTS,
} from "./service.mjs";

const statePath =
  process.env.VCENTER_UAT_STATE_PATH ?? "/var/lib/vcenter-uat/state.json";
const requestLogPath =
  process.env.VCENTER_UAT_REQUEST_LOG_PATH ??
  "/var/lib/vcenter-uat/requests.jsonl";
const tlsCertPath =
  process.env.VCENTER_UAT_TLS_CERT_PATH ?? "/run/vcenter-uat/server.crt";
const tlsKeyPath =
  process.env.VCENTER_UAT_TLS_KEY_PATH ?? "/run/vcenter-uat/server.key";
const apiPort = Number(process.env.VCENTER_UAT_API_PORT ?? 8443);
const healthPort = Number(process.env.VCENTER_UAT_HEALTH_PORT ?? 9080);
const validSessions = new Set();

async function readSnapshot() {
  try {
    const state = JSON.parse(await readFile(statePath, "utf8"));
    if (!UAT_SNAPSHOTS.includes(state.snapshot)) {
      throw new Error("Stored vCenter UAT snapshot is invalid.");
    }
    return state.snapshot;
  } catch (error) {
    if (error?.code === "ENOENT") return "baseline";
    throw error;
  }
}

async function writeSnapshot(snapshot) {
  snapshotVmList(snapshot);
  await mkdir(path.dirname(statePath), { recursive: true });
  const temporaryPath = `${statePath}.${process.pid}.tmp`;
  await writeFile(
    temporaryPath,
    `${JSON.stringify({ snapshot, changedAt: new Date().toISOString() }, null, 2)}\n`,
    { mode: 0o600 },
  );
  await rename(temporaryPath, statePath);
}

async function readRequestLog() {
  try {
    return parseRequestLog(await readFile(requestLogPath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

async function writeRequestLog(request, result) {
  await mkdir(path.dirname(requestLogPath), { recursive: true });
  const entry = createRequestLogEntry(request, result);
  await appendFile(requestLogPath, `${JSON.stringify(entry)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function credentialsMatch(authorization) {
  const username = process.env.VCENTER_UAT_USERNAME ?? "";
  const password = process.env.VCENTER_UAT_PASSWORD ?? "";
  const expected = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  if (!username || !password || typeof authorization !== "string") return false;
  const actualBuffer = Buffer.from(authorization);
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

async function logApiRequest(request, status, snapshot, resultCount) {
  await writeRequestLog(request, {
    status,
    snapshot,
    ...(Number.isInteger(resultCount) ? { resultCount } : {}),
  });
}

async function handleApiRequest(request, response) {
  const snapshot = await readSnapshot();
  const requestPath = new URL(request.url ?? "/", "https://vcenter-uat").pathname;

  if (
    request.method === "POST" &&
    ["/api/session", "/rest/com/vmware/cis/session"].includes(requestPath)
  ) {
    if (snapshot === "unavailable") {
      await logApiRequest(request, "ECONNRESET", snapshot);
      response.destroy();
      return;
    }
    if (!credentialsMatch(request.headers.authorization)) {
      await logApiRequest(request, 401, snapshot);
      sendJson(response, 401, { error: "Authentication failed." });
      return;
    }
    const sessionId = randomBytes(24).toString("base64url");
    validSessions.add(sessionId);
    await logApiRequest(request, 200, snapshot);
    sendJson(response, 200, { value: sessionId });
    return;
  }

  const sessionId = request.headers["vmware-api-session-id"];
  if (typeof sessionId !== "string" || !validSessions.has(sessionId)) {
    await logApiRequest(request, 401, snapshot);
    sendJson(response, 401, { error: "A valid vCenter API session is required." });
    return;
  }

  const result = getMockResponse(snapshot, request.method ?? "GET", request.url ?? "/");
  if (result.resetConnection) {
    await logApiRequest(request, "ECONNRESET", snapshot);
    response.destroy();
    return;
  }
  const resultCount =
    request.method === "GET" &&
    (requestPath === "/api/vcenter/vm" || requestPath === "/rest/vcenter/vm") &&
    Array.isArray(result.body)
      ? result.body.length
      : undefined;
  await logApiRequest(request, result.status, snapshot, resultCount);
  sendJson(response, result.status, result.body);
}

async function startServers() {
  if (!Number.isInteger(apiPort) || apiPort < 1024 || apiPort > 65535) {
    throw new Error("VCENTER_UAT_API_PORT must be an integer from 1024 to 65535.");
  }
  if (!Number.isInteger(healthPort) || healthPort < 1024 || healthPort > 65535) {
    throw new Error("VCENTER_UAT_HEALTH_PORT must be an integer from 1024 to 65535.");
  }

  await mkdir(path.dirname(statePath), { recursive: true });
  await mkdir(path.dirname(requestLogPath), { recursive: true });
  const server = https.createServer(
    {
      cert: await readFile(tlsCertPath),
      key: await readFile(tlsKeyPath),
      minVersion: "TLSv1.2",
    },
    (request, response) => {
      void handleApiRequest(request, response).catch(async () => {
        try {
          const snapshot = await readSnapshot();
          await logApiRequest(request, 500, snapshot);
        } catch {
          // Do not write request data, credentials, or session headers to logs.
        }
        if (!response.headersSent) {
          sendJson(response, 500, { error: "Synthetic vCenter service error." });
        } else {
          response.destroy();
        }
      });
    },
  );
  const healthServer = http.createServer((request, response) => {
    if (request.url !== "/health/live" && request.url !== "/health/ready") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "ok" }));
  });

  await Promise.all([
    new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(apiPort, "0.0.0.0", resolve);
    }),
    new Promise((resolve, reject) => {
      healthServer.once("error", reject);
      healthServer.listen(healthPort, "127.0.0.1", resolve);
    }),
  ]);
  console.log(`Synthetic vCenter HTTPS listener ready on internal port ${apiPort}.`);
  return { server, healthServer };
}

async function printStatus() {
  const [snapshot, entries] = await Promise.all([readSnapshot(), readRequestLog()]);
  process.stdout.write(
    `${JSON.stringify(
      {
        project: "sysops-vcenter-uat",
        snapshot,
        totalLoggedApiRequests: entries.length,
        vmListRequests: countVmListRequests(entries),
      },
      null,
      2,
    )}\n`,
  );
}

async function main(argv) {
  const [command, argument] = argv;
  if (command === "set-snapshot") {
    if (argv.length !== 2) throw new Error("Usage: set-snapshot <baseline|delta|unavailable>");
    await writeSnapshot(argument);
    process.stdout.write(`vCenter UAT snapshot set to ${argument}.\n`);
    return;
  }
  if (command === "status") {
    await printStatus();
    return;
  }
  if (command === "export-request-log") {
    const entries = await readRequestLog();
    process.stdout.write(
      entries.map((entry) => JSON.stringify(entry)).join("\n") +
        (entries.length ? "\n" : ""),
    );
    return;
  }
  if (command === "reset-request-log") {
    await mkdir(path.dirname(requestLogPath), { recursive: true });
    await writeFile(requestLogPath, "", { mode: 0o600 });
    process.stdout.write("vCenter UAT request log cleared.\n");
    return;
  }
  if (command === "health") {
    const response = await fetch(`http://127.0.0.1:${healthPort}/health/ready`);
    process.exitCode = response.ok ? 0 : 1;
    return;
  }
  if (command !== "serve" || argv.length !== 1) {
    throw new Error(
      "Usage: serve | status | export-request-log | reset-request-log | set-snapshot <baseline|delta|unavailable> | health",
    );
  }
  await startServers();
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === thisFile) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Mock vCenter failed."}\n`);
    process.exitCode = 1;
  });
}
