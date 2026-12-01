# UX Audit และข้อเสนอออกแบบใหม่ | IT Asset Management

ตรวจวันที่ 18 พฤศจิกายน 2569 · ระบบทดสอบในเครื่อง · ข้อเสนอสำหรับทีม SysOps, ผู้ดูแลระบบ, ผู้แก้ไข และผู้ดูข้อมูล

## สรุปสำหรับจัดลำดับงาน

| ลำดับ | สิ่งที่พบและผลต่อผู้ใช้ | แนวทางออกแบบ |
|---|---|---|
| สูง | Dashboard แสดงตัวเลขทะเบียนและข้อยกเว้นด้วยรูปแบบใกล้กัน ผู้ปฏิบัติงานต้องตีความเองว่าควรเริ่มตรงไหน | แยกยอดทะเบียนออกจากคิวงาน แล้วพาไปยังรายการที่กรองตรงกับตัวเลข |
| สูง | ชื่อหน้า vCenter Sources ใช้กับงานตั้งค่าการเชื่อมต่อ ขณะที่เส้นทางลูก `sources/[id]` ใช้ตรวจ VM ที่ค้นพบ ผู้ใช้ต้องจำความหมายของคำว่า Source ตามบริบท | ใช้ชื่อ “vCenter connections” สำหรับตัวเชื่อมต่อ และ “Discovered VM” สำหรับระเบียนที่รอตรวจ |
| สูง | การ์ดรายละเอียด Assets, VM, DB และ Applications จัดข้อมูลเจ้าของ สถานะ การเชื่อมโยง และบัญชีไว้คนละตำแหน่ง จึงต้องค้นหาข้อมูลซ้ำเมื่อเดินตามความสัมพันธ์ | ใช้โครงร่วม Identity → Operations → Relationships → Activity พร้อมกำหนดข้อมูลเฉพาะประเภท |
| สูง | รายการทะเบียนมีคำเรียกและตำแหน่งของตัวกรอง สถานะ และ archive แตกต่างกัน ผู้ใช้ต้องเรียนรู้ใหม่เมื่อเปลี่ยนทะเบียน | ใช้ toolbar และพฤติกรรมกลับจากรายละเอียดร่วมกัน พร้อมเก็บตัวกรองใน URL |
| กลาง | เห็นหัวข้อชื่อระเบียนซ้ำในบางหน้ารายละเอียด และเห็นหัวข้อกับชุดปุ่มซ้ำใน vCenter Sources | วางชื่อหน้าและคำสั่งหลักครั้งเดียว ให้ชื่อ section บอกงานที่ทำได้ |
| กลาง | ปุ่มใน shell บนเดสก์ท็อปหลายตัวสูงประมาณ 28–34 CSS px ซึ่งเป็นจุดตรวจสำหรับการแตะและพื้นที่กด | ใช้เป้าหมาย 44×44 CSS px สำหรับคำสั่งหลักบนจอสัมผัส และตรวจ hit area จริงแยกจากตัวไอคอน |

คำว่า **สูง** ใช้เมื่อปัญหากระทบการตัดสินใจ การค้นระเบียน หรือการทำงานข้ามหน้า **กลาง** ใช้กับความเสียดทานที่ทำงานต่อได้


## แผนแก้ทั้งโปรเจกต์ในรอบเดียว

ใช้ตารางนี้เป็นรายการส่งงานสำหรับ PR ชุดเดียว โดยเรียงให้แก้คอมโพเนนต์และพฤติกรรมร่วมก่อน แล้วตรวจซ้ำที่หน้าปลายทางแต่ละหน้า ลิงก์ไฟล์อ้างอิงจาก working tree วันที่ตรวจ P1 คือปัญหาที่กระทบงานหลักหรือการหาทางไปต่อ P2 คือความสม่ำเสมอและความชัดเจนในการใช้งาน

| รหัส | จุดเริ่มแก้ | หน้าที่ต้องตรวจซ้ำ | เกณฑ์ปิดงาน |
|---|---|---|---|
| UX-01 · P2 | [AppLayout](../../../frontend/src/components/AppLayout.tsx), [AppSidebar](../../../frontend/src/components/AppSidebar.tsx), [AppBreadcrumbs](../../../frontend/src/components/AppBreadcrumbs.tsx), [PageHeaderContext](../../../frontend/src/contexts/PageHeaderContext.tsx) | ทุกหน้าหลังเข้าสู่ระบบ | มี H1 ที่บอกหน้าหรือชื่อระเบียนอย่างเดียว เมนูมือถือใช้ Tab/Escape ได้ และกลับ focus จุดเปิด |
| UX-02 · P2 | [globals.css](../../../frontend/src/app/globals.css), primitives ใน `frontend/src/components/ui` | ทุกหน้าและทุก dialog | คำสั่งสำคัญใช้นิ้วกดได้ มี focus แยกจาก hover ข้อความหลักผ่าน contrast ที่กำหนดทั้งสองธีม |
| UX-03 · P1 | [InventoryTableShell](../../../frontend/src/components/inventory/InventoryTableShell.tsx), [InventoryRowActions](../../../frontend/src/components/inventory/InventoryRowActions.tsx) | Assets, Applications, VMs, vCenter, Databases, Users, Audit Logs | ที่ 390 px อ่านชื่อกับสถานะและเปิดรายละเอียดได้โดยไม่ต้องหาปุ่มนอกจอ มีจำนวนผลและปุ่มล้างเงื่อนไขในตำแหน่งที่คาดเดาได้ |
| UX-04 · P1 | [inventory-query-state](../../../frontend/src/lib/inventory-query-state.ts), [safe-return-to](../../../frontend/src/lib/safe-return-to.ts) และหน้า list/detail | Assets, Applications, VMs, Databases, KB, Data Quality | เปิดจาก Dashboard หรือความสัมพันธ์แล้วได้ชุดข้อมูลตรงเงื่อนไข ย้อนกลับคืน query, filters และ page ทดสอบ URL ที่มีค่าเดิมและค่าผิดรูปแบบ ใช้ `query-state-v1-1.spec.ts` และ `cross-domain-round-trip-v1-1.spec.ts` เป็นฐาน |
| UX-05 · P1 | [InventoryBadges](../../../frontend/src/components/inventory/InventoryBadges.tsx), [MissingValue](../../../frontend/src/components/inventory/MissingValue.tsx), [inventory-presentation](../../../frontend/src/lib/inventory-presentation.ts) | Dashboard, Data Quality และทะเบียน/รายละเอียดทุกประเภท | แยก archive, environment, sync health และข้อมูลไม่ครบอย่างชัดเจน โดยอ่านได้แม้ไม่เห็นสี สถานะไม่ทราบค่าแสดงเหตุเมื่อมีข้อมูล |
| UX-06 · P2 | [GlobalSearch](../../../frontend/src/components/GlobalSearch.tsx), [EmptyState](../../../frontend/src/components/EmptyState.tsx), [PageLoading](../../../frontend/src/components/PageLoading.tsx) | Search ทั้งระบบและรายการที่ค้นได้ | ตรวจสถานะ initial/loading/empty/error แยกกัน พร้อม retry หรือล้างตัวกรองตามเหตุ ใช้ `global-search-open-focus-navigation.spec.ts` เป็นฐาน |
| UX-07 · P1 | [Dialog](../../../frontend/src/components/ui/dialog.tsx), [Form](../../../frontend/src/components/ui/form.tsx), [use-unsaved-changes](../../../frontend/src/hooks/use-unsaved-changes.ts) | Asset/DB/VM forms, App topology, Sources, KB editor, Users, Profile และ Export | เริ่ม focus ที่งานหลัก เห็นปุ่มบันทึกใน dialog ที่เลื่อนยาว API error คงค่าที่กรอก คำเตือนงานค้างเกิดในจังหวะเดียวกัน และยกเลิกคืน focus |
| UX-08 · P1 | [RelationPicker](../../../frontend/src/components/RelationPicker.tsx), [InventoryDocuments](../../../frontend/src/components/InventoryDocuments.tsx), [KnowledgeDocumentLinks](../../../frontend/src/components/KnowledgeDocumentLinks.tsx) | Application detail, Asset detail, VM detail, DB detail, KB New/Edit/Read | เลือกจากชื่อพร้อมประเภท/สภาพแวดล้อม เปิดปลายทางได้ มีข้อความเมื่อปลายทาง archive หรือเข้าถึงไม่ได้ และการย้อนกลับคงบริบท ใช้ `relation-picker-v1-1.spec.ts` เป็นฐาน |
| UX-09 · P1 | [Dashboard](../../../frontend/src/app/dashboard/page.tsx), [Data Quality](../../../frontend/src/app/dashboard/data-quality/page.tsx) | Dashboard, Data Quality, รายการปลายทาง | งานแรกอยู่ในจอแรกที่ 390 px ตัวเลขทุกตัวที่กดได้ตรงกับรายการที่ถูกกรอง แสดงเวลาอัปเดตและข้อผิดพลาดรายส่วน |
| UX-10 · P1 | [VM list](../../../frontend/src/app/dashboard/virtual-machines/page.tsx), [vCenter Sources](../../../frontend/src/app/dashboard/virtual-machines/sources/page.tsx) และ route ลูกสองชนิด | VM ทั้งสี่มุมมอง, Discovery, Source detail | ผู้ใช้เข้าใจว่า Setup เป็นงานตรวจ VM, Manage เป็นงานตั้งค่าตัวเชื่อมต่อ มี Sync All ตำแหน่งเดียวและผลแยกราย source ตรวจทั้ง Admin และ Viewer |
| UX-11 · P1 | [AccessDenied](../../../frontend/src/components/access-denied.tsx), [Users](../../../frontend/src/app/dashboard/users/page.tsx), [Audit Logs](../../../frontend/src/app/dashboard/audit-logs/page.tsx), [Export](../../../frontend/src/app/dashboard/export/page.tsx) | ทั้งสาม URL โดยตรงและเมนู sidebar ใน Admin / Editor / Viewer | หน้าที่จำกัดสิทธิ์อธิบายเหตุและทางกลับสม่ำเสมอ สิทธิ์เข้าถึงและคำสั่งสำคัญยังตรวจผ่าน backend ตามเดิม ใช้ `rbac.spec.ts` เป็นฐาน |
| UX-12 · P2 | [Login](../../../frontend/src/app/login/page.tsx), [Profile](../../../frontend/src/app/dashboard/profile/page.tsx), [404](../../../frontend/src/app/not-found.tsx), [route error](../../../frontend/src/app/error.tsx) | Root, Login, Profile และหน้า fallback | แสดงภาษาและชื่อคำสั่งสอดคล้อง ปุ่มย้อนกลับปลอดภัย ส่งฟอร์มด้วย Enter ได้ และ deep link คืนปลายทางหลัง login |
| UX-13 · P2 | [NotionEditor](../../../frontend/src/components/NotionEditor.tsx), [MarkdownRenderer](../../../frontend/src/components/MarkdownRenderer.tsx) และ `dashboard/docs` | KB list, category, internal read, new, edit, public read | ชื่อเรื่องไม่ซ้ำ มีวิธีอ่านเนื้อหายาวและกลับจาก Preview โดยยังมี draft สถานะการแชร์อธิบายขอบเขตคนอ่าน |
| UX-14 · P1 | หน้ารายละเอียด Assets, Applications, VM, Database และฟอร์มเฉพาะประเภทตามหัวข้อ 04, 06, 08, 13 | ทั้งสี่ทะเบียน รวม Notes, Files, Accounts และ Relationships | เปิดจากแถวแล้วเห็น identity และ lifecycle ก่อน ตรวจข้อมูลที่มาจาก sync แยกจากข้อมูลที่ทีมกรอก รวมถึงสถานะว่าง/ผิดพลาด/จำกัดสิทธิ์รายส่วน |
| UX-15 · P1 | Users, Audit Logs และ Export ตามหัวข้อ 22–24 | คำสั่งจัดการบัญชี, Audit detail และ Export form | ระบุชื่อเป้าหมายและผลของคำสั่งก่อนยืนยัน Audit Log อ่านว่าใครทำอะไรได้ และข้อความผิดพลาดของ Export ชี้ช่องหรือขั้นตอนที่แก้ได้ |

**เช็กลิสต์ก่อนปิด PR ทั้งโปรเจกต์**

1. เปิดทุกหน้าที่ระบุในหัวข้อ 01–25 และตรวจเส้นทางสำคัญแบบไปกลับจริง เช่น Dashboard → คิว VM → ระเบียน → กลับรายการเดิม
2. ตรวจ 390, 768, 1024 และ 1440 px ทั้งสองธีม พร้อมทดสอบชื่อยาว ตารางมีหลายหน้า และข้อมูลว่าง แยกการเลื่อนของทั้งหน้าออกจากการเลื่อนในตาราง
3. ตรวจ Admin, Editor และ Viewer สำหรับเมนู คำสั่ง และ URL โดยตรง ทดสอบ backend error ด้วยชุดข้อมูลทดสอบ แล้วตรวจว่าผู้ใช้กู้คืนงานได้
4. ใช้ keyboard ตรวจเมนู Search, picker, dialog, ปุ่มปิด และ focus คืนตำแหน่งเดิม ใช้ screen reader และวัด contrast ตามคู่สีจริง
5. ใช้ข้อมูลทดสอบเฉพาะในการยืนยัน create/edit/archive/promote/sync/reset/export ตรวจผลปลายทางหลังคำสั่ง เช่น ความสัมพันธ์ยังอยู่เมื่อ archive ตามกติกาของระบบ หรือจำนวน Data Quality เปลี่ยนตามข้อมูลที่แก้


## ทิศทางการออกแบบร่วม

ใช้ UI/UX Pro Max เป็นหลัก คำค้น `enterprise asset inventory dashboard` ที่ density 8 ให้ Flat Design, industrial slate และการเคลื่อนไหวที่เรียบง่าย ผมนำหลักพื้นผิวเรียบและความหนาแน่นมาใช้กับหน้าปฏิบัติงาน และเลือกหน้าแบบคิวงานแทนโครง Feature-Rich Showcase ที่ผลค้นเสนอสำหรับหน้าแนะนำผลิตภัณฑ์ ลำดับข้อมูลมาจากงานที่ต้องทำจริงในระบบ ชุดสีเป็นแนวทางสำหรับร่างแบบและควรเทียบกับ token ปัจจุบันก่อนนำไปใช้

| คอมโพเนนต์ | ข้อเสนอ | เกณฑ์ตรวจรับแบบ |
|---|---|---|
| AppLayout / AppSidebar / NavLink | แบ่งเมนูตามงาน ภาพรวม, ทะเบียน, เอกสาร, จัดการระบบ แสดง active item ด้วยแถบและข้อความ บนมือถือใช้ drawer ที่ปิดเมื่อเลือกหน้าและคืน focus เมื่อปิด | ใช้ Tab และ Escape ได้ อ่านชื่อและตำแหน่งปัจจุบันได้จาก screen reader |
| AppBreadcrumbs / PageHeader / BrandMark | ชื่อหน้าหรือระเบียนเป็น H1 เดียว breadcrumb ลิงก์กลับพร้อม query เดิม ปุ่มหลักอยู่ติดหัวเรื่อง ส่วนชื่อยาวขึ้นหลายบรรทัดได้ | เปิดระเบียนจากผลค้นแล้วกลับมาที่ตัวกรอง หน้า และตำแหน่งเดิม |
| GlobalSearch / Command | ปุ่มมีข้อความ “Search inventory” และคีย์ลัด จัดผลตามประเภท พร้อมชื่อ สถานะ และบริบท เช่น PROD หรือ host แสดงกำลังค้น, ผลว่าง, และลองใหม่ | ใช้ลูกศร/Enter/Escape ได้ และมีข้อความสถานะเมื่อจำนวนผลเปลี่ยน |
| ThemeProvider / UserAvatar / Account menu | ให้คำสั่งธีมและบัญชีมีชื่อที่อ่านได้ เมนูระบุว่าเป็น Profile, Theme หรือ Sign out และใช้สถานะ focus เดียวกัน | ตรวจทั้ง light และ dark พร้อม keyboard |
| InventoryTableShell / Table / RowActions | คอลัมน์หลักคือชื่อ สถานะ เจ้าของหรือบริบท มีลิงก์ชื่อแถวและเมนู “Actions for [ชื่อ]” บนมือถือแสดงแกนข้อมูลก่อนและเปิดข้อมูลรองในแถว | ที่ 390 px ค้น เปิด และใช้คำสั่งหลักได้ ข้อมูลที่ต้องเทียบข้ามแถวใช้พื้นที่เลื่อนเฉพาะตารางได้ |
| Input / Select / MultiCheckbox / Tabs | ป้ายกำกับอยู่เหนือช่อง filter, chip บอกค่าที่ใช้, ปุ่มล้างตัวกรอง, จำนวนผลและ pagination อยู่ติดรายการ ใช้ tabs กับชุดรายการที่ผู้ใช้สลับจริง | เปลี่ยน filter แล้วกลับหน้า 1 พร้อมเก็บค่าใน URL เมื่อรองรับ |
| InventoryBadges / MissingValue / Badge | แยก lifecycle, environment, sync health และ completeness ให้สื่อคนละความหมาย ใช้ข้อความ “ยังไม่ได้ระบุ”, “ไม่เกี่ยวข้อง”, “จำกัดสิทธิ์” ตามเหตุ | อ่านสถานะได้เมื่อปิดสี และแยกข้อมูลว่างจากค่า 0 ได้ |
| RelationPicker / InventoryDocuments / KnowledgeDocumentLinks | ผลเลือกแสดงประเภท ชื่อ สภาพแวดล้อม และสถานะ แสดงรายการที่เลือกก่อนบันทึก พร้อมตัวนับและถอดความสัมพันธ์รายรายการ | เปิดรายการปลายทางได้ และกลับมาบริบทเดิมหลังอ่าน |
| Dialog / Form / Button / Sonner | แบ่งฟอร์มเป็นช่วงตามงาน ป้ายกำกับและข้อผิดพลาดใกล้ช่อง ปุ่มบันทึกติดท้าย dialog ให้เห็นเมื่อเลื่อน ระบุผลของ archive/restore และเก็บค่าที่กรอกเมื่อ API ตอบผิดพลาด | focus เริ่มและกลับจุดเดิม ข้อผิดพลาดอ่านออกเสียงได้ คำสั่งส่งซ้ำถูกระงับขณะรอ |
| EmptyState / Skeletons / PageLoading / Alert / AccessDenied | แยกยังไม่มีข้อมูล, ไม่ตรงตัวกรอง, โหลดล้มเหลว, และจำกัดสิทธิ์ ให้ปุ่มตามเหตุ เช่น ล้างตัวกรอง ลองใหม่ หรือกลับหน้าที่เข้าถึงได้ | skeleton จองพื้นที่รายการเดิม และ UI อ่านข้อมูลที่โหลดสำเร็จบางส่วนได้เมื่อส่วนอื่นล้มเหลว |
| MarkdownRenderer / NotionEditor | ใช้ลำดับหัวเรื่องจากเอกสาร มีพื้นที่อ่านและตัวอย่างก่อนเผยแพร่ รองรับ code block และตารางในกรอบเลื่อนของตัวเอง | ทดสอบหัวเรื่องยาว ตารางกว้าง และการกลับจาก preview โดย cursor และ draft ยังอยู่ |
| Card / Chart / Tooltip | การ์ดยอดรวมทำหน้าที่เป็นลิงก์เมื่อมีปลายทาง กราฟใช้เมื่อเปรียบเทียบแนวโน้มได้และมีตัวเลขอ้างอิง | ไม่ต้องใช้สีหรือ hover อย่างเดียวเพื่ออ่านค่า |

เป้าหมายแบบเสนอคือ body 16 px, ข้อมูลตาราง 14 px, ระยะหลัก 8/12/16/24 px, contrast ตัวอักษรทั่วไป 4.5:1, focus ที่มองเห็น และลด motion ตามการตั้งค่าผู้ใช้ ใช้ Google Sans ที่ติดมากับแอปเป็นจุดตั้งต้นก่อนตัดสินใจเพิ่มฟอนต์

## 01 หน้าแรกและเข้าสู่ระบบ · `/` → `/login`

- **หน้าแรก** จาก context ใหม่เปิด `/` แล้วไป Login โดยตรง สำหรับ URL ที่มาจาก bookmark คงปลายทางหลังยืนยันตัวตน และแสดงข้อความว่าผู้ใช้จะกลับไปยังส่วนใดถ้าชื่อปลายทางมีให้แสดง
- **Brand panel / Sign-in panel** เดสก์ท็อปมี H1 ฝั่งข้อความแนะนำและหัวข้อ Welcome back ฝั่งฟอร์ม ให้ “Sign in to SysOps” เป็น H1 และย่อแผงอธิบายให้เหลือชื่อระบบกับประโยคบอกบริบท
- **Username, Password, Sign In** การส่งฟอร์มเปล่าแสดงข้อความระดับช่องได้จริง ใช้ label เดิม เพิ่มพื้นที่กดบนมือถือและคง autocomplete เพิ่มปุ่มแสดงรหัสผ่านพร้อมชื่อที่เปลี่ยนตามสถานะ หากมีช่องทางช่วยเหลือขององค์กรให้วางไว้ท้ายฟอร์ม
- **กำลังยืนยันและข้อผิดพลาด** แสดง “Signing in…” ในปุ่มและผลล้มเหลวเหนือกลุ่มช่อง โดยคงชื่อผู้ใช้ที่กรอกไว้ ตรวจ Enter, ลำดับ focus, credential ขาด และการกลับไป deep link
- ภาพ [หน้าแรก](evidence/desktop-root.png) · [ฟอร์มเมื่อส่งค่าว่าง](evidence/desktop-login-validation.png)

## 02 Dashboard · `/dashboard`

| ส่วน | ตรวจ UX | ข้อเสนอ |
|---|---|---|
| PageHeader / Refresh | IT Asset Overview กับ Inventory summary ใช้พื้นที่แยกกัน ปุ่ม Refresh ที่วัดได้สูง 26 px | หนึ่ง H1 “IT Asset Overview” พร้อม “Updated [เวลา]” และปุ่ม Refresh ที่มี focus และสถานะรอ |
| KPI cards | Applications, Physical Assets, VMs และ Databases แสดงตัวหารคนละแบบ เช่น archived, active status, missing/deleted, PROD | ชื่อ + จำนวน + คำอธิบายประชากรให้เทียบกันได้ กดตัวเลขไปยังมุมมองตรงเงื่อนไข |
| Needs Context / ปัญหา | สัญญาณปัญหาปะปนกับยอดระบบ ซับซ้อนเมื่อผู้ใช้ต้องหางานถัดไป | ทำคิว “Needs attention” แถวแรก แสดงเหตุ จำนวน และการกระทำ เช่น “1 VM missing from source → Review orphaned VMs” |
| Recent activity | ควรอ่านได้ว่าเกิดอะไรขึ้นและไปดูรายการใด โดยเฉพาะหลัง sync หรือแก้ความสัมพันธ์ | แถวมีเวลา ชื่อ เหตุการณ์ และประเภท พร้อมลิงก์ กรณีโหลดไม่ได้ให้ retry เฉพาะ panel |

โครงเดสก์ท็อปที่เสนอคือ H1 + เวลาอัปเดต → คิวงาน → ยอดทะเบียน → กิจกรรมล่าสุด มือถือวางคิวงานก่อนเสมอและใช้การ์ดสองคอลัมน์เมื่อข้อความยังอ่านได้ ตรวจว่าทุกจำนวนพาไปยังชุดข้อมูลเดียวกับที่นับ [ภาพ Dashboard](evidence/desktop-dashboard.png)

## 03 Assets · `/dashboard/assets`

- **Header / Add Asset / archive** เห็น Archived Assets และ Add Asset ในแถวเดียวกับคำอธิบายทะเบียน ให้ Add Asset เป็นปุ่มหลัก ย้าย archive ไปมุมมอง Active / Archived พร้อมจำนวนและสถานะปัจจุบัน
- **Type tabs / filter** รวมประเภท All, Servers, Storage, Switches, Service Processors และ Network กับตัวกรอง owner/location ในแถบเดียว แสดงตัวกรองที่ใช้อยู่และเคลียร์ทีละค่า
- **Table / hierarchy / pagination** เห็น Asset ID, Name, Type, Rack, Serial, Location, Owner และ Status ให้ชื่อกับ ID อยู่ด้วยกัน และแสดง parent/child ด้วยชื่อและจำนวนลูก ไอคอน expand มีชื่อเชิงการกระทำ กรณีค้นพบลูกแต่ไม่พบ parent ให้อธิบาย context ของผล
- **AssetFormDialog** จัดเป็น Identity → Location & ownership → Hardware → Access ให้ type เลือกชุด fields และ parent picker บอกว่าเลือกอะไรได้ ฟอร์มแก้ไขสรุปชื่อและ asset ID ให้เห็นก่อนบันทึก
- **Row actions / archive confirmation** ระบุเป้าหมายด้วยชื่อและ ID บอกผลต่อรายการย่อยและความสัมพันธ์เท่าที่ระบบยืนยันได้ แล้ว refresh เฉพาะข้อมูลที่ต้องเปลี่ยน
- [ภาพทะเบียน Assets](evidence/desktop-assets.png)

## 04 Asset detail · `/dashboard/assets/[id]`

- **Identity / Specifications / Asset Properties / Governance Context** รวมชื่อและตัวระบุในหัวเดียว วาง serial, rack, location, owner และ lifecycle ที่ใช้ตัดสินใจไว้ต้นหน้า แล้วพับสเปกยาวได้
- **Access Interfaces & Credentials** แยก interface metadata จากบัญชี แสดง host/protocol ที่จำเป็นต่อการเลือกบัญชี และกำกับปุ่ม reveal/copy ด้วยชื่อบัญชี ทดสอบจากแต่ละบทบาทโดยใช้ข้อมูลทดสอบ
- **Hardware Photos / albums / lightbox** Empty state อธิบายวิธีเพิ่มภาพเมื่อมีสิทธิ์ ให้แยกอัปโหลดค้าง/ล้มเหลวรายไฟล์ Lightbox มีภาพก่อนหน้า/ถัดไป ชื่อภาพ ปิดด้วย Escape และคืน focus ไปภาพเดิม
- **Documents & Files** แยกเอกสารที่ลิงก์จากไฟล์แนบด้วยประเภทและวันที่ แสดงความคืบหน้าและ retry รายไฟล์เมื่ออัปโหลดค้าง
- **Notes & Logs / Asset Audit Trail** ให้บันทึกผู้ใช้และเหตุการณ์ระบบมีหัวข้อและเวลา อ่าน note ในบริบทเดียวกับโหมดแก้ไขและ preview แจ้งเมื่อมีงานที่ยังไม่บันทึก
- [ภาพรายละเอียด Asset](evidence/desktop-assets-detail.png)

## 05 Applications · `/dashboard/applications`

- **Registry / table** ตารางมี application, ownership, environments, access, linked inventory, completeness และ lifecycle ให้ชื่อเป็นลิงก์หลัก วาง owner และ PROD/UAT/TEST ติดชื่อ แล้วย้ายรายละเอียดคะแนนไปจุดขยาย
- **Ownership / completeness** แยก Technical และ Business owner ด้วย label ของแต่ละฝ่าย ขยาย “Complete 100%” ให้เห็นรายการที่ใช้ประเมินและปลายทางแก้ข้อมูล
- **Search / archive / pagination** ใช้ toolbar ร่วม เก็บ query, archive และหน้าเมื่อกดเข้ารายละเอียดและกลับ ให้ผลว่างเสนอคำสั่งล้างเงื่อนไข
- **Create application** เริ่มจากชื่อ เจ้าของ และคำอธิบาย จากนั้นเปิด “Add initial environment” เมื่อจำเป็น สรุป environment และ access ที่จะสร้าง และแสดงข้อผิดพลาดใกล้ช่อง URL หรือชื่อ
- [ภาพทะเบียน Applications](evidence/desktop-applications.png)

## 06 Application detail · `/dashboard/applications/[id]`

- **Header / Ownership** ชื่อแอปซ้ำในหัวและเนื้อหา วางชื่อ สถานะ และคำสั่ง Edit หนึ่งครั้ง แล้วแสดง technical/business owner สองบรรทัด
- **Access points** ตัวอย่างเปิดแล้วมี No access points ให้ empty state บอก environment ที่เกี่ยวข้องและคำสั่งเพิ่มสำหรับผู้มีสิทธิ์ การแก้ไขระบุชื่อ access point และ environment ในหัว dialog
- **Environment topology / components / relation picker** แสดง environment → component → linked Assets/VMs/DBs ใช้จำนวนและชื่อเปิดดูได้ และแสดงสถานะของปลายทางที่ archive หรือหายไป เมื่อเพิ่มหรือแก้ component ให้ preview รายการที่จะเพิ่มและเอาออกก่อนยืนยัน
- **Add/edit environment, topology และ credentials** โฟกัสที่บริบทของรายการแม่ แสดง input error ใกล้ field และคง secret mask ในภาพและตัวอย่างแบบ เส้นทางกลับจาก linked asset ต้องคง environment เดิม
- [ภาพรายละเอียดแอป](evidence/desktop-applications-detail.png)

## 07 Virtual Machines · `/dashboard/virtual-machines`

- **Views** Active, Pending, Orphaned, Archived เป็นงานคนละแบบ ให้แต่ละ view บอกความหมายและแสดงตัวนับ พิจารณา “Discovered · Pending review” และ “Missing from source” เป็นคำอธิบายที่อ่านได้ทันที
- **Search / environment / source / sorting** จัดเป็น toolbar เดียว มี chips ให้เห็น query ที่เปิดจาก Dashboard หรือ Sources ชื่อทิศทาง sort เปลี่ยนตามคอลัมน์ โดยใช้ “Newest first” สำหรับวันที่
- **Table / row actions** แสดง curated name คู่ discovered name เมื่อแตกต่าง วาง environment, source และ lifecycle ในลำดับเดิม แถว Pending มี CTA “Review discovery” แถว Orphaned แสดง last seen
- **Pending review / archive** แสดงว่าบันทึกร่างและ promote ส่งผลอย่างไร ระบุรายการเป้าหมายใน confirmation และคง view เดิมหลังกลับ
- [ภาพทะเบียน VM](evidence/desktop-virtual-machines.png)

## 08 VM detail · `/dashboard/virtual-machines/[id]`

- **Header / status** ตัวอย่าง VM ที่หายจาก vCenter แสดงชื่อซ้ำ ให้ header แสดงชื่อระบบ, ชื่อ VM, lifecycle และ source health พร้อมเวลาพบล่าสุด
- **Connection Information / Status & Timing** แยกข้อมูลที่ Sync มาและข้อมูลที่ทีมดูแล พร้อม provenance เช่นชื่อ Source และวันที่ เมื่อไม่มีค่าระบุเหตุถ้าระบบทราบ
- **Application Relationships / Hosted Databases / Guest OS Accounts** ใช้ related list ที่มี count และเป้าหมายชัด จัดบัญชีออกเป็นพื้นที่ที่มีสิทธิ์และ feedback ของตนเอง
- **VmFormDialog / archive** แบ่ง editable override กับค่าที่มาจาก source ระบุผลต่อความสัมพันธ์และคืน focus หลังยกเลิก
- [ภาพรายละเอียด VM](evidence/desktop-virtual-machines-detail.png)

## 09 vCenter Sources · `/dashboard/virtual-machines/sources`

- **PageHeader / KPI** ภาพเดสก์ท็อปเห็น Infrastructure Integration Sources และชุด Back to VMs, Add vCenter, Sync All ซ้ำ ให้หัวเดียวและตัวเลข Healthy / Needs attention เป็นตัวกรองรายการ
- **Sources table / Sync All** แสดงชื่อ, last successful sync, ผลครั้งล่าสุด และ VMs ที่ได้รับผล กดเข้า record ได้จากชื่อ มี feedback ราย source เพื่อแยก sync สำเร็จบางส่วนจากล้มเหลวทั้งหมด
- **Add/Edit source / Test Connection** จัดเป็น Endpoint → Credentials → Test → Save แสดงว่า test นี้อ้างอิงค่าชุดปัจจุบัน เมื่อเปลี่ยนค่าที่เกี่ยวข้องให้ขึ้น “Test again” พร้อมข้อความอธิบาย แสดงผล test ใกล้ปุ่ม
- **Source removal** ใช้ confirmation ที่ชื่อ source ตรงกับแถว แสดงผลต่อ VM และข้อมูลย้อนหลังจากกติกาจริงก่อนยืนยัน
- [ภาพทะเบียน vCenter](evidence/desktop-virtual-machines-sources.png)

## 10 Discovered VM · `/dashboard/virtual-machines/sources/[id]`

- **หัวระเบียน / discovery metadata** โค้ดใช้เส้นทางนี้สำหรับ discovery item ให้ breadcrumb เป็น Virtual Machines → Pending review → ชื่อ VM ใช้ชื่อหน้าว่า “Review discovered VM”
- **Imported facts / curation fields** จัดข้อมูล vCenter ที่อ่านอย่างเดียวไว้คู่ช่องที่ผู้ใช้กรอก เช่น ชื่อระบบ, environment, owner และ links แยกแหล่งที่มาของแต่ละค่า
- **Save draft / Promote / Archive** แสดง checklist ก่อน promote พร้อมข้อผิดพลาดที่กดไปยัง field ได้ ถ้า save ร่างสำเร็จให้แจ้งว่าคิวงานยังอยู่ที่ Pending และกลับมาทำต่อได้อย่างไร

## 11 vCenter connection detail · `/dashboard/virtual-machines/sources/manage/[id]`

- **Header / Connection overview** ใช้ชื่อ source, status และเวลา sync สำเร็จล่าสุดในหัว พร้อมลิงก์กลับไปรายการ source ที่กรองไว้
- **Sync results / related VM** ให้ผลการ sync บอกเจอใหม่, เปลี่ยน และหายจาก source เมื่อ backend ส่งข้อมูลมา แต่ละกลุ่มเปิดทะเบียน VM ด้วย source filter ได้
- **Sync feedback / Load failure** แสดงปุ่ม “Sync this source” พร้อมเวลาเริ่มและผลล่าสุด เก็บข้อมูลรอบก่อนให้ยังอ่านได้เมื่อ sync รอบใหม่ล้มเหลว และแสดง retry แบบ scoped

## 12 Databases · `/dashboard/databases`

- **Header / environment tabs / archive** เห็น All/Production/UAT/Testing พร้อมจำนวน แยก environment จาก lifecycle และใช้ชื่อสถานะเดียวกับ VM และ Applications
- **Table / host / IP / accounts** วางชื่อ, engine, environment และ lifecycle ก่อน ให้ host เป็นความสัมพันธ์ที่เปิดได้เมื่อมีทะเบียนปลายทาง รวม IP และ port ในบรรทัดเดียวแบบตัดบรรทัดได้ คง “Accounts” เป็นจำนวนที่มีชื่ออธิบาย
- **DatabaseFormDialog** แยก instance identity, host linkage, operational context และบัญชี ยืนยัน host ที่เชื่อมจาก VM/Asset picker ก่อนบันทึก ระบุ required fields ตามชนิดข้อมูล
- **Pagination / row actions** ตัวเลือกจำนวนแถวและ archive/restore ใช้รูปแบบร่วม เมื่อกลับจาก host detail แล้วเก็บ query ของ database
- [ภาพทะเบียน Databases](evidence/desktop-databases.png)

## 13 Database detail · `/dashboard/databases/[id]`

- **Identity / Instance details** ตัวอย่างแสดงหัว “Database Details” กับชื่อจริงคนละจุด ใช้ชื่อจริงเป็น H1 และวาง engine, environment, host, status ต้นหน้า
- **Operations & Protection / Operational Client IP Metadata** ใช้ label ตรงงาน เช่น “Backup and recovery” กับ “Client IPs recorded for operations” แยกระหว่างไม่มีข้อมูล, ยังไม่กำหนด และข้อมูลที่จำกัดสิทธิ์
- **Logical databases / relationships** ให้ logical DB แยกจาก instance และแสดง linked applications/components ด้วย environment และชื่อระเบียนปลายทาง
- **Accounts & Credentials** ให้ username มี context เช่นประเภทบัญชีและขอบเขต จัด reveal/copy ไว้ในแถวเดียวพร้อมชื่อสำหรับ screen reader และ feedback เมื่อคัดลอกไม่ได้
- [ภาพรายละเอียด Database](evidence/desktop-databases-detail.png)

## 14 Knowledge Base · `/dashboard/docs`

- **Header / metrics** เห็น Total Documents, Updated This Week, Categories และ Recent Views ให้ Search, Categories และ Recent updates เป็นแกนหลักของการค้น “Recent Views” ควรระบุนิยามที่ตรงกับวิธีนับจึงนำมาให้ผู้ใช้ตัดสินใจได้
- **Search / document results** แสดงชื่อ, หมวดหมู่, วันที่แก้ล่าสุด และตัวอย่างข้อความตรงคำค้น ให้ผลว่างเสนอขยายคำค้นหรือดูทุกหมวด
- **Category cards / CategoryManager** ชื่อหมวดและจำนวนเอกสารกดเข้าได้จากทั้งชื่อและตัวการ์ด มี dialog แยก add/edit พร้อมระบุผลเมื่อจะลบหมวดที่มีเอกสาร
- **New Document / Recent Documents** ปุ่มสร้างตามสิทธิ์ รายการล่าสุดอ่านชื่อกับหมวดได้แม้ชื่อยาว
- [ภาพ Knowledge Base](evidence/desktop-docs.png)

## 15 หมวดหมู่เอกสาร · `/dashboard/docs/categories/[id]`

- **Breadcrumb / category picker** ดันชื่อหมวดและจำนวนเอกสารขึ้นต้นหน้า ให้ “All categories” เป็นลิงก์นำทางชัด เมื่อเปลี่ยนหมวดให้ URL และ title เปลี่ยนตาม
- **Search / sort / pagination** แสดงว่าค้นอยู่ในหมวดปัจจุบัน ตัวเลือก sort ใช้ภาษาเดียวกับรายการอื่น เมื่อผลว่างให้ล้างคำค้นหรือไปค้นทั้ง Knowledge Base
- **Document rows** แสดงชื่อ วันที่ และความสัมพันธ์ที่ช่วยเลือก runbook ตรวจ keyboard และชื่อเอกสารยาวใน mobile
- [ภาพหมวดหมู่เอกสาร](evidence/desktop-docs-categories-detail.png)

## 16 อ่านเอกสารภายใน · `/dashboard/docs/[id]`

- **Article header / metadata** ชื่อ Getting Started ปรากฏซ้ำทั้งหัวและเนื้อหา ใช้ H1 เดียวและให้หัว Markdown เริ่มจากระดับถัดไปเมื่อชื่อเดียวกัน
- **Markdown / Related inventory** วางสารบัญเมื่อเอกสารยาว ให้ relation rows แสดงประเภทและชื่อ เปิดทะเบียนพร้อมจุดกลับมาอ่านเอกสาร
- **Edit / share / archive** ใช้คำสั่งสอดคล้องสิทธิ์ ถ้ามีลิงก์อ่านภายนอกให้บอกผู้ใช้ว่าลิงก์เปิดได้สำหรับใคร โดยอ้างสิทธิ์จากระบบ
- [ภาพเอกสาร](evidence/desktop-docs-detail.png)

## 17 สร้างเอกสาร · `/dashboard/docs/new`

- **Title / category / content** ให้ชื่อและหมวดอยู่ต้นฟอร์ม ตามด้วย Edit/Preview และปุ่มบันทึกในตำแหน่งเดิมทุกขนาดจอ
- **KnowledgeDocumentLinks** แสดง Applications, Assets, VMs, DBs พร้อมจำนวนที่เลือกและ clear ต่อกลุ่ม ระบุว่าความสัมพันธ์จะปรากฏในหน้าใดหลังบันทึก
- **Cancel / recovery** สร้างลำดับคำเตือนเมื่อออกโดยยังไม่บันทึก กรณีบันทึกล้มเหลวคงเนื้อหาและคืน focus ไปที่ปัญหา
- [ภาพสร้างเอกสาร](evidence/desktop-docs-new.png)

## 18 แก้เอกสาร · `/dashboard/docs/[id]/edit`

- **Editor header / identity** ใช้ “Edit [document title]” ที่หัวและระบุบริบทหมวด ให้ diff เบา ๆ สำหรับความสัมพันธ์ที่เพิ่มหรือถอดก่อนกด Save
- **Editor / preview / linked records** ใช้โครงเดียวกับหน้าสร้างและคงค่าระหว่างสลับโหมด แสดง loading ของ relation information แยกจาก loading ตัวเนื้อหา
- **Unsaved changes / success** ทดสอบ Back, breadcrumb, ปิดหน้าต่าง และ Save ล้มเหลว หลังสำเร็จกลับไปยังหน้าอ่านเดิมพร้อม feedback
- [ภาพแก้เอกสาร](evidence/desktop-docs-edit.png)

## 19 อ่านเอกสารผ่านเส้นทางภายนอก · `/docs/[id]`

- **Brand / document page** ใช้หัวเดียว มีหมวด วันที่แก้ล่าสุด และพื้นที่อ่านขนาดพอดี ให้ชื่อระบบและขอบเขตผู้เข้าถึงอ่านได้จาก shell
- **Deep link / fallback** ตรวจด้วย context ที่ไม่มี session แยกจากภาพที่เก็บขณะมี session ให้หน้าที่ไม่มีสิทธิ์หรือเอกสารถูกลบมีทางกลับที่เรียบง่าย
- [ภาพเส้นทางอ่านเอกสารขณะมี session](evidence/desktop-docs-public.png)

## 20 Data Quality · `/dashboard/data-quality`

- **Records that need attention / summary cards** ใช้คำที่ชี้งาน เช่น “Assets missing owner” แสดงจำนวนรายการและประเภทช่องที่ขาด ทำให้เข้าใจว่าหนึ่งรายการอาจอยู่หลายกลุ่มเมื่อเงื่อนไขซ้อนกัน
- **Grouped queue / rows** แสดงชื่อ record, เหตุที่ต้องแก้, เจ้าของถ้ามี และลิงก์ “Review [ชื่อ]” ไป section ที่เกี่ยวข้อง ระบุอายุข้อมูลเมื่อมี timestamp
- **Resolution / empty / role** เมื่อปัญหาหาย ให้จำนวน Dashboard และ Data Quality สอดคล้องกัน ผู้ดูอ่านสาเหตุและชื่อทีมรับผิดชอบ ส่วนผู้แก้ไขเห็นคำสั่งที่มีสิทธิ์ใช้
- [ภาพ Data Quality](evidence/desktop-data-quality.png)

## 21 Profile · `/dashboard/profile`

- **Profile form / avatar** แยก profile form และ change password พร้อมปุ่มบันทึกคนละชุด ให้ avatar preview มีสถานะอัปโหลดและลบภาพชัด
- **Password fields / Security Notes** แสดงกติกาใกล้ช่องรหัสผ่านใหม่และตรวจความตรงกันที่ช่องยืนยัน หากเปลี่ยนรหัสมีผลต่อ session ให้อธิบายก่อนกด
- **Save feedback** แสดงผลสำเร็จใน card และคง error ที่ต้องแก้ใน form ตรวจการใช้ password manager, keyboard และชื่อยาว
- [ภาพ Profile](evidence/desktop-profile.png)

## 22 User Management · `/dashboard/users`

- **Header / role filters / directory** แสดง username กับ display name คู่กันและให้ข้อความอธิบายสิทธิ์ Admin, Editor, Viewer แบบสั้น เลือก role filter และ search ใน toolbar เดียว
- **Add user / change role** ระบุผลของ role ที่เลือกและว่าผู้ใช้จะต้องลงชื่อเข้าใหม่หรือไม่ตามกติกา ให้ user identity อยู่ในหัว confirmation
- **Reset password / delete** แยกคำสั่งตามระดับผลกระทบ ระบุเป้าหมายชัด และให้ข้อจำกัดจาก backend เช่นกรณี admin คนสุดท้าย กลับมาเป็นข้อความที่แก้หรือยกเลิกได้
- [ภาพ User Management](evidence/desktop-users.png)

## 23 Audit Logs · `/dashboard/audit-logs`

- **Search / action / date filters** ทำ label เพิ่มสำหรับช่วงวันและเขตเวลาที่ใช้ มี chips และ Clear all ตรวจว่าช่วงวันว่างและช่วงย้อนกลับอธิบายได้
- **Results / sort / pagination** แสดงเวลา ผู้ดำเนินการ การกระทำ และเป้าหมายก่อนคอลัมน์รอง หน้าจอแคบแสดงเป็นบรรทัดสรุปที่เปิดรายละเอียดได้
- **Audit Log Details** เริ่มด้วยประโยคอ่านง่ายว่าใครทำอะไรกับรายการใด แล้วตามด้วย metadata ที่เปิดดูได้ แสดงเวลาที่คัดลอกไปสืบค้นต่อได้และคง filter เดิมเมื่อปิด
- [ภาพ Audit Logs](evidence/desktop-audit-logs.png)

## 24 Sensitive Inventory Export · `/dashboard/export`

- **Scope summary / caution** อธิบายประเภทระเบียนและข้อมูลอ่อนไหวก่อนช่องกรอก วางเพดาน 2,500 ระเบียนและการทำงานพร้อมกันหนึ่งงานไว้ใกล้ปุ่ม เพื่อให้ตัดสินใจก่อนเริ่ม
- **Account password / workbook password / confirm** แบ่งเป็น “ยืนยันตัวตน” และ “ป้องกันไฟล์” แสดงเกณฑ์รหัสผ่านและ error ตรงช่อง อ่านชื่อฟิลด์ได้ชัดในตัวจัดการรหัสผ่าน
- **Download button / async states** ใช้ “Download encrypted XLSX” แสดงเตรียมไฟล์พร้อม feedback ที่อ่านได้ และกรณีคำขอล้มเหลวบอกเหตุที่ผู้ใช้แก้ได้หรือเวลาลองใหม่เมื่อ backend ระบุ
- [ภาพ Sensitive Inventory Export](evidence/desktop-export.png)

## 25 404 / AccessDenied / route error

- **404** หน้า runtime แสดงภาษาไทยขณะที่หน้าทะเบียนใช้ภาษาอังกฤษ เลือกภาษาตามการตั้งค่าของผลิตภัณฑ์ให้สอดคล้องกัน ให้ “Back to dashboard” และลิงก์ค้นหาตามบริบทเมื่อมี session
- **AccessDenied** บอกสิทธิ์ที่ต้องใช้ในภาษางานและให้ลิงก์ไปหน้าที่เข้าถึงได้ Guard และข้อความ UI ใช้กรอบสิทธิ์ชุดเดียวกัน
- **App error / loading** ให้ retry ข้อมูลส่วนที่ล้มเหลวโดยยังอ่านส่วนอื่นได้ หากเกิดหลังส่งฟอร์มให้แสดงสถานะและคงสิ่งที่กรอกเท่าที่ทำได้
- [ภาพ 404](evidence/desktop-nonexistent-ux-audit.png)

## ลำดับงานออกแบบและเกณฑ์ทดสอบ

1. **หน้าแรกและ Dashboard** ออกแบบ root/login, dashboard queue และ deep link เป็นชุดเดียว ตรวจแบบกับงาน “มีอะไรต้องทำวันนี้” และ “เปิด VM ที่หายจากแหล่งข้อมูล”
2. **ทะเบียนและรายละเอียด** ใช้ Assets เป็นหน้าต้นแบบของ toolbar/row/detail แล้วใช้กับ Applications, VM และ Database ทดสอบชื่อยาว หลายประเภท หลายหน้า ตัวกรองซ้อน และไปกลับข้ามความสัมพันธ์
3. **VM discovery และ vCenter** แยกเส้นทางผู้ตรวจ discovery กับผู้จัดการ integration ตรวจ draft, review, promote และผล sync ด้วยชุดทดสอบก่อนนำไปใช้
4. **Knowledge Base และ Data Quality** ตรวจอ่านเอกสารจากระเบียน ย้อนกลับ และแก้ปัญหาจากคิว Data Quality โดยตรวจจำนวนก่อนและหลังในชุดทดสอบ
5. **Profile และบริหารระบบ** ตรวจความเข้าใจคำสั่งและข้อผิดพลาดของ role change, reset password, audit filters, และ encrypted export ด้วยบัญชีทดสอบ

ใช้ acceptance ที่ 390, 768, 1024 และ 1440 px รวม keyboard focus, zoom 200%, long content และ contrast ในสองธีม รายงานนี้เป็นข้อเสนอออกแบบและเกณฑ์ตรวจรับสำหรับงานถัดไป


## รายละเอียดจากมือถือและการสลับบทบาท

| สถานะที่เปิดในเบราว์เซอร์ | สิ่งที่สังเกต | ผลต่อแบบเสนอ |
|---|---|---|
| Dashboard 390×844 | Needs Attention เริ่มที่ขอบล่าง หลังการ์ด 5 ใบ | คิวงานควรอยู่เหนือยอดรวม และเห็นงานแรกในจอแรก [ภาพ](evidence/mobile-dashboard.png) |
| Database list 390×844 | ตารางเลื่อนภายในกรอบ คอลัมน์ environment ถูกตัดและ status อยู่นอกพื้นที่ที่เห็นตอนเปิด | ให้แต่ละแถวเห็นชื่อ, environment และสถานะก่อนเปิดข้อมูลรอง [ภาพ](evidence/mobile-databases.png) |
| Register New Database 390×844 | focus เริ่มที่ Purpose / Description ซึ่งเป็น optional และปุ่มบันทึกอยู่นอกจอแรก | เริ่มที่ชื่อฐานข้อมูล จัดฟิลด์เสริมเป็นส่วนพับได้ และใช้ footer ที่เห็นระหว่างเลื่อน [ภาพ](evidence/interaction-database-create.png) |
| Sources 390×844 | Back to VMs และ Sync All แสดงสองจุด และเวลาล่าสุดแสดง ISO timestamp | ให้ action bar อยู่ที่เดียวและแสดงวันเวลาอ่านง่ายพร้อมระบุเขตเวลา [ภาพ](evidence/mobile-virtual-machines-sources.png) |
| Discovery | Admin กด Setup แล้วได้ dialog “Complete VM Setup” ส่วน Viewer กด Details แล้วได้หน้าอ่าน บทบาททั้งสองเริ่มจาก Pending queue | ใช้ภาษาชุดเดียวกัน เช่น Review discovered VM สำหรับการตรวจ และ View discovery สำหรับอ่านอย่างเดียว ระบุในหัวว่าผู้ใช้ทำอะไรต่อได้ [Admin](evidence/interaction-vm-setup.png) · [Viewer](evidence/mobile-vm-discovery.png) |
| vCenter connection detail | เปิดหน้ารายละเอียด source จากทะเบียนได้จริง และเก็บภาพที่โหลดชื่อ development-vcenter แล้ว | เพิ่มคีย์สถานะ last successful sync กับลิงก์รายการ VM ที่กรองตาม source [ภาพ](evidence/desktop-source-manage.png) |
| User Management และ Audit Logs | Editor และ Viewer เปิด URL โดยตรงแล้วกลับ Dashboard ขณะที่ Export ยังอยู่หน้าเดิม | ให้ทั้งสามปลายทางสื่อเหตุจำกัดสิทธิ์อย่างสอดคล้อง ผู้ใช้ควรเข้าใจว่า URL ไปหน้าใดและต้องใช้สิทธิ์อะไร [Users](evidence/viewer-users.png) · [Audit Logs](evidence/viewer-audit-logs.png) · [Export](evidence/viewer-export.png) |
| Asset search ผลว่าง | คำค้นทดสอบแสดง “No assets found” หลังผลโหลดเสร็จ | บอกว่าไม่ตรงคำค้นหรือเงื่อนไข พร้อมคำสั่ง Clear search [ภาพ](evidence/mobile-assets-no-results.png) |
| เส้นทางอ่านเอกสาร | เอกสาร Getting Started เปิดจาก context ใหม่ที่ไม่มี session ได้ | ให้ UI ระบุขอบเขตผู้อ่านก่อนแชร์ ตรวจเอกสารที่มีนโยบายต่างกันในชุดทดสอบถัดไป [ภาพ](evidence/anonymous-doc-route.png) |
| Dialog ที่เปิดตรวจ | Global Search, Add Asset, Create Application, Add vCenter, Add User และ Knowledge Categories เปิดได้ที่ 390 px | ใช้หลัก label, focus, scroll และ action placement เดียวกัน [Search](evidence/interaction-dashboard-search.png) · [Asset](evidence/interaction-asset-create.png) · [Application](evidence/interaction-application-create.png) · [vCenter](evidence/interaction-sources-create.png) · [User](evidence/interaction-user-create.png) · [Categories](evidence/interaction-docs-categories.png) |

## Wireframe ข้อเสนอ

ตัวเลขเป็นตัวอย่างจากข้อมูลทดสอบ ข้อความใน wireframe ใช้ภาษาเดียวกับแอปปัจจุบัน

```text
DESKTOP / DASHBOARD
┌────────────┬──────────────────────────────────────────────────────────────┐
│ Navigation │ IT Asset Overview                Updated 20:43   [Refresh] │
│            ├──────────────────────────────────────────────────────────────┤
│ Overview   │ Needs attention                                              │
│ Inventory  │ 1 VM missing from source                    [Review VMs →]   │
│ Knowledge  │ 9 records need context                   [Review records →] │
│ System     ├──────────────────────────────────────────────────────────────┤
│            │ Applications 1  |  Physical assets 8  |  VMs 1  |  DBs 2    │
│            ├──────────────────────────────────────────────────────────────┤
│            │ Recent activity                             [View activity] │
└────────────┴──────────────────────────────────────────────────────────────┘

MOBILE / DASHBOARD           MOBILE / DATABASES          MOBILE / ADD DATABASE
┌─────────────────────┐      ┌─────────────────────┐     ┌─────────────────────┐
│ ☰  IT Asset Overview│      │ Databases   [+ Add] │     │ Add database    [×] │
│ Updated 20:43    ↻  │      │ [Search databases]  │     │ Name *              │
│ Needs attention     │      │ [Filters] PROD [×]  │     │ [                 ] │
│ 1 VM missing   [→]  │      │ 1 database          │     │ Engine * / Env *    │
│ 9 need context [→]  │      │ Treasury Registry   │     │ Host identity *     │
│ Inventory           │      │ PROD · Active       │     │ ▸ Backup & Ops      │
│ Apps 1  | Assets 8  │      │ Oracle · [Details]  │     │ ▸ Accounts & links  │
│ VMs  1  | DBs    2  │      │                     │     │ [Cancel] [Save DB]  │
└─────────────────────┘      └─────────────────────┘     └─────────────────────┘
```

## ขอบเขตของหลักฐานรอบแรก

ตรวจหน้าตามรายการ `page.tsx` ใน Next.js พร้อมหน้า 404 และสถานะตัวอย่าง ใช้ Chromium กับ stack ทดสอบ HTTPS ในเครื่อง ขนาด 1440×900 และ 390×844 โดยดู UI ตามข้อมูลที่มีจริง ตัวอย่างทะเบียนมี 8 Assets, 1 Application, 2 Databases, 2 Sources และ 1 เอกสาร จึงใช้ประกอบข้อสังเกตเรื่องหน้าตาและลำดับงาน ประสิทธิภาพและการค้นในทะเบียนขนาดใหญ่ยังต้องตรวจเพิ่ม

ในรอบแรก การตรวจ Editor และ Viewer เน้น Dashboard, Assets, หน้าบริหารสามหน้า และ discovery ของ Viewer ตรวจการเปิดฟอร์มและ validation หน้า Login โดยไม่ได้ยืนยันคำสั่งเปลี่ยนข้อมูลจริง เช่น create, edit, archive, promote, sync, reset password หรือ export รวมถึงไม่ได้เปิดเผยค่ารหัสผ่าน การตรวจ dialogs และ error states เป็นแบบเลือกกรณี ข้อเสนอเรื่อง contrast, keyboard ครบทุกทาง, screen reader, reduced motion และขนาด 768/1024 px เป็นเกณฑ์ตรวจรับของแบบรอบถัดไป ส่วน “ไม่พบแนวนอนทั้งหน้า” หมายถึง document width เท่ากับ viewport ในภาพที่เก็บได้ ตารางและตัวกรองบางชุดยังเลื่อนภายในกรอบ

ภาพประกอบเป็นข้อมูลจากระบบทดสอบ ณ วันตรวจ ตัวเลขและสถานะมีโอกาสเปลี่ยนตามชุดข้อมูล ให้ยึดคำอธิบายที่มีลิงก์ภาพเป็นสิ่งที่สังเกตได้ ส่วนโครงหน้าร่างและเกณฑ์ทดสอบเป็นข้อเสนอ



## ผลตรวจเจาะฟอร์มและสถานะย่อย

ส่วนนี้เพิ่มหลักฐานจาก Chromium สี่ขนาดจอและ Playwright บนฐานข้อมูลทดสอบแยก ตัวอย่างเขียนข้อมูลใช้บัญชีและระเบียนทดสอบ ส่วน vCenter ใช้ mock ใน stack แยก โปรดใช้คำว่า **ยืนยันแล้ว** เฉพาะพฤติกรรมที่มีผลสังเกตหรือ assertion รองรับ ลำดับต่อไปนี้เพิ่มต่อจาก UX-01 ถึง UX-15 ในแผนแก้รวม

| รหัส | ผลที่ยืนยันจาก UI | จุดแก้และเกณฑ์ตรวจรับ |
|---|---|---|
| UX-16 · P1 | เปิด Add Asset แล้วกด Cancel ทันที ระบบถาม “You have unsaved changes. Discard them?” เหมือนกรณีพิมพ์ชื่อแล้วกด Cancel [ฟอร์มก่อนแก้ค่า](evidence/forms/390-asset-cancel-pristine.png) · [ฟอร์มที่แก้ค่าแล้ว](evidence/forms/390-asset-cancel-dirty.png) | ตรวจการตั้ง baseline ของฟอร์มหลังโหลด default หรือข้อมูลแก้ไขใน `AssetFormDialog` และ `use-unsaved-changes` เมื่อค่าเดิมครบแล้วให้ปิดได้ทันที เมื่อแก้ค่าจริงให้ยกเลิกคำเตือนแล้วกลับมาที่ข้อมูลเดิมได้ |
| UX-17 · P1 | Reset Password มีข้อความ New Password และ Confirm New Password บนจอ ช่องทั้งสองไม่มี label association หรือ aria label จาก DOM และ axe แจ้งกฎ `label` แม้คำสั่ง reset ผ่านทางคีย์บอร์ดและใช้รหัสใหม่เข้าระบบได้ [Dialog](evidence/forms/390-user-reset-labels.png) · [ผล reset](evidence/forms/390-user-reset-save.png) | ผูก label กับ input ทั้งสองใน Users เพิ่ม autocomplete และเชื่อมข้อผิดพลาดกับช่องยืนยัน ทดสอบด้วย accessible locator และตรวจ accessible names |
| UX-18 · P1 | ที่ 390 และ 1440 px Escape ปิด Add Database, Add Source, VM Setup และ Add User ได้ แต่ focus ไม่คืนปุ่มที่เปิด ส่วน Create Application และ Manage Categories คืน focus ได้ | แก้ตอนปิด dialog ที่เปิดจาก state ในคอมโพเนนต์ต้นทางหรือ primitive ที่ใช้ร่วม วิธีตรวจรับคือเปิดด้วยคีย์บอร์ด กด Escape แล้วตรวจ focus ที่ปุ่มเดิม เมื่อรายการหายหลังบันทึกให้ย้ายไปแถวหรือหัวรายการที่สัมพันธ์กัน |
| UX-19 · P1 | axe พบ contrast ต่ำในสถานะที่ตรวจทั้งสองธีม เช่น badge ที่ Audit Logs โหมดสว่างได้ 2.07:1 และข้อความบนพื้นเขียวใน KB editor ได้ 2.27:1 สำหรับข้อความขนาดที่ต้องการ 4.5:1 [ผล axe](evidence/forms/axe-results.json) | แก้ semantic tokens ของ text/badge/banner ใน `globals.css` และ primitives ร่วม แล้วตรวจคู่สีจากสถานะจริงทั้งสองธีม |
| UX-20 · P1 | axe พบปุ่มหรือ input ไม่มีชื่อที่หน้า New Document, Asset detail และ VM Discovery ในบางสถานะ [ผล axe](evidence/forms/axe-results.json) | ใส่ชื่อที่อธิบายการกระทำให้ปุ่มไอคอนและ editor ให้ครบ ตรวจทั้ง keyboard, accessible name และ focus order ของ toolbar ตามหน้าที่ใช้งานจริง |
| UX-21 · P2 | Application Create แสดง pending และปิดปุ่มระหว่างส่ง เมื่อจำลอง API 500 เห็นข้อความ “Could not create application” และชื่อที่กรอกยังอยู่ ข้อความอยู่ใน toast เมื่อลองส่งอีกครั้งหลังคืน backend ฟอร์มปิดและค้นพบระเบียนใหม่ [ส่งซ้ำสำเร็จ](evidence/forms/390-application-submit-retry.png) · [กำลังส่ง](evidence/forms/390-application-submit-pending.png) · [API ตอบ 500](evidence/forms/390-application-submit-failure.png) | เพิ่มข้อความผิดพลาดที่ยังอ่านได้ใน dialog พร้อมปุ่มลองอีกครั้งหรือใช้ปุ่มเดิม ตรวจว่า retry หลังคืน backend ได้และผลลัพธ์อยู่ในทะเบียน |
| UX-22 · P2 | vCenter Save ยังปิดใช้งานก่อนผ่านเกณฑ์ทดสอบ และกด Test โดยไม่กรอก endpoint ได้ feedback “Endpoint is required for testing” [ภาพ](evidence/forms/390-source-test-empty.png) | แสดงเหตุที่ Save ยังใช้ไม่ได้ใกล้ปุ่ม และย้ายข้อความที่แก้ได้ตรงช่อง Endpoint ให้ผู้ใช้กลับมาแก้โดยไม่ต้องจำ toast |
| UX-23 · P2 | Export แจ้ง “Password confirmation does not match” เมื่อรหัสผ่านไฟล์ไม่ตรงกัน [ภาพ](evidence/forms/390-export-confirm-mismatch.png) | แสดง error ติดช่องยืนยัน และคงรายละเอียดผลการส่งออกไว้บนหน้า พร้อม feedback เมื่อกำลังสร้างไฟล์ |
| UX-24 · P2 | ฟอร์ม Create Album เปิดการเลือกไฟล์หลังกรอกชื่อและอัปโหลดภาพทดสอบได้ ฟอร์ม New Log แสดง empty preview และเรนเดอร์ Markdown ได้ [Album](evidence/forms/390-asset-photo-album-form.png) · [หลังอัปโหลด](evidence/forms/390-asset-photo-album-upload.png) · [Log preview](evidence/forms/390-asset-full-note.png) | ให้ Album Name มี label คงที่ ตรวจว่าเปิดอัลบั้มและรูปได้ด้วยคีย์บอร์ด และใส่ accessible name ให้คำสั่งจัดรูปแบบใน Log |

### หลักฐานตามกลุ่มฟอร์ม

| กลุ่ม | สิ่งที่เปิดและลองใช้เพิ่ม | หลักฐาน |
|---|---|---|
| Assets | เปิดฟอร์มเพิ่ม/แก้ ส่งค่าว่างเห็น “Asset name is required” เปิดตัวเลือก Server/Storage/Switch/Service Processor/Network ตรวจ Cancel ทั้งก่อนและหลังแก้ค่า เปิด New Log และสลับ preview ทดสอบสร้างอัลบั้มจากภาพ fixture | [สร้าง](evidence/forms/390-assets-add-blank-submit.png) · [แก้](evidence/forms/390-asset-edit-open.png) · [ประเภท](evidence/forms/390-asset-type-options.png) |
| Applications | เปิด Create/Edit Application, Add/Edit Environment, Add/Edit Component และ Add Access Point ที่ 390/1440 เปิด dialog แล้วทดสอบ Escape และ focus ตรวจ pending และ API error ใน Create | [แก้แอป](evidence/forms/390-app-edit-open.png) · [เพิ่ม Environment](evidence/forms/390-environment-add-open.png) · [แก้ Environment](evidence/forms/390-environment-edit-open.png) · [เพิ่ม Component](evidence/forms/390-component-add-open.png) · [แก้ Component](evidence/forms/390-component-edit-open.png) · [เพิ่ม Access](evidence/forms/390-access-add-open.png) |
| Databases | เปิด Create/Edit ตรวจ Host identity ทั้งสามแบบและช่องกรอกที่เปลี่ยนตามตัวเลือก ตรวจ Escape และ focus ที่ 390/1440 | [สร้าง](evidence/forms/390-databases-add-open.png) · [แก้](evidence/forms/390-db-edit-open.png) · [Host name](evidence/forms/390-db-host-host-name.png) · [Physical Asset](evidence/forms/390-db-host-physical-asset.png) · [Virtual Machine](evidence/forms/390-db-host-virtual-machine.png) |
| VMs และ Sources | เปิด VM Setup/Edit และ Add/Edit Source ที่ 390/1440 ตรวจ Escape/focus กับข้อความ Test ก่อนกรอก endpoint | [Setup](evidence/forms/390-vm-setup-open.png) · [แก้ VM](evidence/forms/390-vm-edit-open.png) · [เพิ่ม Source](evidence/forms/390-sources-add-open.png) · [แก้ Source](evidence/forms/390-source-edit-open.png) |
| Knowledge Base | เปิด New/Edit และ Manage Categories พิมพ์ชื่อที่หน้าแก้ กด Cancel ได้คำเตือนแล้วเลือกอยู่หน้าฟอร์มเพื่อเก็บงาน | [สร้าง](evidence/forms/390-docs-new.png) · [แก้และปฏิเสธการทิ้ง](evidence/forms/390-doc-dirty-cancel.png) · [หมวดหมู่](evidence/forms/390-category-manage-open.png) |
| Users | เพิ่มบัญชีสำหรับทดสอบ เปลี่ยน Viewer เป็น Editor ลองยืนยันรหัสผ่านไม่ตรงกัน แล้ว reset สำเร็จ ยืนยัน login ด้วยรหัสใหม่ และยืนยัน Delete Account แล้วแถวหายจาก active directory | [เพิ่มบัญชี](evidence/forms/390-user-create-save.png) · [เปลี่ยน Role](evidence/forms/390-user-role-save.png) · [รหัสไม่ตรงกัน](evidence/forms/390-user-reset-mismatch.png) · [ยืนยันลบบัญชี](evidence/forms/390-user-delete-confirm.png) |
| Profile และ Export | เปิดที่ 390/1440 ตรวจปุ่มและช่องกรอก ทดลองกดยืนยันค่าว่าง แล้วทดสอบ Export เมื่อรหัสยืนยันไม่ตรง | [Profile](evidence/forms/390-profile.png) · [Profile password](evidence/forms/390-profile-password-empty.png) · [Export](evidence/forms/390-export.png) |

เปิดหน้ารายการหลักและหน้าผู้ดูแล 12 หน้าเพิ่มที่ขนาด 768 และ 1024 px รวม 24 มุมมอง ค่า document width เท่ากับ viewport ในชุดนี้ การวัดนี้ครอบคลุมหน้าที่เปิดตามตาราง ส่วนการเลื่อนภายในคอมโพเนนต์ต้องดูภาพและทดสอบแยก [Dashboard 768](evidence/forms/768-dashboard.png) · [Dashboard 1024](evidence/forms/1024-dashboard.png)

axe รัน 50 สถานะบน Chromium รวมหน้าและสองธีมตามที่เข้าถึงได้ พบ `color-contrast` ใน 39 สถานะ, `button-name` 7, `aria-input-field-name` 3, `select-name` 2 และ `label` 1 สถานะ ตัวเลขเป็นจำนวนครั้งที่กฎถูกรายงานต่อสถานะ หนึ่งต้นเหตุอาจปรากฏซ้ำในหลายหน้าและทั้งสองธีม



### ผล Playwright ทั้งชุดและการตรวจซ้ำ

รอบหลักใช้ชุดทดสอบเดิมทั้งหมด 46 ไฟล์รวม auth setup บน Chromium และ PostgreSQL ที่คัดลอกไปยัง stack แยก ผลแรก **116 ผ่าน, 4 ไม่ผ่าน, 1 ยังไม่ได้รัน** จาก 121 รายการ ผลตรวจซ้ำด้านล่างครอบคลุมทั้ง 5 รายการนั้น เมื่อนับผลผ่านข้ามรอบ อัตโนมัติทุกกรณีที่อยู่ในชุดมีหลักฐานผ่านอย่างน้อยหนึ่งครั้ง **118 กรณีใช้งานและ 3 ขั้นตอนเตรียมบัญชี** [ผลรายกรณีและสถานะทุกรอบ](evidence/forms/e2e-results.json)

| กรณีที่ติดในรอบแรก | สิ่งที่สังเกต | ผลรอบยืนยัน |
|---|---|---|
| Asset archive/restore พร้อมความสัมพันธ์ | รอบแรกผ่านการ archive/restore และตรวจความสัมพันธ์คงอยู่แล้ว แต่เมนู Archive Asset ถูกถอดจาก DOM ตอนสั่ง archive อีกครั้งเพื่อเก็บข้อมูลทดสอบ [ภาพรอบแรก](evidence/forms/e2e-asset-archive-first-run.png) | รันซ้ำผ่านครบ จัดเป็นเหตุขัดจังหวะที่เกิดครั้งเดียวในรอบตรวจ ยังสรุปต้นเหตุการหลุดของเมนูไม่ได้ |
| KB RelationPicker และ hosted Databases ในทะเบียนขนาดใหญ่ | รอบแรกไม่มี Asset ลำดับ 201 ของชุด T16 สอง spec ตามหาระเบียนเดียวกันไม่พบ และอีกกรณีถูกข้ามตามลำดับ serial [ภาพรอบแรก](evidence/forms/e2e-kb-relation-without-dense-fixture.png) | เตรียม fixture 225 Assets, 225 Databases, 1,025 VM inventory, 1,025 discoveries แล้วรันซ้ำผ่านทั้งการค้นข้ามขอบเขตเดิม การเลือกความสัมพันธ์ใน editor การบันทึกและย้อนกลับ และการเปิดฐานข้อมูลที่เชื่อมกับ host |
| vCenter Source lifecycle | Add Source ไม่ขึ้น “Connection Verified” ในรอบแรกและรอบที่เพิ่ม allowlist เนื่องจาก backend โหมด production ปิด mock ตามที่ออกแบบไว้ [ภาพรอบแรก](evidence/forms/e2e-source-connection-first-run.png) | เปิดเฉพาะโหมด mock สำหรับ stack แยก รันซ้ำผ่าน Test → Save → Edit metadata → sync failure → retry → เปลี่ยน endpoint/ยืนยันใหม่ → archive/restore และตรวจรายการ Audit Log |

ขอบเขตที่ยืนยันเพิ่มเติมด้วยคำสั่งจริงในฐานทดสอบ

- **Assets / Applications / Database** สร้าง แก้ Archive/Restore ตามกรณีที่ชุดทดสอบมี และอ่านค่าหลังบันทึก ทดสอบข้อมูลที่เชื่อมข้ามประเภทและตรวจความสัมพันธ์ที่ยังอยู่หลัง restore
- **VM Discovery** Promote VM จากรายการค้นพบเข้าทะเบียน และติดตามระเบียนที่ข้อมูลยังไม่ครบจาก Data Quality ทดสอบบทบาทที่อ่านได้อย่างเดียวแยกจากผู้แก้ไข
- **Knowledge Base** สร้าง แก้ บันทึก ลบ จัดการหมวดหมู่ เลือกความสัมพันธ์ และลองออกจากงานที่ยังไม่บันทึก รวมถึงการอ่านผ่านลิงก์ภายนอกและเงื่อนไขของ Viewer
- **Users / Profile** สร้างบัญชีทดสอบ เปลี่ยนบทบาท รีเซ็ตรหัสผ่าน และนำออกจากรายการผู้ใช้ สำเร็จ เปลี่ยนรหัสผ่านของตัวเองผ่าน Profile เห็นข้อความ “Password updated successfully” และยืนยันด้วยการเข้าระบบใหม่ [ภาพ Profile หลังบันทึก](evidence/forms/390-profile-password-save.png)
- **Sensitive Export** ทดสอบยืนยันรหัสไม่ตรงกัน การแสดงข้อความเมื่อการเชื่อมต่อขาด การดาวน์โหลดและตรวจว่า workbook เข้ารหัสตามชุด E2E รวมถึงสิทธิ์ Viewer

### ขอบเขตผลที่ยังต้องยืนยัน

ผลผ่านหมายถึงกรณีที่ระบุในชุด E2E และการตรวจแบบ interactive ข้างต้น การรันชุดทั้งหมดแยกจากการยืนยันซ้ำด้วยข้อมูลและการตั้งค่าที่แต่ละกรณีต้องใช้ การตรวจนี้ใช้ Chromium และเครื่องมือ axe ร่วมกับการลองใช้คีย์บอร์ด ยังไม่ได้ให้ผู้ใช้ทดสอบด้วยโปรแกรมอ่านหน้าจอจริงหรือเบราว์เซอร์อื่น และ vCenter ตรวจธุรกรรมของแอปกับตัวตอบจำลอง การเชื่อมต่อกับ vCenter จริงต้องตรวจในสภาพแวดล้อมที่ทีมอนุญาต การไล่ค่าทุกช่วงและทุกลำดับของข้อผิดพลาดแต่ละฟิลด์ยังเป็นงานทดสอบเพิ่มเติม ใช้หัวข้อ 01–25 และ UX-01 ถึง UX-24 เป็นขอบเขตแผนแก้ปัจจุบัน


## ตรวจซ้ำหลังแก้ (2026-11-19)

| Finding | ผลหลังแก้ | หลักฐาน |
|---|---|---|
| UX-16 · Add Asset แล้ว Cancel ทันที | ไม่ขึ้นคำเตือนทิ้งงานที่ยังไม่ได้แก้ | [ภาพฟอร์ม Asset](evidence/forms/390-assets-pristine-form-after-fix.png) |
| UX-20 · ชื่อ editor และคำสั่งไอคอน | KB New/Edit เปิด editor เป็น textbox ชื่อ “Document content”; ปุ่มย้อนกลับ, toolbar Log, album และ Discovery มีชื่อชัดเจน; scan axe ไม่พบ violation ในสถานะเหล่านี้ทั้งสองธีม | [KB New light](evidence/forms/390-doc-new-postfix-light.png) · [Asset Album/Log](evidence/forms/390-asset-album-log-postfix.png) · [VM Discovery](evidence/forms/390-vm-discovery-note-postfix.png) |
| UX-19 · contrast ที่ยังพบในรอบ spot check | นำ opacity ที่ลด contrast ออกจากข้อความ Asset detail และเพิ่มสีข้อความแท็บที่ไม่ active จาก text-foreground/60 เป็น /70; scan axe หลังแก้ไม่พบ violation ใน Assets list/detail, KB New/Edit และ VM Discovery ทั้ง light/dark ที่ 390 px | [Asset Album/Log](evidence/forms/390-asset-album-log-postfix.png) · [KB New dark](evidence/forms/390-doc-new-postfix.png) · [KB New light](evidence/forms/390-doc-new-postfix-light.png) |
| UX-21 · Application API error | Error ยังคงอยู่ใน dialog และข้อมูลชื่อไม่หาย; ที่ 390 px ปุ่ม Create ไม่บังช่อง URL; ไม่มี toast ซ้ำ | [ภาพ API error หลังแก้](evidence/forms/390-application-create-api-error-after-fix.png) |
| UX-22 · vCenter validation/save | endpoint error ผูกกับช่องและย้าย focus; API save error แสดงในฟอร์มและคงค่าที่กรอก; ตัด toast ที่ซ้ำกับ inline error | [Endpoint error](evidence/forms/390-source-endpoint-error-after-fix.png) · [Save error](evidence/forms/390-source-save-failure-after-fix.png) |
| UX-23 · Export / User password mismatch | error แสดงใกล้ช่องยืนยัน และระบุช่องผิดด้วย aria-invalid; scan axe ของสองฟอร์มไม่พบ violation ใน light/dark | [Export](evidence/forms/390-export-mismatch-after-fix.png) · [User reset](evidence/forms/390-user-reset-mismatch-after-fix.png) |

ตรวจเพิ่มด้วย Chromium ที่ 390×844 โดย mock API สำหรับสถานะ error และข้อมูลตัวอย่าง; static checks tsc --noEmit, ESLint เฉพาะไฟล์ที่แก้ และ git diff --check ผ่าน

### ขอบเขตการยืนยันรอบนี้

ผล axe ข้างต้นครอบคลุมเฉพาะหน้ากับสถานะที่ลิงก์ไว้ และใช้ API mock; ไม่ใช่การ rerun ครบ 50 สถานะของรอบแรก ชุด E2E ทั้งหมดไม่ได้รันซ้ำหลัง diff ล่าสุด เพราะ Docker Desktop ยัง pause อยู่ จึงไม่มีการเขียน/ตรวจฐาน PostgreSQL จริง การทดสอบ vCenter ใช้ mock และยังไม่แทนการทดสอบกับ vCenter จริง ไม่มีการทดสอบกับผู้ใช้โปรแกรมอ่านหน้าจอหรือเบราว์เซอร์อื่น

### E2E rerun หลังเปิด Docker (2026-11-19)

รัน `npm run test:e2e -- --workers=1` ครบ 121 รายการบน Chromium โดยใช้ Docker stack แยกและ PostgreSQL ใหม่ พร้อม seed มาตรฐานของโปรเจกต์และ vCenter mock ผลคือ **81 ผ่าน, 39 ล้มเหลว, 1 ไม่ได้รัน** (12.1 นาที). สแตกทดสอบหยุดหลังจบ และ volume ไม่ถูกลบ.

ผลนี้เป็นรอบแยกจากรอบที่ใช้ฐานข้อมูลคัดลอกและ fixture หนาแน่นด้านบน จึงไม่ควรนำตัวเลขไปบวกหรือใช้แทนผลของรอบก่อน รอบใหม่นี้พบอาการหลายกลุ่ม: fixture ที่บาง spec ต้องใช้ไม่มีใน seed มาตรฐาน (เช่น T16 dense Asset, `vm-prod-01`, `app-prod-01`, `Treasury Registry`), locator บางรายการจับข้อความซ้ำ, และ assertion ด้าน feedback, navigation/role access, Dashboard ordering รวมถึง detail/list บางหน้าที่หา record ไม่พบ ล็อกและ screenshot รายเคสอยู่ใน [Playwright HTML report](../../../frontend/playwright-report/index.html) และ `frontend/test-results/`; อาการเหล่านี้เป็นสิ่งที่ log ยืนยัน ยังไม่ได้วิเคราะห์ root cause หรือแก้ไขในรอบนี้.

### E2E หลังแก้รอบแรก (2026-11-20)

รัน Chromium ทั้งชุดด้วย `npm run test:e2e -- --workers=1` บน PostgreSQL ทดสอบแยก หลังเตรียม seed และตรวจข้อมูล T16 ให้ครบ ผลคือ **112 ผ่าน, 9 ไม่ผ่าน** จาก 121 รายการ ใช้เวลา 8.6 นาที เคสที่ยังไม่ผ่านอยู่ใน Application Archive/Restore, การจัดการ Assets, การเปิดข้อมูลข้ามโดเมน, การเปิดฐานข้อมูลจาก VM, Dashboard Retry และ vCenter Sources ผลนี้บันทึกไว้ก่อนการแก้และรันยืนยันรอบถัดไป

รอบถัดมาผ่าน **119 จาก 121 รายการ** ใน 9.3 นาที เหลือ vCenter lifecycle ที่ค้นปุ่มซิงก์ด้วยชื่อเดิม และ VM promotion ที่ต้องคืน fixture `vm-e2e-needs-context` เป็น Pending ก่อนรันซ้ำ เคส promotion เปลี่ยนสถานะของระเบียนนี้เมื่อรันผ่าน รอบยืนยันถัดไปจึงรัน seed บนฐานทดสอบก่อนเริ่ม

หลังคืน fixture และปรับการทดสอบ vCenter ทั้งสองเคสผ่านในรอบถัดมา ตัวรันรายงาน **119 ผ่าน, 2 ไม่ผ่าน** ใน 8.5 นาที เคสที่เหลือพบว่าหัวข้อจาก Application ค้างหลังเปลี่ยนไปหน้า KB หรือ Asset จึงแก้ให้แต่ละหน้าระบุเส้นทางของตัวเองเมื่อลงทะเบียนหัวข้อ และคง assertion บน banner ไว้เพื่อยืนยันพฤติกรรมจริง

หลังแก้ให้หัวข้อเปลี่ยนตามโหมดแก้ไขเอกสาร KB ในหน้าเดิมและกลับเป็นชื่อเอกสารหลังบันทึก ได้ build ใหม่และรัน Chromium ทั้งชุดด้วย RTK บน PostgreSQL ทดสอบแยก ผลยืนยันคือ **121 ผ่าน, 0 ไม่ผ่าน, 0 ข้าม** ใช้เวลา 7.4 นาที การทดสอบ vCenter ใช้ mock [รายงาน Playwright](../../../frontend/playwright-report/index.html)
