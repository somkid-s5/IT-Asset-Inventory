# SysOps — สรุปความพร้อมใช้งาน 17 พฤศจิกายน 2026

## คำตัดสิน

**ระบบผ่านการทดสอบ acceptance บนเครื่องพัฒนานี้ แต่ยังไม่อนุมัติให้เปิดใช้กับข้อมูลทีม**. การทดสอบใช้ Docker stack และ PostgreSQL 15 ที่สร้างแยกจาก dev, ฐานเริ่มว่าง และข้อมูลสังเคราะห์เท่านั้น. ไม่ได้ล้างหรือเปลี่ยนฐาน dev เดิม.

ระบบและการทดสอบนี้ไม่ต้องใช้ NetBackup และไม่มีการตั้งค่าหรือเชื่อม NetBackup. Restore ที่ผ่านเป็นการทดสอบในเครื่องเดียว โดยใช้ PostgreSQL, uploads และ credential key รุ่นเดียวกัน. `scripts/backup-db.sh` สร้างเฉพาะ PostgreSQL dump ไม่ใช่ชุดสำรองทั้งระบบ; ทีมควรเก็บสำเนานอกเครื่องตามวิธีปฏิบัติของทีมและซ้อมกู้คืนก่อนใส่ข้อมูลจริง.

## ผลตรวจล่าสุด

| Gate | สถานะ | ผลล่าสุด |
|---|---|---|
| ติดตั้งจาก PostgreSQL ว่าง | **ผ่าน** | PostgreSQL 15, migrations 43/43 และ schema drift ผ่าน |
| Production profile / first Admin | **ผ่านบนเครื่องนี้** | ฐานว่างก่อน bootstrap; สร้าง Admin ได้หนึ่งบัญชี, bootstrap ซ้ำถูกปฏิเสธ, บังคับเปลี่ยนรหัสผ่านครั้งแรก และ secure cookie/readiness ผ่าน |
| Upgrade / legacy data | **ผ่านบน fixture จำลอง** | preflight บล็อก `KnowledgeArticle` และข้อมูล ticketing ก่อน migration; fixture ที่รองรับผ่าน 23→43 migrations; rollback dump คืน migration ledger/ข้อมูลเดิม; schema drift ผ่าน |
| Backend / Frontend | **ผ่าน** | Backend 54 suites / 237 tests, lint/build ผ่าน; PostgreSQL integration 6 suites / 11 tests; Frontend lint/build และ unit 23/23 ผ่าน |
| Browser acceptance | **ผ่าน** | 121/121 บน production-compatible HTTPS stack ที่ build จาก working tree ล่าสุด |
| Runtime / readiness | **ผ่าน** | runtime acceptance 9/9 stages; readiness กลับมาหลังฐานหยุดใน 7.4 วินาที |
| 8-user load และ export | **ผ่าน** | 40/40 requests ผ่านก่อนและระหว่าง export; p95 93.7 ms ก่อน export และ 69.9 ms ระหว่าง export เทียบเกณฑ์ 1,000 ms; export 611,840 bytes / 2.56 s |
| ทรัพยากรเครื่องนี้ | **ผ่านรอบที่วัด** | RAM ว่างต่ำสุด 26.6% ระหว่าง runtime และ 31.5% ช่วง API load; C: ว่าง 99.1 GiB. ผลนี้ไม่แทนการวัดบน host ทีม |
| Local restore | **ผ่านเฉพาะ same-host** | PostgreSQL, uploads, matching key และ decryptability ผ่าน; application readiness 36.7 วินาที. Caddy data volume ไม่ได้ restore แยก; off-host RPO/RTO ยังไม่ยืนยัน |
| vCenter | **mock ผ่าน / จริงค้างอยู่** | lifecycle test ผ่าน; ยังไม่ได้เชื่อม endpoint หรือเครือข่ายของทีม |
| Dependency audit | **ผ่าน production scope** | backend/frontend production dependencies มี 0 vulnerabilities; full backend tree มี low development-tool advisory เดียวซ้ำ 8 paths ดู [risk register](dependency-risk-acceptance.md) |
| Production Compose policy | **ผ่าน** | secret/template/weak key/wildcard-bind rejection tests ผ่าน |

ดู [บันทึกรอบทดสอบและหลักฐาน](../audit-2026-11-17/evidence/workstation-acceptance-20261117/run-record.md) และ [ไฟล์หลักฐาน](../audit-2026-11-17/evidence/workstation-acceptance-20261117/).

ดู [ผล historical-upgrade/rollback](../audit-2026-11-17/evidence/historical-upgrade-8ff3702a0b/upgrade-rehearsal.md) ด้วย.

## สิ่งที่แก้ในรอบส่งมอบ

- ย้าย toolchain เป็น Node 24 และ Prisma 7 พร้อม PostgreSQL adapter และ generated client path ที่ชัดเจน.
- ปรับความสัมพันธ์ Asset/VM ให้การแก้รายการ link คง metadata ของ link ที่เก็บไว้; เพิ่ม PostgreSQL integration regression.
- เพิ่ม audit action ที่ตรงกับ archive/restore ของ Asset, Database และ VM รวม migration และตัวกรองในหน้า Audit Logs.
- ปรับ acceptance runner ให้ทดสอบ backend integration กับฐานว่างก่อน seed, ใส่ JWT สำหรับ acceptance tool และเก็บผล integration เป็น log.
- ปรับ blank-install acceptance ให้ตรวจ migration count จาก schema ปัจจุบัน และหยุดทันทีถ้าเรียกด้วย Windows PowerShell รุ่นที่ไม่มี `-SkipCertificateCheck`.
- เพิ่ม PostgreSQL integration regression สำหรับ self-service password change และ Admin password reset เพื่อยืนยันว่า session token เก่าถูกปฏิเสธ.
- ซ้อม upgrade จาก fixture เก่าพร้อมข้อมูลจำลองและ rollback; ปรับ historical-upgrade runner จากจำนวน test แบบตายตัวให้ตรวจ passed เท่ากับ total และรายงานจำนวนจริง.
- ซ้อม PostgreSQL outage, encrypted export ภายใต้โหลด และ restore dump + uploads + matching credential key กับข้อมูลจำลอง.
- คู่มือภาษาไทยและเอกสารตั้งค่า/backup recovery อยู่ใน [Deployment guide](DEPLOYMENT_GUIDE.md), [คู่มือทีม](คู่มือผู้ใช้และผู้ดูแล.md) และ [Backup/Recovery contract](backup-recovery.md).

## สิ่งที่ต้องทำก่อนใช้กับทีม

1. เลือกเครื่องหรือ host ที่จะเปิดบริการ แล้วติดตั้ง release ที่ commit/tag จาก workspace ชุดนี้ด้วยค่า secret ใหม่ใน secret manager; ตั้ง bootstrap Admin ครั้งแรกและสร้าง Admin/Editor/Viewer ของทีม.
2. ให้ผู้ใช้จริงในเครือข่ายทีมทดสอบ URL, firewall, cookie และการ trust TLS certificate บน browser/อุปกรณ์ของพวกเขา.
3. จัดเก็บ PostgreSQL dump, uploads, credential key รุ่นเดียวกัน และ `caddy_data` ไว้นอกเครื่องตามวิธีของทีม แล้วซ้อมกู้คืนบน recovery target แยก; หากไม่กู้ `caddy_data` ต้องออกใบรับรองภายในใหม่และติดตั้ง CA ใหม่บน browser ของผู้ใช้ก่อนเปิดบริการ. บันทึก observed RPO/RTO และยืนยันเป้าหมาย ≤24 ชม./≤2 ชม.
4. ตรวจว่าฐานเป้าหมายว่างหรือผ่าน legacy-data review ก่อน migrate. ระบบนี้ไม่ได้ย้ายข้อมูลจาก dev และ preflight จะหยุดเมื่อเจอ ticketing เก่าหรือ `KnowledgeArticle` ที่อาจสูญหาย.
5. ทดสอบ vCenter จริงของทีมด้วย certificate/network/allowlist และบัญชีอ่านข้อมูล ก่อนเปิด source; คง mock ปิดใน production.

จนกว่าจะผ่านข้อข้างต้น ให้สถานะเปิดใช้กับข้อมูลทีมเป็น **HOLD**. ไม่มีค่า secret จริงหรือบัญชีตัวอย่างสำหรับ production ใน repository; ไม่มี commit/tag ที่ออกเป็น release ในรอบนี้.
