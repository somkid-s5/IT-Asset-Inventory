import assert from "node:assert/strict";
import test from "node:test";
import {
  countVmListRequests,
  createRequestLogEntry,
  getMockResponse,
  snapshotVmList,
} from "./service.mjs";

test("baseline contains exactly 100 stable VM MoIDs", () => {
  const vms = snapshotVmList("baseline");

  assert.equal(vms.length, 100);
  assert.equal(vms[0].vm, "vm-001");
  assert.equal(vms.at(-1).vm, "vm-100");
  assert.equal(new Set(vms.map((vm) => vm.vm)).size, 100);
});

test("delta snapshot adds one VM, changes one, and omits one", () => {
  const baseline = snapshotVmList("baseline");
  const delta = snapshotVmList("delta");
  const baselineIds = new Set(baseline.map((vm) => vm.vm));
  const deltaIds = new Set(delta.map((vm) => vm.vm));

  assert.equal(delta.length, 100);
  assert.deepEqual([...deltaIds].filter((id) => !baselineIds.has(id)), ["vm-101"]);
  assert.deepEqual([...baselineIds].filter((id) => !deltaIds.has(id)), ["vm-100"]);
  assert.equal(
    delta.find((vm) => vm.vm === "vm-002").name,
    "FIN-APP-VM-002-RENAMED",
  );
});

test("mock serves version, host, cluster, VM detail, and guest identity contracts", () => {
  assert.deepEqual(
    getMockResponse("baseline", "GET", "/rest/appliance/system/version").body,
    { version: "8.0.3", build: "synthetic-uat-build" },
  );
  assert.ok(
    getMockResponse("baseline", "GET", "/api/vcenter/host").body.length > 0,
  );
  assert.ok(
    getMockResponse("baseline", "GET", "/api/vcenter/cluster").body.length > 0,
  );
  assert.equal(
    getMockResponse("baseline", "GET", "/api/vcenter/vm/vm-001").body.name,
    "FIN-APP-VM-001",
  );
  const detail = getMockResponse("baseline", "GET", "/api/vcenter/vm/vm-001").body;
  assert.equal(detail.hardware.disks["2000"].capacity_bytes, 128 * 1024 * 1024 * 1024);
  assert.equal(detail.hardware.nics["4000"].backing.network_name, "FIN-VLAN-2");
  assert.equal(
    getMockResponse(
      "baseline",
      "GET",
      "/api/vcenter/vm/vm-001/guest/identity",
    ).body.ip_address,
    "10.42.0.11",
  );
});

test("delta returns an unavailable guest identity for one existing VM", () => {
  const response = getMockResponse(
    "delta",
    "GET",
    "/api/vcenter/vm/vm-003/guest/identity",
  );

  assert.equal(response.status, 503);
});

test("unavailable snapshot resets the API connection instead of returning an empty inventory", () => {
  const response = getMockResponse("unavailable", "POST", "/api/session");

  assert.equal(response.resetConnection, true);
  assert.equal(response.body, undefined);
});

test("request logs omit credentials and session identifiers and count only VM-list calls", () => {
  const entry = createRequestLogEntry(
    {
      method: "GET",
      url: "/api/vcenter/vm?filter=all",
      headers: {
        authorization: "Basic synthetic-secret",
        "vmware-api-session-id": "session-secret",
      },
    },
    { status: 200, snapshot: "baseline", resultCount: 100 },
  );
  const log = [
    entry,
    createRequestLogEntry(
      { method: "GET", url: "/health/ready", headers: {} },
      { status: 200, snapshot: "baseline" },
    ),
    createRequestLogEntry(
      { method: "GET", url: "/api/appliance/system/version", headers: {} },
      { status: 200, snapshot: "baseline" },
    ),
  ];
  const serialized = JSON.stringify(log);

  assert.equal(countVmListRequests(log), 1);
  assert.equal(serialized.includes("synthetic-secret"), false);
  assert.equal(serialized.includes("session-secret"), false);
  assert.deepEqual(Object.keys(entry).sort(), [
    "method",
    "path",
    "resultCount",
    "snapshot",
    "status",
    "timestamp",
  ]);
});

test("snapshot controller rejects unknown snapshot names", () => {
  assert.throws(() => snapshotVmList("../../dev"), /Unknown vCenter UAT snapshot/);
});
