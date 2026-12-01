# SysOps audit intake — 2026-11-06

## Confirmed with the product owner

- Goal: a system the internal IT team can use for real operational work.
- Product boundary: retain the existing SysOps scope for System Administrators: Applications, Environments, Components, physical Assets, VMs, Databases, Credentials, and Documents.
- First audit journey: open an Application, locate its PROD/UAT/TEST context, related compute infrastructure and Databases, access information and Documents, then verify that authorized edits persist.
- The later SysOps answers supersede the initial employee equipment assignment/return suggestions. Employee equipment custody is not an accepted scope extension.
- Audit before product improvement; use the requested skills to establish evidence and prioritize subsequent work.
- Existing V1/V1.1 requirements remain the acceptance baseline; no feature expansion is requested.
- First production target: a VM on the internal organizational network. Audit data must be separate from real operational data.

## Product-owner clarification: data comprehension first

The owner considers the existing functionality acceptable and identifies hard-to-understand data presentation as the current problem. This is a product-owner assessment, not a newly verified functional test result.

Focus the first review on information hierarchy, table columns, grouping, terminology, relationship visibility, and navigation from Application context to operational details. Preserve the accepted product domain and existing functional scope. Verify affected permissions, persistence and behavior when presentation changes touch them; a fresh exhaustive backend or integration audit is not the first task.

Use ux-audit-skill and ux-audit for comprehension evidence, interaction-intelligence-audit for relationship/navigation and state clarity, browser-uat-analyst for observed task completion, and unslop for an appropriate visual direction after the evidence is collected. Decorative polish alone cannot resolve unclear relationships.

The owner confirmed relationship visibility as the primary comprehension problem: opening an Application does not make it immediately understandable where it runs, which VMs and Databases it uses, and where to access the operational information. This is owner-reported evidence; the specific causes and affected UI states still require runtime observation.

## Proposed first audit brief

- Persona: an internal IT operator looking up an Application to perform operational work.
- Start: Applications list and detail, following related Environments, Components, physical Assets, VMs, Databases, access information and Documents where necessary to answer the lookup task.
- Questions the interface should help answer: which Environment is selected, where the Application runs, what each related Component does, which Databases it depends on, and where authorized users can find access information and operating instructions.
- Evaluate current screens before recommending a layout. Consider hierarchy, relationship labels, grouping, table field selection and contextual links; do not assume a diagram is the answer.
- Record screenshots and expected versus actual task outcomes. Distinguish owner reports, source-code observations, inferred causes and reproduced runtime findings.
- Deliver an evidence-backed UX report and a prioritized presentation-improvement plan. State unvisited surfaces and setup blockers explicitly. Preserve existing features and sensitive-data permissions.
- No broad redesign, new product capability or functional rewrite is included in the initial audit. Present a concrete visual direction before implementation.

## Existing sources to reconcile

- `../specs/2026-09-04-v1-inventory-registry.md`
- `../specs/2026-09-08-v1.1-consistency-and-realistic-acceptance.md`
- `../DOMAIN_MODEL.md` and `../GLOSSARY.md`
- `ORCHESTRATION_FLOW.md`
- `SYSTEM_CONSISTENCY_AUDIT_2026-09-08.md`
- `V1_1_RELEASE_ACCEPTANCE_2026-09-11.md`

Existing release results are historical evidence, not a successful run of the current checkout on this machine. No browser behavior or current release readiness has been verified in this intake.

## Skill responsibilities

1. grill-with-docs (grilling + domain-modeling): resolve the goal and scope; preserve accepted domain language and record decisions.
2. ux-audit-skill: evaluate usability, navigation, forms, data presentation, accessibility and responsive behavior against actual evidence.
3. ux-audit: enumerate and walk routes and affordances within the agreed runtime scope; record coverage, screenshots and severity-ranked findings.
4. interaction-intelligence-audit: trace workflow logic, data relationships, permissions, persistence, state transitions and recovery. Keep static inference separate from runtime evidence.
5. browser-uat-analyst: establish the test charter and scenario/evidence ledger before browser execution; validate expected versus actual user outcomes throughout the walkthrough and later regression checks.
6. unslop: assess visual craft after functional priorities are understood; present an evidence-backed direction before visual implementation.

These responsibilities overlap during evidence collection. They are not six independent redesigns or duplicate full-product test runs. Findings should cross-reference shared evidence.

## Interview confirmation

The product owner confirmed this scoped audit brief and subsequently requested that the audit, improvements and verification continue through delivery.

External integration readiness remains a later release concern; it does not block defining this presentation-focused review.

## Status

Intake complete. See `2026-11-07-application-relationship-ux-audit.md` for current evidence and remaining verification. No audit completion or production readiness is claimed. Preserve the existing glossary; no new domain term has been introduced by these decisions. Do not create an ADR for routine audit sequencing.
