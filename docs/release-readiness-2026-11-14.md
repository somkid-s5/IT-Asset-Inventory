# SysOps — ผลตรวจความพร้อมส่งมอบ (ผลล่าสุด 2026-11-16)

## คำตัดสิน

**ผลทดสอบการทำงานบนเครื่องนี้: ผ่าน** สำหรับฐาน PostgreSQL ว่าง, migration, ข้อมูลจำลอง, application build, production-profile Docker Compose/HTTPS, API load, browser acceptance และ local restore ที่แยกจากข้อมูล dev; runtime acceptance รอบล่าสุดผ่าน **9/9 stages** และ browser suite ผ่าน **121/121**. vCenter ใช้ mock ที่แยกจากระบบจริง ดู [หลักฐานรอบล่าสุด](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/run-record.md)

**สถานะนำไปใช้กับข้อมูลทีม: HOLD** เพราะยังไม่มีเครื่องเป้าหมายให้ยืนยัน network, client trust, recovery นอกเครื่อง และ vCenter จริง การวัดล่าสุดบน workstation นี้ผ่านเกณฑ์ workload: RAM ว่างต่ำสุด 33.8% ระหว่าง API load 8 ผู้ใช้ และ 28.8% ตลอด targeted runtime; C: เหลืออย่างน้อย 102.1 GiB (ประมาณ 24%). อย่างไรก็ตามมีการวัดก่อนหน้าบนเครื่องเดียวกันที่ RAM ลดถึง 2.3–7.3% ระหว่าง runtime และ full browser suite ที่วัดแยกอยู่ที่ 15.1%; แสดงว่า headroom เปลี่ยนตามสภาพ host. การ rerun full suite 121 เคสไม่ได้เก็บ resource monitor. ใช้ผลล่าสุดเป็นหลักฐานว่ารอบ targeted workload ผ่าน แต่ยังไม่รับรอง workstation นี้เป็น host สำหรับข้อมูลทีม. การทดสอบทั้งหมดใช้ข้อมูลสังเคราะห์เท่านั้น

ณ 2026-11-16 ยังไม่มีเครื่องเป้าหมายหรือช่องทาง deploy ของทีม จึงทดสอบ release บน workstation เครื่องนี้ตามคำขอแล้ว การติดตั้งบนเครื่องเป้าหมาย, การกู้คืนจากที่เก็บนอกเครื่อง และการยืนยัน trust/network ของผู้ใช้ทีมยังไม่ได้ทดสอบ ระบบไม่มีการเชื่อมต่อผู้ให้บริการสำรองข้อมูลภายนอก; ADR ปัจจุบันคือ [0034](adr/0034-keep-backup-and-recovery-vendor-neutral.md)

ผลนี้แยกการพิสูจน์ระบบใน local acceptance ออกจากการรับรอง runtime บนเครื่องทีม ไม่มีข้อมูล dev เดิมถูกย้าย ไม่มี secret หรือบัญชีตัวอย่างสำหรับ production และไม่ได้ commit การเปลี่ยนแปลง

| Gate | สถานะ | หลักฐาน/ช่องว่าง |
|---|---|---|
| ติดตั้งฐานว่างและ migration | **ผ่าน** | PostgreSQL 15, 42/42 migrations, schema drift และ bootstrap Admin |
| Backend/frontend tests | **ผ่าน** | Backend `test:ci` 53 suites / 234 tests; frontend unit 23/23 |
| Browser acceptance | **ผ่าน** | Full release suite ล่าสุด 121/121 ใน 11.8 นาที บน HTTPS stack, PostgreSQL และ vCenter mock; [Playwright log](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/playwright-full.log) |
| vCenter mock lifecycle | **ผ่าน** | Full suite ครอบคลุม lifecycle บน isolated mock และ PostgreSQL; ไม่มีการเชื่อม vCenter จริงของทีม; [Playwright log](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/playwright-full.log) |
| Production Compose policy | **ผ่าน** | `scripts/verify-production-compose-ci.ps1` รับ config จำลองที่ถูกต้องและปฏิเสธ placeholder, secret ว่าง, key ซ้ำ และ wildcard bind; [ผลตรวจ](../audit-2026-11-16/evidence/runtime-recheck-56fcb76a/production-compose-policy.log) |
| API 8 users พร้อม export | **ผ่าน** | 8 users × 5 requests; 40/40 HTTP 200 ก่อนและระหว่าง export; p95 136.4/149.1 ms; encrypted export 611,840 bytes ใน 3.471 วินาที; [API load evidence](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/api-load-results.json) |
| RAM / disk headroom บน workstation นี้ | **ผ่านในการวัด targeted ล่าสุด; ผล RAM แปรผันระหว่างรอบ** | Sampler ประมาณ 1 วินาทีเก็บ 110 ตัวอย่าง; RAM ต่ำสุด 33.8% ในช่วง API workload 8 users และ 28.8% ตลอด runtime; C: ต่ำสุด 102.1 GiB (ประมาณ 24%). รอบก่อนหน้าบน host เดียวกันวัดต่ำถึง 2.3% และ 7.3%; full browser suite ที่มีการวัดแยกอยู่ที่ 15.1%. ค่าความจำรวม Windows/Docker Desktop/WSL2/browser/test runner และ process อื่น; [ผล targeted recheck ล่าสุด](../audit-2026-11-16/evidence/runtime-headroom-final-rerun-20261116/run-record.md), [ตัวอย่าง RAM/disk](../audit-2026-11-16/evidence/runtime-headroom-final-rerun-20261116/host-memory-samples.csv), [ผลก่อนหน้าที่ต่ำกว่าเกณฑ์](../audit-2026-11-16/evidence/runtime-recheck-56fcb76a/resource-summary.json), [full-suite readings](../audit-2026-11-16/evidence/runtime-full-final-20261116/resource-summary.json) |
| Restore ในเครื่องเดียวกัน | **ผ่าน** | PostgreSQL, uploads, matching credential key, migration, dense fixture และ credential decryption ผ่าน; rerun ล่าสุดพร้อมใน 53.7 วินาที; Caddy CA volume คงอยู่บนเครื่องเดิม จึงไม่ยืนยัน off-host RPO/RTO; [ผล restore](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/restore-drill.txt) |
| เครื่องทีม, restore นอกเครื่อง และ vCenter จริง | **ยังไม่ประเมิน** | ยังไม่มีเครื่องเป้าหมายของทีม, recovery target หรือ endpoint จริงให้ตรวจ |

## งานที่เสร็จและหลักฐาน

บันทึก full acceptance ล่าสุด: [runtime full final rerun — 2026-11-16](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/run-record.md); [บันทึก full run ก่อนหน้า](../audit-2026-11-16/evidence/runtime-full-final-20261116/run-record.md), [บันทึก recheck ก่อนหน้าวันเดียวกัน](../audit-2026-11-16/evidence/final-release-followup-20261116.md), [บันทึกการตรวจรอบ 2026-11-15](../audit-2026-11-15/evidence/final-release-checks-20261115.md) และ [รอบก่อนหน้า](../audit-2026-11-15/evidence/local-checks.md) เก็บไว้เป็นประวัติ

### Runtime, schema และติดตั้งใหม่

- ใช้ Node.js 24.22.3 LTS และ Prisma 7.10.1; API, seed และสคริปต์ตรวจ fixture สร้าง client ผ่าน adapter/config ที่ตั้งไว้ โดยกำหนด connection pool สูงสุด 10 และ timeout 5 วินาที
- ติดตั้ง dependencies ใหม่จาก lockfile ในไดเรกทอรี acceptance แยก; backend/frontend production builds ผ่าน
- PostgreSQL 15 ฐานว่าง: `prisma migrate deploy` ใช้ migration ครบ **42/42**; schema drift verifier ผ่านและพบเฉพาะ partial-unique indexes ที่อนุมัติ **3 รายการ**
- Bootstrap Admin บน production-profile API ได้ HTTP **201** ครั้งแรก, ครั้งที่สองได้ **409**; fresh-install smoke บน migration ชุด 42 ยืนยัน readiness, บังคับเปลี่ยนรหัสผ่าน, cookie flags และมี Admin เพียงบัญชีเดียว ดู [หลักฐานฐานว่าง](../audit-2026-11-15/evidence/blank-install-723a196c5f/blank-install-summary.txt)
- ฐาน PostgreSQL integration ว่างผ่าน E2E **4 suites / 8 tests**; ทดสอบการแก้ parent Asset สองฝั่งพร้อมกัน 5 รอบ แต่ละคู่บันทึกความสัมพันธ์และ audit เพียงฝั่งที่สำเร็จหนึ่งรายการ; การเปลี่ยน/ลบ Admin ที่แข่งขันกันก็ไม่ทำให้ระบบเหลือโดยไม่มี Admin ที่ใช้งานได้ ดู [ผลตรวจ PostgreSQL รอบล่าสุด](../audit-2026-11-15/evidence/historical-upgrade-4b73a3f17b/backend-e2e.log)
- Regression check หลังเปลี่ยน role ผ่านบน PostgreSQL 15 ฐานใหม่: unit **3/3**, integration **2/2**; ยืนยันว่า JWT เก่าถูกปฏิเสธหลัง `sessionVersion` เปลี่ยน รอบนั้น backend suite ผ่าน **52/223**; ชุดตรวจล่าสุดหลังเพิ่ม Database lifecycle regression ผ่าน **52/224** ดู [ผลตรวจ session](../audit-2026-11-15/evidence/role-session-invalidation-20261115/summary.md) และ [final checks](../audit-2026-11-15/evidence/final-release-checks-20261115.md)
- Browser regression หลังเปลี่ยน role ผ่านบน production Compose acceptance: **4/4** รวม auth setup 3 รายการ; Admin เปลี่ยน Editor เป็น Viewer ผ่าน Users UI, request ถัดไปของ browser เดิมได้ HTTP 401 และกลับหน้า Login ดู [ผล browser](../audit-2026-11-15/evidence/role-session-browser-20261115/summary.md)
- Development seed ทำงานบน PostgreSQL 15 acceptance DB ใหม่ที่แยกจาก dev; golden verifier หลัง seed ผ่าน **10/10** และ schema-drift verifier ผ่าน รายการบัญชี/fixture จาก seed เป็นข้อมูลทดสอบเท่านั้น ไม่อยู่ในฐานว่างสำหรับ deployment หลักฐาน: [seed run](../audit-2026-11-14/evidence/seed-acceptance-run.log) และ [verification](../audit-2026-11-14/evidence/seed-acceptance-verification.log)

### Production-profile Compose/HTTPS acceptance ใน local environment

- สร้าง image แล้ว start PostgreSQL 15, backend, frontend และ Caddy จาก `docker-compose.yml`; ทั้งสี่ service healthy บนฐานว่างโดยไม่ seed บัญชีหรือนำข้อมูล dev มาใช้
- Backend ใช้ `prisma migrate deploy`; มี **42/42 migrations** และ `migrate status` ระบุ schema up to date; `verify-schema-drift.cjs` ผ่านและพบ partial unique indexes ที่อนุมัติ **3 รายการ**
- HTTP `/api/health/live` เปลี่ยนเส้นทางเป็น HTTPS ด้วย **308**; HTTPS liveness/readiness ผ่าน **200** และ readiness รายงาน database `ok`; ตรวจ certificate SAN `127.0.0.1` และ cookie bootstrap เป็น `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`
- Bootstrap สร้าง Admin ครั้งแรก **201**, ครั้งที่สองถูกปฏิเสธ **409**; ตรวจฐานพบ Admin หนึ่งคนและ audit ของการสร้างข้อมูลจำลอง
- Browser ผ่าน production gateway ทำ first login/password change, ปฏิเสธรหัสผ่านเก่าและรับรหัสผ่านใหม่ใน context ใหม่, สร้าง Application พร้อม Environment/Access point, reload/deep link และ login กลับเข้าหน้าเดิมหลัง restart; ไม่มี uncaught page errors
- หลัง restart ทั้ง stack ข้อมูลยังอยู่: **1 Admin, 2 Applications, 2 Environments, 2 Access points, 2 audit events**; ดู [สรุป runtime acceptance และภาพ](../audit-2026-11-14/evidence/production-compose-acceptance/compose-acceptance-summary.md)
- ยิง readiness API 8 clients × 5 requests ใน Compose ได้ **40/40 HTTP 200**, p50 **13.03 ms**, p95 **99.19 ms**, สูงสุด **107.7 ms** ตาม [ผลลัพธ์ดิบ](../audit-2026-11-14/evidence/production-compose-acceptance/compose-concurrency-results.json); นี่เป็น readiness workload ไม่แทนการวัด endpoint งานประจำบนเครื่องเป้าหมายของทีม
- Browser ใช้ `ignoreHTTPSErrors` เพราะ Caddy สร้าง certificate จาก internal CA; SAN และ TLS handshake ผ่าน แต่ยังไม่ได้ติดตั้ง/ทดสอบ trust chain บนเครื่องลูกข่ายของทีม
- การรัน production-compatible ล่าสุดผ่าน browser acceptance **121/121 ใน 11.8 นาที** โดยเปิด isolated vCenter mock รวม regression ที่ยืนยันว่า Database และ VM ไม่มี CSV ธรรมดา และ ordinary API lists ไม่ส่ง field รหัสผ่าน; full suite และ expanded restore drill ใช้ acceptance stack เดียวกัน แอปหลัง restore บูตจาก PostgreSQL และ uploads ที่กู้คืนจริง ดู [ผล Playwright เต็ม](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/playwright-full.log), [runtime summary](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/runtime-summary.txt) และ [restore report](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/restore-drill.txt)
- vCenter lifecycle ผ่านแยก **4/4** (รวม auth setup) ด้วย vCenter mock และ PostgreSQL acceptance จริง; create/update, sync failure/retry, request idempotency, archive/restore และ audit ผ่าน ดู [ผล Playwright](../audit-2026-11-15/evidence/vcenter-mock-final-20261115/playwright-full.log)

ครั้งแรกที่เริ่ม Compose ไฟล์ env ชั่วคราวสำหรับ acceptance มี secret ว่าง PostgreSQL จึงปฏิเสธ startup ตามปกติ; ผมสร้าง secret จำลองใหม่และทดสอบต่อ โดยไม่แก้หรืออ่านค่า `.env` ของผู้ใช้ ผลดังกล่าวเปิดเผยช่องว่างใน preflight: ตอนนี้ Compose ปฏิเสธ required values ว่างตั้งแต่ config stage และ verifier ปฏิเสธ placeholder/รหัสผ่าน PostgreSQL ที่ไม่ URL-safe/คีย์เข้ารหัสซ้ำ

การเรียก Prisma CLI ตรงผ่าน `prisma.cmd` ครั้งแรกไม่เติม `node_modules/.bin` ให้ subprocess จึงหา `dotenv` ไม่พบ; เรียกซ้ำผ่าน `npx prisma db seed` ตามรูปแบบ local install แล้ว seed สำเร็จ นี่เป็นความต่างของ invocation harness ไม่ใช่ failure ของ seed เมื่อใช้คำสั่งติดตั้งที่คู่มือกำหนด

### Build และ automated tests

| ชุดตรวจ | ผลล่าสุด |
|---|---|
| Backend build | ผ่าน; TypeScript 186 ไฟล์ ไม่มี type errors; Prisma runtime load ผ่าน |
| Backend lint | ผ่าน |
| Backend `test:ci` | **53 suites / 234 tests ผ่าน** |
| Backend DB integration | **4 suites / 8 tests ผ่าน** บน PostgreSQL 15 แยก รวมการจำลองแก้ parent Asset สองฝั่งพร้อมกัน 5 รอบ และตรวจความสัมพันธ์กับ audit ที่บันทึกจริง; [ผลทดสอบพร้อม trace](../audit-2026-11-15/evidence/historical-upgrade-4b73a3f17b/backend-e2e.log) |
| Frontend lint | ผ่าน |
| Frontend unit | **23/23 ผ่าน** |
| Fresh blank install / bootstrap | `pwsh -File scripts/run-v1-blank-install-acceptance.ps1`; PostgreSQL 15 ฐานใหม่, migrations 42/42, preflight, schema drift, readiness, bootstrap 201/409 และ initial Admin login/must-change ผ่าน; [ผลตรวจล่าสุด](../audit-2026-11-15/evidence/blank-install-723a196c5f/blank-install-summary.txt) |
| Historical upgrade, data-loss guard, and rollback | `scripts/run-v1-historical-upgrade-acceptance.ps1`; blank preflight ผ่าน, preflight บล็อก KnowledgeArticle/Ticket ก่อน migration, สำเนาฐานผ่านจาก 23 เป็น 42 migrations, core inventory คงอยู่, และ custom dump restore กลับฐานเดิมได้; PostgreSQL E2E ล่าสุด **4 suites / 8 tests** รวม asset hierarchy concurrency; [หลักฐานรอบก่อน](../audit-2026-11-15/evidence/historical-upgrade-69edb0017a/upgrade-rehearsal.md) และ [หลักฐานรอบล่าสุด](../audit-2026-11-15/evidence/historical-upgrade-4b73a3f17b/upgrade-rehearsal.md) |
| Authenticated Playwright acceptance | **121 ผ่าน, 0 ตก** ในรอบเต็มล่าสุด บน production build, Chromium, PostgreSQL acceptance database และ vCenter mock ใช้ 11.8 นาที; [ผล runner รอบล่าสุด](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/playwright-full.log) |
| vCenter source lifecycle | **4/4 ผ่าน** ใน isolated mock profile ด้วย PostgreSQL จริง; [ผล runner รอบล่าสุด](../audit-2026-11-15/evidence/vcenter-mock-final-20261115/playwright-full.log) |
| Browser UAT screenshots | **6/6 ผ่าน**; ดู [Browser UAT](../audit-2026-11-14/browser-uat.md) |
| Production Compose verifier | `pwsh -File scripts/verify-production-compose-ci.ps1` ผ่านทั้ง config จำลองที่ถูกต้อง และกรณีปฏิเสธ template placeholder/credential key ซ้ำ |
| Production Compose runtime/HTTPS | PostgreSQL 15 + Backend + Frontend + Caddy healthy; outage/readiness recovery, redirect/cookies, browser และ persistence ผ่านครบ **9/9 stages** ใน isolated local stack; [runtime summary รอบล่าสุด](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/runtime-summary.txt) |
| Local synthetic restore drill | Restore ไปยัง PostgreSQL database และ uploads target แยก ตรวจ migration/schema/dense data/credential decrypt และ checksum ของไฟล์ 2 รายการ แล้วสตาร์ตแอปบนข้อมูลที่กู้คืน ตรวจ HTTPS readiness, Admin login, Asset API lookup และ Backend เห็นไฟล์ครบ ใช้ **53.7 วินาทีจนแอปพร้อม**; [latest restore report](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/restore-drill.txt), [run record](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/run-record.md). เป็น same-host drill เท่านั้น; Caddy CA volume ไม่ได้แยกกู้คืนและไม่ยืนยัน off-host RPO/RTO |

Playwright suite เต็มที่ผ่านครอบคลุม unauthenticated/Admin/Editor/Viewer, bootstrap และผู้ใช้, CRUD/ค้นหา/ตัวกรอง, ความสัมพันธ์, archive/restore, upload/retry, document direct links, audit, credential access, VM discovery/promotion, role denial, API error/retry, network interruption, session และ deep link ตาม scenario ที่ผลิตภัณฑ์รองรับ พร้อมยืนยันว่า Database/VM ไม่มี CSV ธรรมดาและ API lists ไม่เปิดเผย field รหัสผ่าน ดูการจับคู่ requirement กับหลักฐานที่ [acceptance coverage map](../audit-2026-11-15/evidence/acceptance-coverage-map.md); ส่วน vCenter mock ถูกทดสอบใน run แยก สอง failure ที่ถูกรายงานในรอบก่อนเป็น locator ของ test harness; แก้ spec แล้วและ suite เต็มปัจจุบันผ่าน

สาเหตุของ 2 เคสที่ตกในรอบ 2026-11-13 เป็น locator ของ test harness: Application spec คาด heading level 2 แต่หน้าใช้ level 1; Database spec ใช้ `getByText('detail_user')` ซึ่งตรงทั้ง card และ table จึง strict-mode failure ปรับ spec ให้ยืนยัน heading level จริงและจำกัด assertion ไว้ที่ account row/ปุ่ม reveal แล้ว ไม่พบ product failure จากสองหลักฐานเดิม

Recheck วันที่ 2026-11-15 จัดประเภทความล้มเหลวห้าเคสจากการเรียก runner ผิดรูปแบบ: PowerShell `npm` wrapper กลืน `--` ทำให้ Playwright ใช้ 8 workers, ไม่ใช้ output directory เฉพาะรอบ และไม่ตัด vCenter lifecycle test ออก ผลทดสอบที่ถูกต้องรัน **117/117 ผ่านด้วย 1 worker**; vCenter lifecycle ผ่านแยกใน mock-enabled run **4/4** รายละเอียดและหลักฐาน: [runtime acceptance recheck](../audit-2026-11-15/evidence/runtime-recheck-20261115/acceptance-recheck.md). หลังปรับ guard ให้ตรวจบรรทัดผลทดสอบจริงแทนข้อความใน filter แล้ว runner ผ่าน filtered archive/restore journey และ restore drill: [summary](../audit-2026-11-15/evidence/runtime-restore-recheck-20261115/runtime-summary.txt), [restore evidence](../audit-2026-11-15/evidence/runtime-restore-recheck-20261115/restore-drill.txt). ทั้งสี่เคสทั่วไปผ่านใน serial run และ vCenter ผ่านเมื่อเปิด mock ที่กำหนด; ไม่พบหลักฐานว่าห้าเคสแรกเป็น product defect

Full runtime acceptance รอบล่าสุดผ่าน Playwright **121/121 ใน 11.8 นาที** และครบ runtime stages **9/9** ใน 880 วินาที รวม regression ordinary-export, readiness/outage recovery, eight-user load, encrypted export, local restore, app startup on restored data และ container recreation ดู [runtime summary](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/runtime-summary.txt), [Playwright log](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/playwright-full.log) และ [restore evidence](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/restore-drill.txt). vCenter ใช้ isolated mock; ไม่มีการต่อ endpoint ของทีม

ก่อน full rerun มี targeted headroom recheck อีกครั้งที่ผ่าน API load ด้วย RAM ต่ำสุด **20.4%** ตลอด runtime และ **25.3%** ในช่วง benchmark; ดู [หลักฐานรอบก่อน](../audit-2026-11-16/evidence/runtime-api-headroom-20261116/run-record.md)

หลัง full suite ทำ targeted headroom recheck ซ้ำด้วย sampler ประมาณหนึ่งวินาที: runtime **9/9**, vCenter lifecycle **4/4**, 8-user API **40/40 HTTP 200** ก่อนและระหว่าง export, p95 **96.1/82.5 ms**; RAM ต่ำสุด **33.8%** ในช่วง API load และ **28.8%** ตลอด runtime. C: เหลืออย่างน้อย **102.1 GiB**. ผลก่อนหน้าที่ RAM ต่ำกว่า 20% ยังคงเป็นหลักฐานความแปรผันของ whole-host; การวัดล่าสุดผ่านในสภาพเครื่องครั้งนี้ แต่ไม่แทนเครื่องทีม ดู [บันทึก recheck ล่าสุด](../audit-2026-11-16/evidence/runtime-headroom-final-rerun-20261116/run-record.md) และ [ผลรายวินาที](../audit-2026-11-16/evidence/runtime-headroom-final-rerun-20261116/host-memory-samples.csv)

### Fixture และความถูกต้องของข้อมูล

- Golden fixture verifier: **10/10** ผ่านบน clone สดจาก baseline สะอาด
- Dense fixture verifier ผ่านและคงจำนวนหลัง E2E/restore: **225 Assets, 225 Databases, 1,025 VM Inventory, 1,025 VM Discoveries, 125 Audit Logs**
- ทดสอบ record ที่เชื่อม Application/Asset/VM/Database/Document/credential metadata/file attachment ด้วยค่าจำลอง; schema drift ผ่านหลัง migration
- ทดสอบ failure/retry และผลหลังโหลดใหม่สำหรับ lifecycle, topology, vCenter sync, uploads, role/session และการรักษา Admin ที่เหลืออย่างน้อยหนึ่งคน โดยไม่ใช้ฐาน dev ที่ทำงานร่วมกัน

### Performance และ restore drill เฉพาะเครื่อง

- workload ซ้ำได้บน dense fixture ใช้ผู้ใช้ชั่วคราว 8 รายยิง Applications/Assets/Databases/VM Inventory รายละ 5 คำขอ: full acceptance ล่าสุดมี **40/40 HTTP 200** ก่อน export, p95 **136.4 ms**; ระหว่าง export **40/40 HTTP 200**, p95 **149.1 ms** (เป้า p95 ≤1,000 ms) ผู้ใช้สร้างและ soft-delete ผ่าน Admin API; JWT อายุสั้นใช้ key สุ่มของ acceptance run แต่ทุก request ผ่าน JWT guard และโหลด role/session version จาก PostgreSQL จริง ดู [API load evidence ล่าสุด](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/api-load-results.json)
- encrypted XLSX export รอบล่าสุดตอบ HTTP **201**, ขนาด **611,840 bytes**, ใช้ **3.471 s**; ผล p50/p95 และ latency/status แยกครบทั้ง 80 requests อยู่ใน [API load evidence](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/api-load-results.json). Backend จำกัด synchronous export ไว้ครั้งละหนึ่งงานต่อ process และปฏิเสธงานซ้อนด้วย HTTP 409; ขีดจำกัดนี้มี regression test ครอบคลุมและ synchronous export ปฏิเสธข้อมูลเกิน 2,500 records
- จำลองหยุด PostgreSQL ใต้ HTTPS stack ที่ยังทำงาน: liveness คง **200**, readiness เปลี่ยนเป็น **503**, แล้วกลับ **200** ใน **7.6 วินาที** หลังเปิด DB; [outage/recovery evidence](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/database-outage-recovery.txt)
- Full-suite resource probe รอบก่อนเก็บ 123 ตัวอย่าง: RAM ว่างต่ำสุด **2.33 GiB / 15.1%** ขณะรัน browser suite; C: ว่างต่ำสุด **208.0 GiB**. targeted runtime recheck ล่าสุดเก็บ 110 ตัวอย่าง; RAM ต่ำสุด **33.8%** ใน API workload และ **28.8%** ตลอด runtime, C: ต่ำสุด **102.1 GiB**. การวัดก่อนหน้าบาง run ต่ำกว่า 20% (ต่ำสุด 2.3% และ 7.3%); full rerun 121 เคสล่าสุดไม่ได้เก็บ resource monitor เพิ่ม. เป็นการวัด whole-host รวม Windows/Docker Desktop/WSL2/browser/test runner และ process อื่น ไม่ใช่ RAM ของแอปเพียงอย่างเดียว; ดู [full-suite readings รอบก่อน](../audit-2026-11-16/evidence/runtime-full-final-20261116/resource-monitor.jsonl), [recheck ล่าสุด](../audit-2026-11-16/evidence/runtime-headroom-final-rerun-20261116/resource-summary.json), [load samples ล่าสุด](../audit-2026-11-16/evidence/runtime-headroom-final-rerun-20261116/host-memory-samples.csv) และ [ผลก่อนหน้าที่ต่ำกว่าเกณฑ์](../audit-2026-11-16/evidence/runtime-recheck-56fcb76a/resource-summary.json)
- `scripts/backup-db.sh` ผ่าน contract test สำหรับ archive decoding, atomic publish, cleanup เมื่อ validation ล้มเหลว และการรันซ้ำในวินาทีเดียวกันโดยไม่เขียนทับ จากนั้นเรียกสคริปต์รุ่นปัจจุบันกับ PostgreSQL 15.19 ใน isolated Compose จริง ได้ dump สองไฟล์ที่ถอดรหัสครบและไม่มี partial file; restore dump หนึ่งไฟล์พร้อม uploads archive ที่สร้างแยกไปยังฐาน/volume ใหม่ ตรวจ migration 40/40, schema drift, row counts, readiness, synthetic Admin login, credential decrypt, attachment checksum และ audit delta ผ่านใน **74.6 วินาที** ผลนี้ยืนยัน utility บนเครื่องเดียวกันเท่านั้น ไม่ยืนยันวิธีสำรองนอกเครื่องหรือ RPO/RTO; สคริปต์สำรองเฉพาะ PostgreSQL ไม่รวม uploads/key ดู [ผลตรวจ utility](../audit-2026-11-14/evidence/production-compose-acceptance/backup-script-verification.json), [contract test](../scripts/backup-db.contract.test.sh), และ [ผล restore](../audit-2026-11-14/evidence/production-compose-acceptance/backup-script-restore-result.json)
- การซ้อม restore รอบ full acceptance ล่าสุดใช้ `pg_dump -Fc` restore ลงฐานแยกใน PostgreSQL 15; migration/schema/dense fixture/credential decrypt และ uploads checksum ผ่าน; แอปพร้อมใน **53.7 วินาที** ส่วน targeted recheck ก่อนหน้าพร้อมใน 39.2 วินาที ดู [รายงาน full rerun](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/restore-drill.txt), [run record](../audit-2026-11-16/evidence/runtime-full-final-rerun-20261116/run-record.md) และ [targeted recheck](../audit-2026-11-16/evidence/runtime-api-headroom-20261116/run-record.md); same-host เท่านั้น, Caddy CA volume คงอยู่บน host เดิม, ไม่ยืนยัน off-host RPO/RTO

### Dependency และ Compose

- `npm audit --omit=dev`: backend และ frontend **0 production advisories**; full frontend audit **0**
- Full backend audit เหลือ low development-only advisory `GHSA-gcqx-w48m-w2h4` ใน `deepmerge@4.3.1` ซึ่งไม่มี patched release ตามการตรวจรอบนี้; duplicate 8 paths เป็น advisory เดียว ติดตาม owner/expiry **2026-12-14** ที่ [dependency risk register](dependency-risk-acceptance.md)
- `.env.production.example` เคยถูก ignore ด้วยกฎ `.env.*` และมีคีย์ตัวอย่างที่คาดเดาได้; เพิ่ม whitelist เฉพาะไฟล์ตัวอย่างนี้, เปลี่ยน secret เป็น placeholder ที่ไม่ใช้เข้ารหัสจริง และทำให้ verifier ปริยายใช้ private `.env`
- CI สร้าง secret จำลองแบบสุ่มใน temp file แล้วทดสอบ positive/negative preflight; temp files ถูกลบหลังตรวจ ส่วน `.env` ที่มีอยู่ใน workspace ไม่ถูกอ่าน/เขียน/เผยแพร่
- Docker Desktop ถูกเปิดเพื่อรัน acceptance project แยก; container/volume เก่าที่หยุดอยู่ไม่ได้ถูกแตะต้อง และไม่มีการใช้ `docker compose down -v`
- `pg@8.23.1` ส่ง deprecation warning หนึ่งครั้งต่อ process เมื่อ Prisma query interpreter โหลด included relations หลายรายการบน transaction client ของ `@prisma/adapter-pg@7.10.1`; trace ยืนยันต้นทางอยู่ใน adapter/interpreter และ E2E ทั้ง 4 suites / 8 tests กับความถูกต้องของข้อมูลผ่าน รายละเอียด/แนวทางรอ upstream fix อยู่ใน [dependency risk register](dependency-risk-acceptance.md); คง `pg` ไว้ที่ major 8 และห้ามอัปเกรดเป็น 9 จน adapter มีการ serialize transaction queries

## สิ่งที่เปลี่ยนในรอบนี้

- ย้าย toolchain จาก Prisma 5 ไป Prisma 7 และจัด runtime Node 24 ให้ตรงกัน พร้อม adapter, generated-client output, pool limits และ CI/build flow
- ปิด/ป้องกันเส้นทางข้อมูลและสิทธิ์จาก lifecycle, archive/restore, topology, vCenter response/order, transaction/attachment retry, concurrent Admin change, VM Pending/draft, session/cache/deep link ตามงานที่ตรวจพบ
- ปรับ error/retry, การกลับจากความสัมพันธ์ Application, การเตือนเรื่อง document direct links และสถานะ upload บางส่วน
- แก้ unsaved-change guard ให้ล้างสถานะเมื่อฟอร์มที่มีการแก้ไขถูก unmount; เพิ่ม regression ที่ยืนยันการยกเลิก Browser Back ขณะมี draft และการใช้ Back/Forward หลัง save
- แก้ validation ที่ไม่ควรบังคับ environment เดิมซ้ำตอนแก้ VM และปรับ guest-account password ให้ระบุชัดว่าเว้นว่างได้เมื่อไม่เปลี่ยนรหัสผ่าน
- ป้องกัน production Compose จากการ start ด้วย secret ว่าง/placeholder/credential key ซ้ำ และนำไฟล์ env ตัวอย่างที่ปลอดภัยกลับเข้า Git ignore allowlist
- เพิ่ม graceful shutdown สำหรับ SIGINT/SIGTERM และคู่มือภาษาไทยเรื่อง role, เริ่มงาน, credential, vCenter, backup/restore และข้อจำกัดของระบบ

รายละเอียดแต่ละไฟล์ดูจาก Git diff ใน workspace; ไม่มี commit หรือ push

## Gate ที่ยังต้องผ่านก่อนใช้ข้อมูลทีม

1. เมื่อตัดสินเครื่องที่จะใช้จริงแล้ว ตรวจ URL/port/firewall, client trust ของ Caddy internal CA, cookie flags, liveness/readiness และ uploads persistence บนเครื่องนั้น
2. ติดตั้งจากฐานว่างบนเครื่องเป้าหมายหรือ acceptance host ที่แยก ด้วย release ที่จะส่งมอบ, bootstrap Admin หนึ่งครั้ง, เพิ่ม Admin/Editor/Viewer และรัน browser acceptance ผ่าน HTTPS gateway
3. ให้ผู้ดูแลเลือกวิธีสำรองนอกเครื่อง แล้ว restore PostgreSQL, uploads และ credential key รุ่นเดียวกันลง recovery target ที่แยก หากต้องคง TLS root เดิมให้ restore `caddy_data`; หากไม่ restore ให้แจก public root ใหม่แก่เครื่องลูกข่าย บันทึก checksum, migration ledger, decryptability โดยไม่เก็บ plaintext และเวลา **RPO ≤24 ชม. / RTO ≤2 ชม.** ก่อนตัดสินผ่าน
4. Rehearsal local จาก baseline ก่อน `20260712150000_remove_ticketing` ผ่านบนข้อมูลจำลอง: core inventory รอด, แต่ migration ลบ Client/Ticket/Comment และ ticket audit ตาม scope V1; startup preflight จะหยุดเมื่อพบข้อมูลเหล่านี้ก่อน migration นอกจากนี้ preflight หยุดฐานที่ยังมี `KnowledgeArticle` เพื่อกันการสูญข้อมูลจาก migration ก่อนหน้า ดู [หลักฐาน](../audit-2026-11-15/evidence/historical-upgrade-69edb0017a/upgrade-rehearsal.md) ก่อนชี้ release ไปยังฐานเดิม ต้องตรวจ baseline ของทีมและจัดการข้อมูล legacy ตาม ADR ก่อน; rehearsal บนเครื่องพัฒนาไม่แทนการตรวจฐานเดิมของทีม
5. วัดโหลดแปดผู้ใช้และ export บนเครื่องเป้าหมาย พร้อมคง RAM/disk ว่างอย่างน้อย 20%; เก็บ build, trace, สถานะระบบและผลตรวจข้อมูลของ release เดียวกัน
6. ก่อนเปิด integration ให้ทดสอบ vCenter จริงของทีมผ่าน HTTPS, allowlist และบัญชีอ่านข้อมูลของทีม; คง mock และ vCenter source จริงปิดอยู่จนกว่าจะผ่าน

งานเหล่านี้ต้องบันทึกชื่อผู้ตรวจและหลักฐานในรายงาน release ของเครื่องเป้าหมาย อย่าใช้ `docker compose down -v` บนระบบที่มีข้อมูล

## ข้อแนะนำ scope รุ่นเริ่มต้น

เปิดใช้เป็นทะเบียน Application/Asset/VM/Database/Document แบบมีความสัมพันธ์, สามบทบาท, audit และ workflow discovery ที่ผ่าน acceptance แล้วก่อน ไม่จำเป็นต้องขยายเป็น ticket/SLA หรือ bulk workbook import สำหรับการเริ่มต้น จัดให้ Admin ตั้ง owner/Environment และให้ Editor เติมความสัมพันธ์; Viewer ใช้อ่านและค้นหา คงการเชื่อม vCenter ปิดไว้จน network ของทีมได้รับการยืนยัน

ดูขั้นตอนติดตั้งที่ [Deployment guide](DEPLOYMENT_GUIDE.md), การใช้งานที่ [คู่มือทีมภาษาไทย](คู่มือผู้ใช้และผู้ดูแล.md), และ [Backup/Recovery contract](backup-recovery.md)



