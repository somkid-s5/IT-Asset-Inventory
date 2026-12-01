# vCenter Manual Pull UAT Verification Report

**Date:** 2026-11-21  
**Status:** Implementation and live UAT passed. The separate full runtime acceptance suite passed.

## Implementation verification

- Backend focused suite: **13 suites / 56 tests passed** for VM synchronization and lifecycle behavior.
- Backend build: **188 files compiled; 0 TypeScript issues**.
- Frontend lint and TypeScript checks passed.
- UAT fixture and mock tests: **13 passed, 0 failed** on Node 24.22.3.
- UAT safety checks: **28 assertions passed**, including exact project scope, expected Compose networks, rejected dev/prod targets, reserved/occupied ports, HTTPS/secure-cookie settings, snapshot validation, and generated password policy.
- UAT Compose configuration validation passed.

## Live isolated UAT

The stack ran at `https://localhost:3080` in Compose project `sysops-vcenter-uat`, using its own PostgreSQL database, volumes, and HTTPS mock vCenter. The application gateway was bound to loopback. Production-mode `Secure` session cookies stayed enabled.

The fixture verifier observed exactly **100 Assets, 100 Applications, 100 VM Inventory records, 100 Databases, and 100 Knowledge Base documents**, plus 100 promoted Discovery rows, zero pending Discovery rows, and one vCenter source. Intentional data-quality issues were present in Assets (38), Applications (74), and Databases (20).

After clearing the mock request log, the Admin browser opened Virtual Machines, vCenter Sources, and the source detail and stayed idle for 60 seconds. The mock reported **0 VM-list requests**. The source page showed 100 managed VMs after the inventory-count projection was corrected to include managed inventory plus unpromoted Discovery without double-counting.

The UI scenario produced these observed results:

- `delta`: **New 1, Changed 1, Unchanged 98, Missing 1, Incomplete details 1**. The Admin promoted `vm-101` through the UI and linked it to the Primary component `FIN-ORDER-SERVICE-002 UAT Runtime`. The source and inventory each then reported 101 VMs.
- `unavailable`: the manual pull reported a connection failure with all outcome counts at zero. Inventory stayed at **101** and the mock recorded no VM-list request for the unavailable snapshot.
- `baseline` recovery: **Changed 1, Unchanged 98, Missing 1, Returned 1**. The missing `vm-101` remained in Inventory; `vm-100` returned and its missing state cleared.
- Viewer: pull controls were absent and a direct sync request returned **HTTP 403**.
- The Audit Log showed the source sync. Global Search found and opened an Application. The KB search found and opened its linked recovery runbook. Browser page errors: **0** for the observed UAT flows.

Screenshots and redacted mock API request evidence are under `.scratch/sysops-vcenter-uat/evidence/`, including:

- `browser/05-vcenter-source-idle-after-one-minute.png`
- `browser/delta-sync-results.png`
- `browser/delta-vm101-promotion-form.png`
- `browser/delta-vm101-inventory-detail.png`
- `browser/unavailable-sync-results.png`
- `browser/recovery-sync-results.png`
- `browser/viewer-source-no-pull.png`
- `browser/audit-log-manual-sync.png`
- `browser/global-search-application.png`
- `browser/application-linked-topology.png`
- `browser/knowledge-base-search.png` and `browser/knowledge-base-runbook.png`
- `mock-vcenter-requests.jsonl` (contains only method, path, status, snapshot, timestamp, and VM-list result count)

## Separate full runtime acceptance

The acceptance runner used its own generated project `sysops-v1-acceptance-e2409fc2e2`, separate from the UAT database and volumes. It completed with:

- Full Playwright suite, including the PostgreSQL-backed vCenter source lifecycle test: **123 passed, 0 failed**.
- PostgreSQL schema and dense fixture checks passed.
- HTTPS liveness/readiness, secure/HttpOnly/SameSite cookie, HTTP-to-HTTPS redirect, and TLS verification passed.
- PostgreSQL outage/readiness recovery passed.
- Eight-user API load check passed: baseline p95 **174.8 ms**, during-export p95 **123.3 ms**.
- Local database/credential/upload restore drill passed; restored app readiness took **54.7 seconds**.
- Container recreation persistence passed.

Acceptance evidence is under `.scratch/sysops-v1-acceptance-e2409fc2e2/evidence/`, including `runtime-summary.txt`, `playwright-full.log`, `database-outage-recovery.txt`, `restore-drill.txt`, and `api-load-results.json`.

The backend image build reported **3 high-severity npm audit advisories**. No dependency upgrade was included in this vCenter implementation; the advisory details should be reviewed separately.

## Limits

This UAT certifies the synthetic HTTPS vCenter integration and UI workflow. It does not certify connectivity to a real vCenter or its production certificates; that remains a separate acceptance activity described in the plan.

## Final UAT state

After preserving the scenario evidence above, the fixed UAT project was rebuilt and verified in its clean baseline state: 100 Assets, 100 Applications, 100 managed VMs, 100 Databases, 100 KB documents, 100 promoted Discovery records, and 0 pending discoveries. All five services (gateway, frontend, backend, PostgreSQL, and mock vCenter) are healthy; the application responds over HTTPS at https://localhost:3080. The stack is left running for follow-up UAT.
