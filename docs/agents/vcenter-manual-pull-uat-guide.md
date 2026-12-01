# vCenter Manual Pull UAT Guide

## Start the isolated stack

Run these commands from the repository root in PowerShell:

```powershell
.\scripts\vcenter-manual-pull-uat.ps1 -Action Start
```

The script checks that the selected application port is available, creates generated UAT-only secrets under `.scratch/sysops-vcenter-uat/runtime.env`, validates the Compose configuration, and starts the dedicated `sysops-vcenter-uat` project. The app is served over loopback HTTPS at `https://localhost:3080` by default so production-mode secure session cookies stay enabled. Caddy uses a local UAT certificate authority; Playwright should use `ignoreHTTPSErrors: true` for this local-only certificate. The script prints the generated Admin, Editor, and Viewer usernames and passwords after the fixture and verifier complete.

The first start builds a test-only certificate authority and a leaf certificate for `vcenter-uat.test`. The certificate authority certificate is mounted read-only into the UAT backend as an extra trust root. The CA private key is removed as soon as the leaf is issued; the mock's leaf private key remains local under the ignored `.scratch` directory and is readable only by the mock service account. The mock listens on the Compose network over HTTPS and has no host port binding. The app gateway binds only to `127.0.0.1`; its separate Caddy-local certificate authority is stored in the UAT-only Caddy volume.

Start is safe to repeat. When all expected fixture records exist, it verifies them and keeps the stack running without reseeding. If setup stopped partway through, it refuses to duplicate records; reset the exact UAT project and start again.

To start just PostgreSQL and the HTTPS mock while working on the app or fixture, use:

```powershell
.\scripts\vcenter-manual-pull-uat.ps1 -Action StartInfrastructure
```

This infrastructure-only action does not bootstrap accounts or create app records.

## Verify there is no automatic VM pull

After Start completes, clear the mock API request log:

```powershell
.\scripts\vcenter-manual-pull-uat.ps1 -Action ClearRequestLog
```

Open the app and leave it idle. Recheck the mock:

```powershell
.\scripts\vcenter-manual-pull-uat.ps1 -Action Status
```

`vmListRequests` should remain `0` until an Admin or Editor explicitly runs a manual sync. The mock's health checks use a separate loopback health listener and do not enter the API request log or affect the VM-list count. The request log contains only timestamp, method, path, status, snapshot, and a VM-list result count; it never stores headers, credentials, session IDs, or query strings.

Use **Sync this source** for the source or **Pull from all active sources** to test the UI path. Re-run Status to see the HTTPS calls and result counts. Evidence is copied to `.scratch/sysops-vcenter-uat/evidence/mock-vcenter-requests.jsonl`.

## Repeatable manual-sync scenario

Use the generated Admin or Editor login. After the seed verifier succeeds, run this scenario against the app UI and record the visible sync summary, Discovery/Inventory rows, and Audit Log entry at each step.

1. Run `-Action ClearRequestLog`, open the app, and leave the VM pages idle for at least one minute. Run `-Action Status`. Expected: `vmListRequests: 0` and the evidence file contains no API VM-list request. Health checks do not change this count.
2. Set `delta`, then manually sync the source from the VM sources page. Expected direct outcomes: `new: 1` (`vm-101`), `changed: 1` (`vm-002`), `unchanged: 98`, `missing: 1` (`vm-100`), and `incompleteDetails: 1` (`vm-003` guest identity). Inventory remains at 100 until `vm-101` is explicitly promoted. `vm-002` shows the renamed vCenter fact while its curated system name, owner, and application link remain intact. `vm-100` remains available as an inventory record marked missing from source.
3. Optionally promote `vm-101` from Discovery using the UI. Expected: Inventory increases to 101 and the new VM is linked to its application component. This promotion is an operator action.
4. Set `unavailable`, then manually sync. Expected: the sync reports a connection failure; the previously stored VM Inventory and Discovery data remain unchanged. Status records a failed session request with `snapshot: unavailable`; no VM-list request is counted because the connection closes before the list endpoint.
5. Set `baseline`, then manually sync to recover. Expected: the source returns to healthy, `vm-100` is reported as returned and its missing state clears. If `vm-101` was promoted, it is reported missing because it is absent from baseline; if it was left in Discovery, it is shown as drifted/missing there. `vm-002` returns to its baseline name while its curated owner/system name and topology stay intact.
6. Compare Status and `.scratch/sysops-vcenter-uat/evidence/mock-vcenter-requests.jsonl` with the UI summaries and Audit Log. Each explicit pull adds a VM-list request whose `resultCount` is 100 for `delta` or `baseline`; the unavailable snapshot has no VM-list entry.

To repeat this scenario from its original 100-record baseline, use the exact UAT Reset command, then Start again. Reset removes only the UAT project's dedicated volumes.

## Change the mock snapshot

Set a snapshot without changing application data:

```powershell
.\scripts\vcenter-manual-pull-uat.ps1 -Action Snapshot -Snapshot baseline
.\scripts\vcenter-manual-pull-uat.ps1 -Action Snapshot -Snapshot delta
.\scripts\vcenter-manual-pull-uat.ps1 -Action Snapshot -Snapshot unavailable
```

- `baseline` returns 100 stable synthetic VMs.
- `delta` returns 100 VMs: `vm-002` changes, `vm-101` appears, `vm-100` is absent, and `vm-003` has an unavailable guest identity detail.
- `unavailable` closes the HTTPS request to simulate a failed vCenter connection.

Changing a snapshot affects only the mock. Inventory changes only after an Admin or Editor manually pulls from the source. After a failed pull, switch to `baseline` or `delta` and manually sync again to verify recovery.

## Stop and reset

Stop only the UAT project's containers while retaining its database, uploads, mock state, generated secrets, certificates, and evidence:

```powershell
.\scripts\vcenter-manual-pull-uat.ps1 -Action Stop
```

Reset permanently removes containers and named volumes belonging to the fixed `sysops-vcenter-uat` Compose project. The script requires the explicit confirmation switch; it preserves the generated secrets, certificates, and evidence files:

```powershell
.\scripts\vcenter-manual-pull-uat.ps1 -Action Reset -ConfirmUatReset
.\scripts\vcenter-manual-pull-uat.ps1 -Action Start
```

The reset command uses the exact Compose project name and checks resource labels before acting. Do not remove or rename project resources by hand.

## Fixture and verification

The generated fixture contains exactly 100 Assets, 100 Applications, 100 VM Inventory records, 100 Databases, and 100 Knowledge Base documents. It creates the vCenter source, calls the real source-specific sync API to create 100 Discovery rows, promotes each Discovery through the existing API, then creates the Database and topology links through application APIs. A follow-up all-source sync validates the additive per-source result contract and must report 100 unchanged VMs. The verifier checks exact totals, source endpoint, promoted Discovery rows, cross-domain links, and intentional data-quality gaps.

All names, addresses, usernames, passwords, and support instructions in the fixture are synthetic and intended only for this isolated UAT project.
