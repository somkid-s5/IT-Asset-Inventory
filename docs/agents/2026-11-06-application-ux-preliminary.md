# Application relationship UX — preliminary inspection

Scope: an IT operator locating the environments, compute, databases and access information for an Application. This is an initial source inspection, not a completed UX audit or browser UAT.

## Candidate for runtime verification

In `frontend/src/app/dashboard/applications/[id]/page.tsx`, each Component displays counts of associated Assets, VMs and Logical Databases. The same Component section creates named navigation buttons for Logical Databases, but does not render the names or links for associated Assets or VMs in that section (approximately lines 612–750).

**Evidence:** observed in source code. **Interpretation:** an operator may have difficulty identifying which machines host a Component or navigating to them from that section. This requires validation with realistic records in a running application, including checking whether another surface already supplies the information. Severity is not yet assessed.

**Runtime observation (2026-11-07):** In the seeded Treasury Registry Application, the Web component shows “1 assets · 2 VMs · 1 logical DBs” followed by a named database button. The API component also shows asset and VM counts and named database buttons. No asset or VM names appear in these Component sections. The desktop screenshot is `frontend/output/application-audit/02-application-detail.png`. This confirms the display, while the availability of an alternative navigation path remains to be checked. The fixture contains two components and multiple linked records; it is not yet a complete realistic-data or role-coverage assessment.

## Runtime status

The checkout initially lacked dependencies, environment configuration and a running app. Node 20 was obtained, dependencies installed, an ignored development `.env` generated, 37 migrations applied to a separate Compose database and the development fixture seeded. The frontend and backend are running. Admin login and the Application list/detail were inspected in Chrome through Playwright. Permission checks, persistence tests and the full audit remain outstanding. Prior V1.1 acceptance evidence remains historical.

## Next evidence

Complete environment setup; use representative Application records with multiple components, VMs, Assets and databases; inspect Application list and detail plus linked records; capture screenshots and expected/actual outcomes. Then deliver the scoped UX and interaction reports and visual direction before implementation.
