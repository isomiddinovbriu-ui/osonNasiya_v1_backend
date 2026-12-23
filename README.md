# OsonNasiya backend

Express, CommonJS, MongoDB va MinIO asosidagi tashkilotlar uchun nasiya savdo API.

## Tashkilotlar va foydalanuvchilar

- `super_admin`: server ishga tushganda mavjudligi tekshiriladi; faqat yo'q bo'lsa yaratiladi. Mavjud ID va parol saqlanadi. Tashkilot va uning yagona boshlig'ini yaratadi, tashkilotni sabab bilan bloklaydi yoki faollashtiradi.
- `org_admin`: o'z tashkilotidagi xodimlar, mijozlar, katalog, to'lovlar va hisobotlarni boshqaradi.
- `employee`: boshliq yaratgan har bir xodimga `product_creator`, `sotuvchi`, `yiguvchi` vakolatlari avtomatik beriladi. Yaratishda va tahrirlashda `role` yoki `roles` yuborish qabul qilinmaydi.

Tashkilotga tegishli collectionlar autentifikatsiyadan olingan `organizationId` bilan cheklanadi. ID, qidiruv, hisobot, agregatsiya va bog'langan yozuvlar ham shu doirada ishlaydi. Mijoz va mahsulot raqamlari umumiy counter orqali butun tizimda yagona; to'lov ilovalari katalogi umumiy xizmat ma'lumoti.

Super admin barcha GET endpointlari orqali barcha tashkilotlarning biznes ma'lumotlarini o'qiydi. Bitta tashkilotni tanlash uchun `X-Organization-Id: <organizationId>` headerini yuboradi; header berilmasa umumiy ma'lumotlar qaytadi. Bu imkoniyat bloklangan tashkilot ma'lumotlarini ko'rish uchun ham ishlaydi. Biznes ma'lumotlarini yaratish, tahrirlash va o'chirish vakolatlari o'zgarmagan; tashkilotlarni `/organizations` orqali boshqaradi. Oddiy xodimlar va boshliqlar o'z tashkiloti doirasida qoladi.

## Ishga tushirish va eski bazani tozalash

Katalog tuzilmasi: **guruh → mahsulot**. Ichki bo‘lim yaratilmaydi. `/products` yaratish va tahrirlashda `categoryId` asosiy guruh IDsi; nom, sarlavha, narxlar, kafolat va rasmlar saqlanadi. `/product-categories` faqat guruhlarni qaytaradi. Mijoz savdosida `groupId` va `productId` yuboriladi, `sectionId` yuborilmaydi.

Server yangi versiyada ishga tushganda eski mahsulotlarni bo‘limidan asosiy guruhiga avtomatik bog‘laydi. Mahsulot IDlari, narxlar, rasmlar va savdo tarixi saqlanadi. Eski bo‘lim yozuvlari tarix uchun bazada qoladi, API ro‘yxatida ko‘rinmaydi. Migratsiya qayta ishga tushirishda takroriy o‘zgarish qilmaydi; noto‘g‘ri guruh yoki tashkilot bog‘lanishi aniqlansa server xatolik bilan to‘xtaydi. Frontend ham bo‘lim tanlashni olib tashlab, mahsulot uchun guruh IDsi yuborishi kerak.

`.env` uchun `.env.example` dagi MongoDB, JWT, MinIO va super admin sozlamalari kerak.

```bash
npm install
npm run check
npm run dev
```

Eski yagona tashkilot modelidan o'tishda API serverni to'xtating:

```bash
npm run reset:organizations
npm run reset:organizations -- --apply
```

Birinchi buyruq faqat ko'rib chiqish uchun sonlarni chiqaradi. `--apply` super admindan boshqa barcha foydalanuvchilarni, tashkilotlar va loyiha ma'lumotlarini, sessiyalarni hamda o'chirilayotgan yozuvlarga bog'langan MinIO rasmlarini o'chiradi. Bu server har ishga tushganda bajarilmaydi. Noma'lum collection topilsa tozalash to'xtaydi. `payment_apps` xizmat katalogi keyingi server ishga tushishida qayta to'ldiriladi.

Eski `seed:demo`, `seed:catalog`, `seed:regions` buyruqlari yangi tashkilot modeliga mos kelmagani uchun npm skriptlaridan olib tashlangan.

## Asosiy endpointlar

### Yangi savdolarda to‘lov savdo oyidan boshlanadi

Bu qoida faqat yangi `POST /customers` orqali yaratiladigan mijozlarga qo‘llanadi. Backend `paymentStartMonth: "sale_month"` ni o‘zi saqlaydi; frontend yangi key yubormaydi. Mavjud mijozlar, jumladan avval yaratilgan `mijoz_3`, keyingi oydan boshlanadigan jadvalini saqlaydi. Eski yozuvlarda bu maydon bo‘lmasa `next_month` deb talqin qilinadi; ular avtomatik ko‘chirilmaydi va taqsimotlari o‘zgarmaydi.

Yangi mijozda birinchi oylik savdo qilingan oyning o‘zida bo‘ladi. Masalan, 2026-yil dekabrda sotilgan 9 oylik mahsulotning oylari 2026-yil dekabr – 2027-yil avgust; 3 600 000 so‘m qarz har oy 400 000 so‘m. Boshlang‘ich to‘lov avvalgidek alohida, oylik jadval `totalPrice - downPayment` bo‘yicha hisoblanadi.

Agar tanlangan `paymentDay` sotuv sanasidan oldin o‘tib ketgan bo‘lsa, birinchi muddat shu oyning oxirgi kuniga qo‘yiladi. Masalan, 28-dekabrda sotilib, `paymentDay: 24` bo‘lsa birinchi muddat 31-dekabr, keyingisi 24-yanvar. 29-dekabrda dekabr uchun pul qabul qilish mumkin, kechikish belgilanmaydi. 31-dekabrdan keyin qoldiq qolsa kechikish boshlanadi. Sotuv sanasi tanlangan kundan oldin yoki aynan o‘sha kun bo‘lsa, birinchi muddat tanlangan kunning o‘zi. Qisqa oylar va kabisa yili hisobga olinadi. Barcha sanalar `Asia/Tashkent` bo‘yicha.

`GET /customers`, `GET /customers/:mijoz_id`, `GET /customers/:mijoz_id/payment-schedule` va sotuvchi savdo ro‘yxati `paymentStartMonth` ni ham qaytaradi (`sale_month` yoki `next_month`). `firstPaymentDate`, `contractEndDate`, oylar qoldig‘i, preview, kechikish, oylik bildirishnomalar, qarzdorlar ro‘yxati va dashboardlar har bir shartnomaning o‘z qoidasiga qarab ishlaydi. Yangi migratsiya yoki eski bazani qayta sanalash kerak emas. Test: `npm run test:payment-calendar`.

### To‘lov oylarini xodim tanlashi

Oddiy `installment` to‘lovda `amount`, `method`, `forMonth` yetarli. `allocationMode` yuborilmasa `selected_month` deb olinadi. Summa tanlangan oyning qoldig‘iga sig‘sa yo‘nalish so‘ralmaydi. Faqat ortiqcha pul bo‘lsa `overflowDirection` tanlanadi. Qo‘lda taqsimlash uchun `allocationMode: "manual"` alohida variant bo‘lib qoladi. Bu oddiy, shaxsiy reja va boshliq rejasi to‘lov API-larining barchasiga tegishli. `{amount, method}` ning o‘zi yetarli emas: oy yoki qo‘lda taqsimot kerak. Boshlang‘ich `downPayment` oylik jadvaldan alohida; unga oy tanlanmaydi.

Frontenddagi asosiy jarayon: oy → summa → taqsimot ko‘rinishi → tasdiqlash. Tasdiqlashdan oldin `POST /customers/:mijoz_id/payments/preview` chaqiriladi. Bu endpoint pul, xabar, audit yoki balans yozmaydi. Oddiy body:

```json
{ "amount": 800000, "forMonth": "2026-03" }
```

Oyga sig‘sa `{canSubmit:true, requiresDirection:false, allocations:[{month:"2026-03",amount:800000}], ...}` qaytadi. Ortiqcha bo‘lsa HTTP 200 bilan `canSubmit:false`, `requiresDirection:true`, `selectedMonthRemaining`, `excessAmount`, `availableDirections` qaytadi. Har yo‘nalishda `direction`, `availableAmount` (tanlangan oy bilan birga shu tomondagi jami qoldiq), `canAllocateWholePayment` bor. Frontend faqat shu holatda oldinga/orqaga tanlovini ko‘rsatadi va tanlangan `overflowDirection` bilan preview-ni qayta oladi. Muvaffaqiyatli preview javobidagi `allocations` xodimga ko‘rsatiladi; u tasdiqlagach asl to‘lov API-siga bir xil oy/summa/yo‘nalish va odatdagi `method` yuboriladi. Backend so‘nggi qoldiqni yana tekshiradi: preview pulni yoki qarzni band qilmaydi.

Preview body-si: `amount` majburiy; oddiy holatda `forMonth`; ortiqchada `overflowDirection`; qo‘lda `allocationMode:"manual"` va `allocations`. Tahrir preview-sida bodyga ixtiyoriy `paymentId` beriladi, faqat o‘z faol oylik to‘lovi yoki boshliq ko‘radi. `method` preview body-siga yuborilmaydi, faqat haqiqiy to‘lovda kerak. Javobning umumiy keylari: `mijoz_id`, `paymentId`, `amount`, `allocationMode`, `forMonth`, `overflowDirection`, `canSubmit`, `requiresDirection`, `allocations`. Yo‘nalish talab etilganda yuqoridagi qo‘shimcha qoldiq/ortiqcha/variant maydonlari ham qaytadi. Jami qarzdan katta summa `409 PAYMENT_AMOUNT_EXCEEDED` bilan rad etiladi.

Haqiqiy to‘lovga ortiqcha summa yo‘nalishsiz yuborilsa, `409 DIRECTION_REQUIRED` va `allocationDetails` (`selectedMonthRemaining`, `excessAmount`, `availableDirections`) qaytadi; pul saqlanmaydi. Yo‘nalishsiz oddiy to‘lovning javobida `overflowDirection:null`. Keyin summa tahrirda oydan oshirilsa, yo‘nalish yana so‘raladi; u o‘zboshimchalik bilan tanlanmaydi.

Avval `GET /customers/:mijoz_id/payment-schedule` bilan jadval olinadi. Javob: `mijoz_id`, `timezone`, `asOfDate`, `excludedPaymentId`, `remainingBalance`, `availableAmount`, `months`. Har oy: `month`, `dueDate`, `scheduledAmount`, `paidAmount`, `remainingAmount`, `status: paid|partial|unpaid`, `isOverdue`. Shartnomadagi barcha oylar, shu jumladan kelajak oylar qaytadi. Tahrir oldidan `?paymentId=<id>` yuborilsa, faqat shu faol to‘lov summasi vaqtincha hisobdan chiqarilib, qayta taqsimlash mumkin bo‘lgan qoldiqlar ko‘rsatiladi; bazaga yozilmaydi. Buni to‘lov egasi yoki boshliq ko‘radi. Boshqa ish rolidagi xodim ham faqat o‘z to‘lovini tahrirlash jadvalini olishi mumkin.

Xodim har oy summasini o‘zi kiritadigan variant:

```json
{
  "amount": 2200000,
  "method": "cash",
  "allocationMode": "manual",
  "allocations": [
    { "month": "2026-02", "amount": 500000 },
    { "month": "2026-03", "amount": 700000 },
    { "month": "2026-04", "amount": 1000000 }
  ]
}
```

Oylar takrorlanmaydi, har summa musbat butun so‘m, yig‘indisi `amount` ga teng va har oyning qoldig‘idan oshmaydi. Shartnomada yo‘q oyga yozib bo‘lmaydi. `manual` bilan `forMonth` yoki `overflowDirection` yuborilmaydi.

Bitta oy va ortiqcha pul yo‘nalishi tanlanadigan variant:

```json
{
  "amount": 2500000,
  "method": "cash",
  "allocationMode": "selected_month",
  "forMonth": "2026-04",
  "overflowDirection": "backward"
}
```

`forward`: tanlangan oy, keyingi oy, undan keyingisi. `backward`: tanlangan oy, bevosita oldingi oy, undan oldingisi. To‘liq yopilgan oylar tashlab o‘tiladi. Tanlangan yo‘nalishda qarz yetmasa `409 DIRECTION_CAPACITY_EXCEEDED`; qarama-qarshi yo‘nalishga o‘tmaydi va pul saqlanmaydi. Bu variantda `allocations` yuborilmaydi. Backend qabul qilingan taqsimotni javobdagi `allocations` da qaytaradi. Qo‘shimcha `allocationMode`, `overflowDirection`, `forMonth` ham to‘lov javobi va auditda saqlanadi.

`PATCH /customers/:mijoz_id/payments/:paymentId` faqat shu to‘lovning summasi/taqsimotini yangilaydi. `manual` yoki eski `legacy` to‘lov summasi o‘zgartirilsa, to‘liq yangi taqsimot so‘raladi. `selected_month` da faqat summa yuborilsa oldingi oy/yo‘nalish o‘sha to‘lov uchun qayta qo‘llanadi. Boshqa to‘lovlarning oylari va summalari siljimaydi. Faqat usul yoki boshqa rekvizitlar tahrirlansa oylarni qayta yuborish shart emas. Bekor qilish faqat bekor qilingan to‘lov qoplagan oylarni qayta ochadi. Narx, muddat yoki boshlang‘ich to‘lov tahriri boshqa saqlangan taqsimotga sig‘masa, amal `409` bilan qaytariladi; boshqa to‘lovlar avtomatik ko‘chirilmaydi.

Xatolar: `ALLOCATION_REQUIRED`, `INVALID_ALLOCATION`, `ALLOCATION_SUM_MISMATCH` — `400`; `INVALID_PAYMENT_MONTH` — `400`; `MONTH_CAPACITY_EXCEEDED`, `DIRECTION_CAPACITY_EXCEEDED`, `PAYMENT_ALLOCATION_CONFLICT`, `PAYMENT_BUSY` — `409`. Xatoda mavjud kompensatsion rollback ishlaydi. Bir mijozning parallel to‘lov/tahrir/bekor qilish/shart o‘zgarishlari qisqa bazaviy lease bilan ajratiladi; band bo‘lsa qayta urinish kerak. Jarayon uzilsa lease 5 daqiqadan so‘ng eskiradi. Bu standalone MongoDB kompensatsiyasi bo‘lib, tranzaksiya yoki jarayon uzilishida to‘liq atomiklik kafolati emas. `Idempotency-Key` bilan takror yuborish tavsiya etiladi.

Eski yozuvlar server ishga tushganda mavjud eski qoida asosida bir marta taqsimlanib, `allocationVersion: 2` bilan saqlanadi. Yangi xodim tanlovlari qayta ishga tushishda o‘zgarmaydi. Bu ichki versiya; frontend yubormaydi. Eski `forMonth` metadata-si xodimning yangi tanlovi sifatida talqin qilinmaydi. Qarzdorlik, mijoz tafsiloti, oylik bildirishnoma va dashboardlar saqlangan oylar bo‘yicha hisoblaydi: kelajak oy to‘lansa oldingi qarz yashirilmaydi. `paidAt` pulning haqiqiy tushum sanasi bo‘lib qoladi. Test: `npm run test:payment-selection`.

### Kunlik reja va avtomatik to'lov biriktirish

Xodim yangi shaxsiy reja ochganda `daily_plan.opened`, yopilgan rejani qayta ochganda `daily_plan.reopened` xabari shu tashkilot boshlig‘iga yaratiladi. Qayta ochishning ikkala yo‘li (`POST /daily-plans` va `POST /daily-plans/:id/reopen`) xabar beradi. Allaqachon ochiq rejani qayta ochishga muvaffaqiyatsiz urinish xabar yaratmaydi. Xodim yopishi yoki avtomatik kun yopilishi ushbu yangi xabar turini yaratmaydi.

Boshliq uchun ro‘yxat: `GET /notifications/daily-plans`. Ixtiyoriy filtrlar: `date` (reja bajariladigan kun, ochilgan kun emas), `regionId`, `ownerId` (reja ochgan xodim), `is_read`, `page` (1), `limit` (20, maksimal 100). Javob `{notifications,total,unreadCount,page,limit}`. `unreadCount` barcha filtrlar bo‘yicha emas, boshliqdagi jami o‘qilmagan reja xabarlari soni. Xabarlar yangisidan tartiblanadi.

Har xabarda `id`, `eventId`, `type`, `planId`, `ownerId`, `regionId`, `regionName`, `date`, `actorId`, `actorName`, `actorRole`, `openedAt`, `createdAt`, `message`, `planUrl`, `recipientRole`, `is_read`, `readAt` bor. `planUrl` — `/daily-plans/<id>`; `date` — reja sanasi; `openedAt`/`createdAt` — shu ochish/qayta ochish vaqti. Kelajak kuniga reja ochish xabari ham darhol yaratiladi. Matn va nomlar hodisa paytidagi holatda saqlanadi; takror ochish oldingi xabarni yoki uning o‘qilganligini o‘zgartirmaydi.

O‘qildi qilish: `PATCH /notifications/daily-plans/:id/read` → `{notification}`, `PATCH /notifications/daily-plans/read-all` → `{markedCount}`. Xabarlar faqat qabul qiluvchi boshliqqa tegishli, xodim va `super_admin` bu shaxsiy ro‘yxatga kira olmaydi. Mavjud reja tafsiloti boshliqning amaldagi vakolatlari bilan ochiladi. Eski rejalar uchun orqaga qarab xabar yaratilmaydi. `daily_plan_notifications` kolleksiyasi va indekslari server ishga tushganda yaratiladi. Test: `npm run test:daily-plan-notifications`.

Reja `tashkilot + xodim + hudud + sana` bo'yicha yuritiladi. Bitta hududga bir kunda bir nechta xodim alohida reja ochadi; bitta xodim bir nechta hududga reja ochishi mumkin. Bir xodimning ayni hudud va sanadagi ikkinchi ochiq rejasi `409` qaytaradi. Yopilgan o'z rejasini shu kuni qayta ochsa, oldingi to'lovlar saqlanadi va `openedAt` yangilanadi.

Mijoz sahifasidan yoki reja sahifasidan to'lov kiritish bir xil ishlaydi. Backend `receivedBy`, mijoz `regionId`, Toshkent sanasi va ochiq reja bo'yicha avtomatik biriktiradi. Xodim boshqa ish roliga o'tsa ham reja egasi o'sha foydalanuvchi bo'lsa mos keladi. Reja ochilishidan oldingi pul va reja yopiq paytdagi pul keyin qayta biriktirilmaydi. Mos reja bo'lmasa, to'lov qabul qilinadi va `dailyPlanId: null` qaytadi. URLda boshqa odamning yoki yopilgan rejaning IDsi berilishi to'lovni unga majburan qo'shmaydi. Boshlang'ich to'lovlar ham shu qoida bo'yicha rejaga kiradi; reja `payments[]` yozuvida `type: initial|installment` qaytadi.

Reja pulning oylarga taqsimlanishini o'zgartirmaydi: martda olingan 2,5 mln fevral, mart va aprel qarzlarini qoplashi mumkin, lekin mart tushumi va reja tushumida to'liq 2,5 mln hisoblanadi. `GET /daily-plans` va `GET /daily-plans/:id` dagi `totalAmount`/`paymentCount` faqat shu rejadagi faol to'lovlar. `GET /dashboard/collections` dagi `allTime`, `month`, `today` ichida `plannedAmount` va `unplannedAmount` qaytadi: ularning yig'indisi `amount`, qo'shimcha tushum emas. Bitta pul yozuvi yaratiladi. Tahrir/bekor qilish avvalgi reja jamini yangilaydi, to'lovni yangi rejaga ko'chirmaydi.

Kun oxiri Asia/Tashkent bo'yicha olinadi. Yangi kunda eski reja mos kelmaydi, hatto tozalash taymeri hali ishlamagan bo'lsa ham. Server har 60 soniyada va ishga tushganda eski ochiq rejalarni bazada yopadi; GET ham muddati o'tgan rejani yopiq ko'rsatadi. Oldingi kunni qayta ochib bo'lmaydi, yangi kun uchun yangi reja kerak. Alohida cron talab qilinmaydi.

Server ishga tushganda eski `regionDateKey` unique indeksini yangi `organizationId + ownerId + regionId + date` indeksi bilan almashtiradi. Eski reja IDlari, to'lov bog'lanishlari va tarixiy summalar qayta yozilmaydi. Tekshirish: `npm run test:daily-plans`.

### To'lov qoidalari

Yangi mijoz yaratishda `paymentDay` majburiy (1–31): masalan, `"paymentDay":25`. Yangi mijozda birinchi ulush savdo oyidan boshlanadi; kun otib ketgan bolsa birinchi muddat oy oxiri. Eski mijozlar oldingi jadvalda qoladi. 29–31-kunlar qisqa oylarda o'sha oyning oxirgi kuniga moslanadi. Eski mijozda bu maydon bo'lmasa, avvalgi savdo sanasining kuni saqlanadi; mavjud ma'lumotlarga yangi kun taxminan yozilmaydi.

Har bir to'lov paidAt sanasida tushum. Oylar allocationMode orqali xodim tanloviga muvofiq qoplanadi. Tahrir/bekor qilish boshqa to'lovlarning saqlangan oylarini o'zgartirmaydi. Tafsilotlar yuqoridagi 'To'lov oylarini xodim tanlashi' bo'limida.

Mijoz javobida `paymentDay`, `firstPaymentDate`, `contractEndDate`, `dueAmount` (bugungacha muddati kelgan to'lanmagan qism), `isOverdue`, `daysOverdue`, `isContractOverdue` qaytadi. Muddat kuni hali kechikish emas; keyingi kundan kechikish belgilanadi. Jarima qo'shilmaydi, jadval avtomatik uzaymaydi. Qarz yopilsa joriy kechikish yo'qoladi, to'lov tarixidagi belgi saqlanadi.

To'lovda `receivedByRole` (asl kiritilgan rol), `updatedByRole`, `updatedBy`, `updatedAt`, `isLate`, `daysLate`, `paidAfterContractEnd`, `contractEndDate`, `timingAtReceipt` qaytadi. `timingAtReceipt` yangi to'lov qabul qilingan paytdagi kechikish va shartnoma oxiri haqidagi o'zgarmas suratdir; tahrir/bekor qilish uni o'zgartirmaydi. Eski yozuvlarda `timingAtReceipt` null; joriy taqsimotdagi kechikish o'qishda hisoblanadi. `isLate` va `daysLate` joriy taqsimotga tegishli, dastlabki belgi uchun `timingAtReceipt` ishlatiladi.

Xodim uchala ish rolidan istalganida faqat o'zi kiritgan faol to'lovni tahrirlay oladi. Boshliq o'z tashkilotidagi barcha faol to'lovlarni tahrirlaydi. `PATCH /customers/:mijoz_id/payments/:paymentId` ga ixtiyoriy `reason` (500 belgigacha) yuboriladi. Auditda tahrir paytidagi rol va oldingi/keyingi qiymatlar saqlanadi; `paidAt` hamda `receivedBy` o'zgarmaydi.

Bekor qilish faqat boshliq va super admin uchun. Super adminning yozish ruxsati faqat to'lovni `/void` orqali bekor qilish va `/payment-void-requests/:id/approve` orqali tasdiqlash bilan cheklangan. Tashkilot to'lov/so'rovdan aniqlanadi; `X-Organization-Id` yuborilsa mos bo'lishi shart. Bekor qilish sababi avvalgidek `reason` yoki tegishli `requestId` orqali olinadi. Yozuv o'chirilmaydi, `voided` bo'ladi va balans/reja tiklanadi. Tekshirish: `npm run test:payments-lifecycle`.

Hududlarning amallar tarixi `GET /regions/audit` orqali olinadi. Bitta hudud uchun `GET /regions/:id/audit` ishlatiladi. Faqat `org_admin` va `super_admin` kira oladi; xodimlar uchun `403`. Boshliq o'z tashkilotini, super admin barcha tashkilotlarni ko'radi yoki `X-Organization-Id` orqali bittasini tanlaydi.

Tarixda muvaffaqiyatli `region.created`, `region.updated`, `region.deleted` amallari yoziladi. Har bir yozuvda `id`, `organizationId`, `entityType: "region"`, `entityId` (hudud IDsi), `action`, `actorId`, `actorName`, `actorRole` (amaldagi rol), `createdAt`, `before` va `after` bor. Yaratishda `before: null`, o'chirishda `after: null`; tahrirlashda oldingi va keyingi qiymatlar qaytadi. Hudud o'chirilsa ham tarixi qoladi. O'zgarmagan qiymat bilan PATCH va rad etilgan amallar tarixga qo'shilmaydi. Avvalgi amallarni qayta tiklash amalga oshirilmaydi; eski hududlar ustidagi keyingi amallar yoziladi.

Filtrlar: `page` (standart 1), `limit` (standart 20, maksimal 100), `action`, `actorId`, `regionId`. Masalan: `GET /regions/audit?action=region.updated&page=1&limit=20`. Javob: `{ "audits": [...], "total": 5, "page": 1, "limit": 20 }`. Tarix yozuvi xato bersa, hududdagi o'zgarish mavjud rollback mexanizmi orqali qaytariladi. Parallel o'zgarishlar bir-birini bosib ketmasligi uchun versiya tekshiriladi; qayta urinish talab qilinsa `409` qaytadi. Tekshirish: `npm run test:region-audit`.

| Amal | Endpoint | Kim bajaradi |
|---|---|---|
| Tashkilot va bitta boshliq yaratish | `POST /organizations` | super_admin |
| Tashkilotlar ro'yxati | `GET /organizations?page=1&limit=20` | super_admin |
| Tashkilot va boshliq | `GET /organizations/:id` | super_admin |
| Tashkilot nomini tahrirlash | `PATCH /organizations/:id` | super_admin |
| Boshliq ismi, telefoni yoki parolini tahrirlash | `PATCH /organizations/:id/owner` | super_admin |
| Bloklash / faollashtirish | `PATCH /organizations/:id/status` | super_admin |
| Xodim yaratish / ro'yxat | `POST /users`, `GET /users` | org_admin |
| Xodimni olish / tahrirlash / o'chirish | `GET/PATCH/DELETE /users/:id` | org_admin |
| Kirish / yangilash / chiqish | `POST /auth/login`, `/auth/refresh`, `/auth/logout` | foydalanuvchi |
| Joriy foydalanuvchi | `GET /auth/me` | foydalanuvchi |
| Ish rolini tanlash/almashtirish | `PATCH /auth/mode` | employee |

Tashkilot yaratish:

```json
{"name":"Tashkilot A","owner":{"name":"Boshliq","phoneNumber":"+998901234567","password":"your-password"}}
```

Tashkilot nomini yangilash: `PATCH /organizations/:id` ga `{"name":"Yangi tashkilot nomi"}` yuboring.

Boshliqni yangilash: `PATCH /organizations/:id/owner` ga `{"name":"Yangi ism","phoneNumber":"+998901234569","password":"new-password"}` yuboring. Maydonlar alohida yoki birga yuboriladi; kamida bittasi kerak. Telefon band bo'lsa `409`, noma'lum maydon yoki noto'g'ri qiymat uchun `400`, mavjud bo'lmagan tashkilot/boshliq uchun `404`, super admindan boshqa foydalanuvchi uchun `403` qaytadi. Telefon yoki parol haqiqatan o'zgarsa faqat boshliqning eski sessiyalari bekor qilinadi; yangi ma'lumotlar bilan qayta kirish kerak. Faqat ism o'zgarsa sessiya saqlanadi. Javoblarda parol va uning xeshi ko'rsatilmaydi.

Xodim yaratish:

```json
{"name":"Ali","phoneNumber":"+998901234568","password":"your-password"}
```

Tashkilotni bloklash: `{"status":"blocked","reason":"Shartnoma to'xtatilgan"}`. Sabab 1-500 belgi. Faollashtirish: `{"status":"active"}`. Bloklash barcha eski sessiyalarni bekor qiladi; qayta faollashtirilgandan keyin ham yangi login talab qilinadi.

## Mijoz amallari haqidagi bildirishnomalar

Mijozlar uchun `GET /notifications/customers?page=1&limit=20&is_read=false`, `PATCH /notifications/customers/:id/read` va `PATCH /notifications/customers/read-all` mavjud. Ro'yxat `notifications`, `total`, `unreadCount`, `page`, `limit` qaytaradi; `is_read` ixtiyoriy, limit 1–100. Read-all faqat shu foydalanuvchining tanlangan rolidagi mijoz xabarlarini o'qilgan qiladi, mahsulot va hudud xabarlariga ta'sir qilmaydi.

`POST /customers` uchun `customer.created`, `PATCH /customers/:mijoz_id` uchun `customer.updated`, `PATCH /customers/:mijoz_id/terms` uchun `customer.terms_updated` yoziladi. O'zgarmagan yoki rad etilgan so'rov xabar yaratmaydi. To'lov amallari bu ro'yxatga kirmaydi. Mijoz so'rovlariga qo'shimcha key talab qilinmaydi.

Xabar tashkilot boshlig'i va barcha faol xodimlarga, jumladan amalni bajargan odamga beriladi. Har bir odamning har bir rolida o'qilgan holat mustaqil. Xabarda `id`, `type`, `customerId` (MongoDB ID), `mijoz_id` (mijoz tafsilotini ochish raqami), `customerName`, `phoneNumber`, `productName`, `regionId`, `totalPrice`, `termMonths`, `changedFields`, `auditId`, `actorId`, `actorName`, `actorRole`, `createdAt`, `recipientRole`, `is_read`, `readAt` bor. `changedFields` faqat o'zgargan maydonlar nomlari; yaratishda `[]`. `GET /customers/{mijoz_id}` orqali mijoz ochiladi; ushbu API uchun odatdagi rol ruxsatlari amal qiladi.

Yangi xodim yaratilganda eski mijoz auditlaridan xabarlar cron ishlatmasdan biriktiriladi. Yangi hodisalar amal paytidagi ma'lumotlarni saqlaydi. Avvalgi auditda to'liq ma'lumotlar saqlanmagan bo'lsa, mijozning mavjud ma'lumotlari ishlatiladi; topilmagan maydonlar `null`. Mavjud foydalanuvchilarning o'qilgan holati o'zgarmaydi. Xabar yozish xato bersa, mijoz amali, audit va qisman yozilgan xabarlar mavjud rollback mexanizmi orqali qaytariladi. Server `customer_notifications` collectioni va indekslarini tayyorlaydi. Tekshirish: `npm run test:customer-notifications`.

## Hudud amallari haqidagi bildirishnomalar

- `GET /notifications/regions?page=1&limit=20&is_read=false` — joriy foydalanuvchi va tanlangan rol uchun ro'yxat, `total`, `unreadCount`, `page`, `limit`. `is_read` yuborilmasa barchasi; limit 1–100.
- `PATCH /notifications/regions/:id/read` — bittasini joriy rolda o'qilgan qilish; takroriy so'rov dastlabki `readAt` ni saqlaydi.
- `PATCH /notifications/regions/read-all` — faqat joriy foydalanuvchining tanlangan rolidagi hudud xabarlarini o'qilgan qilish; `markedCount` qaytadi.

Muvaffaqiyatli `region.created`, `region.updated`, `region.deleted` amallari uchun tashkilot boshlig'i va barcha faol xodimlariga bittadan xabar yoziladi, amalni bajargan xodim ham oladi. Xabarda `id`, `type`, `regionId`, `regionName`, `previousRegionName`, `auditId`, `actorId`, `actorName`, `actorRole`, `createdAt`, `recipientRole`, `is_read`, `readAt` bo'ladi. `previousRegionName` tahrirlashdan oldingi nom; yaratish va o'chirishda `null`. To'liq `before`/`after` faqat yopiq audit APIlarida qoladi. Super admin uchun shaxsiy xabarlar yo'q; u auditni ko'radi.

Har bir odamning har bir roli uchun o'qilgan holat alohida. Mahsulot va hudud xabarlarining hisoblagichlari hamda read-all amallari mustaqil. Rol almashtirilganda yangi token bilan ro'yxat qayta olinadi. Hudud o'chirilganda xabarlar qoladi, hudud tafsiloti esa `404` qaytaradi. Rad etilgan amallar va qiymati o'zgarmagan PATCH yangi xabar yaratmaydi. Hudud create/update/delete so'rovlariga qo'shimcha key kerak emas.

Yangi xodim yaratilganda tashkilotdagi saqlangan hudud auditlaridan tarixiy xabarlar ham cron ishlatmasdan biriktiriladi; barcha rollarda o'qilmagan boshlanadi va asl sana saqlanadi. Audit yozuvi mavjud bo'lmagan eski amallar qayta yaratilmaydi. Xabarni yozish xato bersa, hudud amali, audit va qisman yozilgan xabarlar mavjud rollback mexanizmi orqali qaytariladi. Server `region_notifications` collectioni va indekslarini ishga tushishda tayyorlaydi.

## Mahsulot yaratilgani haqidagi bildirishnomalar

Yangi mahsulot yaratilganda shu tashkilotdagi mavjud xodimlar va boshliq uchun `product.created` bildirishnomasi saqlanadi. Mahsulotni yaratgan foydalanuvchi ham oladi; o'chirilgan xodimlarga yuborilmaydi. Yangi xodim yaratilganda shu tashkilotning oldingi mahsulot bildirishnomalari ham darhol unga biriktiriladi. Cron talab qilinmaydi. Kategoriya yaratish yoki mahsulotni tahrirlash yangi bildirishnoma yaratmaydi.

Tarixiy bildirishnomalar asl mahsulot nomi, yaratuvchisi va yaratilgan vaqtini saqlaydi; o'chirilgan mahsulotning saqlanib qolgan xabari ham yangi xodimga beriladi. Bildirishnoma tizimidan oldingi, katalogda mavjud mahsulot uchun uning saqlangan ma'lumotlaridan xabar yaratiladi. Yangi xodimning barcha rollarida holat o'qilmagan boshlanadi. Mavjud xodimlarning o'qilgan holati o'zgarmaydi. Mahsulot bilan xodim bir paytda yaratilganda ham bir foydalanuvchiga bitta mahsulot xabari saqlanadi. Tarixni biriktirish xato bersa, yangi xodim va unga qisman yozilgan xabarlar rollback qilinadi.

- `GET /notifications/products?page=1&limit=20` — shaxsiy ro'yxat, `total` va `unreadCount`. `is_read=false` faqat o'qilmaganlarni, `is_read=true` o'qilganlarni qaytaradi; limit 1–100. `unreadCount` sahifa va filtrdan qat'i nazar barcha o'qilmaganlar soni.
- `PATCH /notifications/products/:id/read` — bittasini o'qilgan qiladi, `notification.is_read: true` va `readAt` qaytaradi. Takroriy so'rov dastlabki `readAt` ni saqlaydi.
- `PATCH /notifications/products/read-all` — faqat joriy foydalanuvchining tanlangan rolidagi o'qilmaganlarini yangilaydi va `markedCount` qaytaradi.

Har bir foydalanuvchining har bir ish roli uchun o'qilgan holati mustaqil. Ali sotuvchi sifatida o'qisa, Alining yig'uvchi va product_creator rollarida hamda Valining barcha rollarida o'qilmagan qoladi. `is_read`, `readAt`, `unreadCount` va o'qilgan/o'qilmagan filtrlar tokendagi tanlangan rolga tegishli. Javobdagi `recipientRole` shu rolni bildiradi; boshliq uchun `org_admin`. Frontend rol yubormaydi: backend uni autentifikatsiyadan oladi. Rol almashtirilganda frontend ro'yxat va hisoblagichni yangi token bilan qayta olishi kerak. Bildirishnoma `id`si rollar orasida bir xil qoladi; frontend keshi foydalanuvchi va rol bo'yicha ajratiladi. Boshqa foydalanuvchi yoki tashkilot bildirishnomasini o'qildi qilish `404` qaytaradi.

Bildirishnomada mahsulot IDsi, `universalId`, nomi, sarlavhasi, yaratuvchi va vaqt saqlanadi. Mahsulot keyinchalik o'chirilsa ham bildirishnoma tarixi qoladi; mahsulotni ochish APIi `404` qaytarishi mumkin. Mahsulot yaratishdagi bildirishnoma yozuvi xato bersa, mahsulot va qisman yozilgan bildirishnomalar mavjud rollback mexanizmi orqali qaytariladi.

Eski bildirishnomalarda xodim qaysi rolda o'qigani saqlanmagan. Shu sabab ular har bir ish rolida dastlab o'qilmagan hisoblanadi va o'qilgach o'sha rolning holati saqlanadi. Boshliqning avvalgi o'qilgan holati saqlanadi. Bazani ko'chirish yoki bildirishnomalarni qayta yaratish talab qilinmaydi.

## Login va sessiya

Super admin `{"login":"admin","password":"..."}` yuboradi. Boshliq va xodimlar `{"phoneNumber":"+998901234567","password":"..."}` yuboradi. Telefon butun tizim bo'yicha yagona, 9 xonali mahalliy format ham qabul qilinadi va `+998` formatida saqlanadi. Parol kamida 5 belgi, UTF-8 formatida ko'pi bilan 72 bayt; faqat xesh saqlanadi.

Access token 15 daqiqa (`expiresIn: 900`), refresh sessiyasi oxirgi login yoki refreshdan 30 kun amal qiladi. `clientType: "mobile"` standart; mobil ilova refresh tokenni xavfsiz saqlaydi. `clientType: "web"` uchun refresh token `HttpOnly; Secure; SameSite=Strict` cookieda beriladi: HTTPS va `credentials: "include"` kerak. Refresh har safar tokenni almashtiradi; eski token qayta ishlatilmaydi. Chiqishda shu sessiya bekor qilinadi.

Xodim loginida ixtiyoriy `activeMode: "sotuvchi"`, `"yiguvchi"` yoki `"product_creator"` yuboriladi. Token faqat tanlangan rol vakolatlarini beradi. Tanlanmasa `activeMode: null` va `availableModes` qaytadi; ilova rol tanlash ekranini ochadi. Bu token faqat `GET /auth/me` va `PATCH /auth/mode` uchun ishlaydi; ish APIlari `403` va `code: "MODE_REQUIRED"` qaytaradi. `PATCH /auth/mode` ga `{"activeMode":"yiguvchi"}` yuborilganda yangi `token`/`accessToken` qaytadi: ilova uni saqlab, keyingi so'rovlarda ishlatishi kerak. Shu sessiyadagi eski access tokenlar `401` qaytaradi, hatto oldingi rolga qaytilsa ham. Mavjud refresh token/web cookie saqlanadi; refresh tanlangan rolni saqlab yangi token beradi. Boshqa qurilmalardagi sessiyalar mustaqil qoladi.

Telefonni bir oy eslab qolish mobil/web ilovada amalga oshiriladi; backend parolsiz login bermaydi. Ushbu repozitoriy faqat backendni saqlaydi.

Mahsulot rasmlari va avatar URLlari ham Bearer token talab qiladi; frontend ularni autentifikatsiyali so'rov orqali oladi. CORS so'rovdagi Originni qaytaradi va cookie bilan so'rovlarga ruxsat beradi.

## Tekshiruv

```bash
npm run check
npm run test:organizations
```

Yangi integratsion testlar `TEST_MONGODB_URI` yoki `.env` dagi MongoDB serverida alohida `osonnasiya_test_org_<tasodifiy ID>` bazasini yaratadi va testdan so'ng faqat shu bazani o'chiradi. Asosiy bazaga tegmaydi. Mahalliy eski `*.test.js` fayllaridagi yagona rol/login shartnomalari yangi APIga moslashtirilishi kerak; `npm test` ularni ham topadi.

Swagger: `/docs`, OpenAPI: `/openapi.json`.

## Mijozlar, to'lovlar va hisobotlar

Mijozlar ro‘yxati `GET /customers` orqali olinadi (Bearer token kerak). Masalan, `GET /customers?regionId=<id>&name=Ali&hasDebt=true&page=1&limit=20`. `phoneNumber` filtri asosiy va qo‘shimcha telefon raqamlarining ikkalasidan ham qidiradi: `GET /customers?phoneNumber=90123`. Javobda `customers`, `total`, `page`, `limit` qaytadi. Barcha filtrlar, jumladan narx oralig‘i (`totalPriceMin`, `totalPriceMax`), sana (`createdFrom`, `createdTo`) va to‘lov filtrlari Swagger `/docs` sahifasida ko‘rsatilgan.

Yaqin mijozlarni olish uchun `GET /customers/nearby?lat=41.2995&long=69.2401&radiusMeters=1000` yuboring (Bearer token kerak). `radiusMeters` metrda butun son (`1000` = 1 km, `12345` = 12.345 km); javobda `customers` va `total`, har bir mijozda `distanceKm` kilometrda qaytadi. Masofa to‘g‘ri chiziq bo‘yicha hisoblanadi va natijalar eng yaqindan tartiblanadi.

Har bir mijozga `mijoz_id` soni avtomatik beriladi. Mijoz API javoblarida MongoDB `_id` ko‘rsatilmaydi: `GET /customers?mijoz_id=1` bilan ro‘yxatni filtrlang, `GET /customers/1` bilan bitta mijozni oling va `POST /customers/1/payments` orqali to‘lov yozing. `npm run migrate:customer-ids` eski mijozlarni yaratilgan vaqt bo‘yicha raqamlaydi; server ishga tushganda ham shu migratsiya tekshiriladi. Counter saqlangani uchun raqamlar qayta ishlatilmaydi; muvaffaqiyatsiz yaratishdan so‘ng orada bo‘sh raqam qolishi mumkin.

Har bir to‘lovga `paymentId` avtomatik beriladi: `POST /customers/{mijoz_id}/payments` javobida yuqori darajadagi `paymentId` va `payment.paymentId` qaytadi. `POST /customers` ning boshlang‘ich to‘lovi ham `customer.payments[0].paymentId` bilan qaytadi. Eski `id` kaliti moslik uchun saqlangan va `paymentId` bilan bir xil; `GET /customers?paymentId=<id>` filtri ishlaydi.

To‘lov usuli `cash` (naqd), `transfer` (eski o‘tkazma turi), `card` (bank kartasi) yoki `payment_app` (to‘lov ilovasi) bo‘ladi. `GET /payments/options` (Bearer token kerak) ilova tanlovi uchun usullarni va `payment_apps` collectiondagi 48 ta ilovani 5 kategoriyada qaytaradi. `POST /customers` dagi `paymentMethod` ham, `POST /customers/{mijoz_id}/payments` dagi `method` ham shu turlardan foydalanadi. Karta to‘lovi uchun `cardNumber` yuboriladi; baza va API javobida faqat `cardLast4` saqlanadi. Ilova to‘lovi uchun GET javobidagi `provider` kodi yuboriladi (masalan, `click`, `payme`, `paynet`); ro‘yxatda yo‘q ilova uchun `provider: "other"` va `providerName` yuboring. `npm run seed:payment-apps` ro‘yxatni bazaga takrorlamasdan yozadi; server ishga tushganda ham seed yangilanadi. Bu faqat qabul qilingan to‘lovni qayd etadi, provayder orqali avtomatik pul yechmaydi.

`payment_app` to‘lovida `provider` bilan birga pul yuborilgan `cardNumber` ham majburiy: masalan, `{"amount":100000,"method":"payment_app","provider":"click","cardNumber":"8600 1234 1234 5678"}`. Boshlang‘ich to‘lovda ham `paymentMethod: "payment_app"`, `provider` va `cardNumber` birga yuboriladi. To‘liq raqam qaytarilmaydi va saqlanmaydi; javobda `cardLast4: "5678"` bo‘ladi. Eski ilova to‘lovlarida `cardLast4: null` bo‘lishi mumkin.

To‘lovlar alohida `payments` collectionda saqlanadi. Har bir yozuvda `customerId` (MongoDB mijoz IDsi), `mijoz_id`, `type`, `amount`, `method`, `receivedBy` va `paidAt` bor. Mijoz API javobidagi `payments` tarixi shu collectiondan olinadi. Server ishga tushganda eski `customers.payments` yozuvlarini takrorlamasdan ko‘chiradi; kerak bo‘lsa `npm run migrate:payments` buyrug‘ini alohida bajaring. Yangi mijoz va to‘lovlar mijoz balansi bilan ketma-ket yoziladi; xatoda avvalgi yozuvlar qaytariladi.

`termMonths` kelishilgan muddatni bildiradi, ammo to‘lov summasi yoki sanasiga qattiq cheklov qo‘ymaydi. Masalan, 1 200 000 so‘m qarz va 12 oy muddatda birinchi oy 300 000, ikkinchi oy 0, uchinchi oy 50 000 so‘m to‘lash mumkin: faqat haqiqiy to‘lovlar `payments`ga yoziladi va qoldiq 850 000 so‘m bo‘ladi. 12 oydan keyin ham qoldiqni to‘lash mumkin. Har bir kiritilgan summa musbat butun so‘m bo‘lishi va qolgan qarzdan oshmasligi kerak; oxirgi to‘lov istalgancha kichik bo‘lishi mumkin.

Oddiy keyingi tolovda amount, method va forMonth yuboriladi. allocationMode ixtiyoriy; overflowDirection faqat ortiqcha pul bolsa kerak. Qolda taqsimlashda allocationMode: manual va allocations yuboriladi. GET /customers?paymentMonth=2026-04 saqlangan allocations.month boyicha filtrlaydi. Eski forMonth metadata-si yangi tanlov sifatida ishlatilmaydi.

Tolov yozish uchun `POST /customers/{mijoz_id}/payments` ishlatiladi. Backend mos ochiq rejani ozi topadi. Eski `POST /daily-plans/{planId}/customers/{mijoz_id}/payments` ham shu avtomatik qoida bilan ishlaydi; URLdagi ID reja tanlashni majburlamaydi. Bodyga dailyPlanId yuborilmaydi. Ikkala yolda bir xil Idempotency-Key va body bitta tolovni takror yozmaydi.

Mahsulotning `universalId` maydoni `UD-YYMMDDNNN` ko‘rinishida avtomatik beriladi: masalan, `UD-261015001`. Sana Toshkent vaqti bo‘yicha olinadi, tartib raqami har kuni `001`dan boshlanadi; `099`dan keyin `100`, `999`dan keyin `1000` bo‘ladi. U barcha mahsulot GET javoblarida va yaratish/yangilash javoblarida qaytadi; mavjud MongoDB `id` ham saqlanadi. `GET /products/search?search=UD-261015001` bilan qidirish mumkin. `npm run migrate:product-ids` mavjud mahsulotlarni yaratilgan sanasi bo‘yicha raqamlaydi; server ishga tushganda ham tekshiriladi.

Mahsulot yaratishda `warrantyPeriod` majburiy: `1.6` — 1 yil 6 oy. 10 yoki 11 oy uchun `"1.10"` yoki `"1.11"` matnini yuboring. Maydonni `PATCH /products/{id}` orqali yangilash mumkin; eski mahsulotlarda javob qiymati `null` bo‘ladi.

## Sotuvchining mijoz va mahsulot savdolari hisoboti

`GET /reports/my-sales` faqat faol `sotuvchi` rolidagi xodimga o‘zi yaratgan mijoz/savdo yozuvlarini beradi. Sotuvchi tokendan olinadi: `createdBy`, `sellerId`, `organizationId` bilan boshqa odam tanlanmaydi. Pulni keyin boshqa xodim olsa yoki mijoz boshqa xodimga biriktirilsa ham savdo yaratgan sotuvchida qoladi. Boshliqning mavjud `/reports/sales` hisoboti alohida saqlangan.

Misol: `/reports/my-sales?from=2026-12-01&to=2026-12-31&paymentStatus=debt&page=1&limit=20`.

Ixtiyoriy filtrlar: `date=YYYY-MM-DD` yoki `from`/`to` (bitta chegara ham mumkin, ikkala kun ham kiradi); `regionId`; `productId`; `search` (mijoz nomi, telefonlar, sotilgan mahsulot nomi, raqamli `mijoz_id`); `paymentStatus=all|paid|debt`; `page=1`; `limit=20` (maksimal 100). Sana berilmasa barcha davr olinadi. `date` bilan `from`/`to` aralashtirilmaydi. Sana mijoz/savdo yaratilgan vaqt bo‘yicha `Asia/Tashkent` da filtrlanadi. Eng yangi savdo birinchi.

Javob: `{scope:"me", sellerId, timezone, asOf, date, from, to, regionId, productId, search, paymentStatus, total, page, limit, summary, sales}`. `summary` barcha filtrlangan yozuvlar bo‘yicha hisoblanadi: `salesCount`, `soldAmount`, `downPaymentAmount`, `totalPaidAmount`, `remainingAmount`, `fullyPaidCount`, `debtorCount`. `totalPaidAmount` boshlang‘ich to‘lovni ham o‘z ichiga oladi; `downPaymentAmount` unga qayta qo‘shilmaydi. Bu tanlangan davr savdolarining joriy to‘langan summasi, sotuvchining aynan o‘sha davrda olgan naqd tushumi emas. `asOf` javob hisoblangan vaqt, tarixiy balans tanlash filtri emas.

`sales` ichidagi har yozuv: `customerId`, `mijoz_id`, `customerName`, `phoneNumber`, `addPhoneNumber`, `address`, `regionId`, `regionName`, `productId`, `productName`, `productUniversalId`, `groupId`, `sectionId`, `totalPrice`, `downPayment`, `totalPaid`, `remainingBalance`, `termMonths`, `paymentDay`, `firstPaymentDate`, `contractEndDate`, `paymentStatus`, `description`, `createdBy`, `createdAt`, `saleDate`. Mahsulot nomi savdoda saqlangan nomdan, `productUniversalId` esa mavjud katalogdan olinadi; katalog yozuvi yo‘q bo‘lsa `null`, savdo ro‘yxatdan yo‘qolmaydi. Hudud nomi joriy hududdan olinadi. `createdAt` aniq vaqt, `saleDate` Toshkentdagi kun. To‘lov tahrir/bekor qilishlari `totalPaid` va `remainingBalance` da aks etadi. To‘lovlar tarixi ushbu ro‘yxatda takrorlanmaydi.

Har qator bitta mijozga mahsulot sotish yozuvini bildiradi; bir mahsulot turidan bir nechta mijozga sotilsa alohida qatorlar qaytadi. Telefon bo‘yicha odamlar yoki mahsulot turlari guruhlanmaydi. Test: `npm run test:seller-sales`. Sotuvchi va sana bo‘yicha indeks server ishga tushganda yaratiladi.

## Hudud bo‘yicha to‘lov bildirishnomalari

Har bir yangi haqiqiy to‘lov (boshlang‘ich, oddiy, shaxsiy reja yoki boshliq rejasi orqali) tashkilot boshlig‘iga `payment.received` xabarini yaratadi. Bir to‘lov uchun bitta xabar; `Idempotency-Key` bilan qayta yuborish takrorlamaydi. Xabar yozilishi muvaffaqiyatsiz bo‘lsa, to‘lov/mijoz o‘zgarishlari mavjud kompensatsion rollback orqali qaytariladi. Xodimlar ushbu boshliq xabarlarini ko‘rmaydi.

Ikki GET API:

| API | Vazifasi va filtrlar |
| --- | --- |
| `GET /notifications/payments` | Boshliqning xabarlari. Ixtiyoriy `regionId`, `date=YYYY-MM-DD`, `is_read=true/false`, `page=1`, `limit=20` (maksimal 100) |
| `GET /notifications/payments/:regionId/payments` | Hudud to‘lovlari. Ixtiyoriy `date=YYYY-MM-DD` (berilmasa bugun), `page`, `limit` |

Bildirishnoma javobi `{notifications, total, unreadCount, page, limit}`. Har xabarda `id`, `type`, `paymentId`, `regionId`, `regionName`, `date`, `customerId`, `mijoz_id`, `customerName`, `amount`, `method`, `paymentType`, `actorId`, `actorName`, `actorRole`, `createdAt`, `assignmentId`, `assignmentContextId`, `assignmentWarning`, `paymentsUrl`, `recipientRole`, `is_read`, `readAt` bor. `paymentsUrl` masalan `/notifications/payments/<regionId>/payments?date=2026-12-22`; frontend shu manzilni ochadi. `total` filtrlangan son, `unreadCount` boshliqdagi barcha o‘qilmagan to‘lov xabarlari soni.

Ro‘yxat javobi `{regionId, regionName, date, timezone, total, totalAmount, page, limit, payments}`. `totalAmount` sahifadagi emas, tanlangan hudud va kundagi barcha bekor qilinmagan to‘lovlar yig‘indisi. Har to‘lovda `paymentId`, `customerId`, `mijoz_id`, `customerName`, `amount`, `method`, `type`, `paidAt`, `receivedBy`, `receivedByName`, `receivedByRole`, `status`, `assignmentId`, `dailyPlanId`, `assignmentContextId`, `assignmentWarning` qaytadi. Sana `paidAt` bo‘yicha, `Asia/Tashkent` kun chegaralarida filtrlanadi; qarz qaysi oyga taqsimlanganiga bog‘liq emas. Bekor qilingan to‘lovlar kirmaydi, tahrirlangan summalar joriy qiymatida qaytadi. Boshliq faqat tashkilotini, `super_admin` hudud to‘lovlari ro‘yxatini o‘qiydi; shaxsiy bildirishnomalar faqat boshliq uchun.

O‘qilganlik: `PATCH /notifications/payments/:id/read` → `{notification}`, `PATCH /notifications/payments/read-all` → `{markedCount}`; body `{}`. Boshqa boshliq xabariga kirish mumkin emas. Ro‘yxatni ochish avtomatik o‘qildi qilmaydi.

Bildirishnoma to‘lov qabul qilingan paytdagi tarixiy ma’lumotni saqlaydi; keyingi tahrir/bekor qilish eski xabar summasini o‘zgartirmaydi. Jonli summalar uchun ikkinchi API ishlatiladi. Oldingi to‘lovlar ro‘yxatda mavjud, ammo eski to‘lovlar uchun yangi xabarlar ortga qarab yaratilmaydi. Yangi to‘lovlarda `payments.regionId` qabul paytidagi hududni saqlaydi; eski yozuvlarda hudud mijozdan olinadi. `payment_notifications` kolleksiyasi va indekslar server ishga tushganda yaratiladi. Test: `npm run test:payment-notifications`.

## Boshliq belgilaydigan rejalar

Bu rejalar xodimning shaxsiy `/daily-plans` rejalaridan alohida. Boshliq bir hududga bir yoki bir nechta xodimni istalgan kelajak sanalariga yuboradi. Sana va vaqt chegaralari `Asia/Tashkent` bo‘yicha hisoblanadi. Hozircha avtomatik tavsiya algoritmi qo‘shilmagan.

| Amal | API | Body yoki filtr |
| --- | --- | --- |
| Rejalar yaratish | `POST /assignments` | `regionId`, `employeeIds`, `dates` yoki `startDate` + `endDate`; ixtiyoriy `weekdays`, `title`, `note` |
| Ro‘yxat | `GET /assignments` | `from`, `to`, `regionId`, `employeeId`, `page`, `limit` |
| Tafsilot | `GET /assignments/:id` | Body yo‘q |
| Tahrirlash/yordamchi qo‘shish | `PATCH /assignments/:id` | `date`, `regionId`, `addEmployeeIds`, `title`, `note` |
| Xodim boshlashi | `POST /assignments/:id/start` | `{}` |
| Xodim yakunlash belgisi | `POST /assignments/:id/finish` | `{}` |
| Boshliq yopishi | `POST /assignments/:id/close` | `{}` |
| Tarix | `GET /assignments/:id/events` | `page`, `limit` |
| Shu rejadan to‘lov | `POST /assignments/:assignmentId/customers/:mijoz_id/payments` | Oddiy to‘lov body-si |

Yaratish/tahrirlash/yopish faqat tashkilot boshlig‘i uchun. Xodim o‘ziga biriktirilgan rejalarni ko‘radi va o‘z holatini boshqaradi; boshliq tashkilotidagi barcha ishtirokchilarning natijalarini ko‘radi. `super_admin` rejalarni faqat o‘qiydi. Xodimga boshqa ishtirokchining to‘lov/mijoz tafsilotlari berilmaydi.

Masalan, `POST /assignments`:

```json
{
  "regionId": "<hudud ObjectId>",
  "employeeIds": ["<Ali ObjectId>", "<Vali ObjectId>"],
  "startDate": "2027-01-04",
  "endDate": "2027-01-31",
  "weekdays": [1, 3, 5],
  "title": "Chilonzor mijozlari",
  "note": "Qarzdor mijozlardan to‘lov olish"
}
```

`weekdays`: dushanba 1, yakshanba 7; berilmasa oraliqdagi barcha kunlar. Alohida sanalar uchun `dates: ["2027-01-04", "2027-01-09"]` yuboriladi, oraliq bilan aralashtirilmaydi. Bir so‘rovda 366 kungacha va 100 tagacha xodim. Har sana alohida reja, umumiy `batchId` bilan yaratiladi. Javob: `batchId`, `count`, `assignments`.

Rejada `status`, `revision`, `participants`, `totalAmount`, `paymentCount`, yaratilgan/yopilgan vaqt va bajaruvchi ID-lari qaytadi. Har ishtirokchida `employeeId`, `assignedAt`, `startedAt`, `finishedAt`, `status`, `amount`, `paymentCount` bor. Yordamchi `addEmployeeIds` bilan qo‘shiladi; avvalgi xodim va uning natijalari saqlanadi. Kimdir boshlagach hudud/sana o‘zgarmaydi. Boshlash/yakunlash jismoniy manzilga borilganini GPS orqali tasdiqlamaydi.

Xodim reja sanasida o‘zi `start` bosadi. `finish` faqat yakunlash belgisidir: undan keyingi mos to‘lovlar ham shu kun oxirigacha rejaga kiradi. Boshliq `close` bossa `closed_by_admin`; kun oxirida `closed_by_day_end`. Boshlamagan xodim `not_started`, boshlagan lekin yakunlamagan xodim `started_not_finished` bo‘ladi. Kun oxiri serverdagi daqiqalik tekshiruv va API murojaatlarida hisoblanadi; alohida cron kerak emas. Server qayta ishga tushganda o‘tgan kunlar ham yopiladi.

Oddiy mijoz to‘lovida bitta mos boshlangan reja avtomatik topiladi. Bir nechta bo‘lsa `409`, `code: "ASSIGNMENT_SELECTION_REQUIRED"` va `assignments` variantlari qaytadi. Keyingi so‘rovda ixtiyoriy `assignmentId` yuboriladi yoki reja to‘lov API-si ishlatiladi. `POST /customers` boshlang‘ich to‘loviga ham shu qoida tegishli. Bir to‘lov ham shaxsiy reja, ham boshliq rejasi bilan bog‘lanishi mumkin; umumiy tushumda bir marta hisoblanadi. O‘zgartirilgan/bekor qilingan to‘lovlar reja summasida ham aks etadi.

Boshliq yopgan reja sahifasidan to‘lov qabul qilinsa pul oddiy tushum bo‘ladi: `assignmentId: null`, `assignmentContextId`, `assignmentWarning: "closed_by_admin"`, `assignmentClosure` qaytadi. Reja va shaxsiy reja summasiga qo‘shilmaydi. `assignment.closed_payment_received` tarixi haqiqiy `paymentId`, summa, mijoz, yopgan boshliq va izoh bilan saqlanadi; xodim va boshliqqa xabar boradi. Yangi moliyaviy nusxa yaratilmaydi. `Idempotency-Key` bilan qayta urinish to‘lov va xabarni takrorlamaydi.

Bildirishnomalar: `GET /notifications/assignments?page=1&limit=20&is_read=false`, `PATCH /notifications/assignments/:id/read`, `PATCH /notifications/assignments/read-all`. O‘qilganlik har xodim va faol rol uchun alohida. Biriktirish, o‘zgarish, yopilish, boshlash/yakunlash va boshlanmagan xodimlar haqida tegishli xodim/boshliqqa xabar beriladi. Yangi xodimga unga biriktirilmagan eski rejalar yuborilmaydi.

Yangi kolleksiyalar: `assignments`, `assignment_events`, `assignment_notifications`; indekslar server ishga tushganda yaratiladi. Tekshiruv: `npm run test:assignments`. Yozuvlar mavjud loyihadagi kompensatsion rollback orqali qaytariladi; jarayon uzilishi yoki bir vaqtdagi murakkab o‘zgarishlar uchun MongoDB tranzaksiyasi kafolati yo‘q.

## Mijoz ma'lumotlarini tuzatish

`PATCH /customers/{mijoz_id}` mijozning `name`, `phoneNumber`, `addPhoneNumber`, `address`, `lat` va `long` maydonlarini tuzatadi. Koordinatalar doim birga yuboriladi; qo'shimcha telefon yoki manzilni `null` bilan tozalash mumkin. `assignedTo` maydoniga mavjud sotuvchi/yig'uvchi ID sini faqat `org_admin` biriktiradi yoki `null` bilan olib tashlaydi. `GET /customers?assignedTo=<userId>` biriktirilgan mijozlarni topadi. Masalan: `{"phoneNumber":"+998901234567","address":"Toshkent, Yunusobod"}`. Haqiqiy o'zgarishlar `customer.updated` audit yozuvida har bir o'zgargan maydonning oldingi va yangi qiymati bilan saqlanadi. Bir xil qiymatni yuborish yangi audit yaratmaydi (`audit: null`).

Savdo narxi va muddati faqat `org_admin` tomonidan alohida `PATCH /customers/{mijoz_id}/terms` orqali, sabab bilan tuzatiladi: `{"totalPrice":3200000,"termMonths":12,"reason":"Shartnomadagi narx xatosi"}`. Yangi narx jami to'langan summadan va mahsulotning eng past sotilish narxidan kam bo'lmasligi kerak; qoldiq `totalPrice - totalPaid` bo'ladi. `customer.terms_updated` auditida eski/yangi narx, muddat va qoldiq saqlanadi. Ikkala endpointda mijoz yangilanishi va audit ketma-ket yoziladi; xatoda mijoz o‘zgarishi qaytariladi. Eski mijozlarning `address` va `assignedTo` maydonlari javobda `null` qaytadi.

## Aloqa va to'lov va'dalari

`POST /customers/{mijoz_id}/contacts` aloqa qaydini yaratadi. `outcome` `reached` (gaplashildi) yoki `no_answer` (javob bermadi) bo'ladi; `note` va `nextContactDate` (`YYYY-MM-DD`) ixtiyoriy. Masalan: `{"outcome":"no_answer","note":"Telefon ko'tarmadi","nextContactDate":"2026-10-22"}`. To'lov va'dasi uchun `outcome: "reached"`, `promisedDate` va musbat butun so'mdagi `promisedAmount` birga yuboriladi: `{"outcome":"reached","promisedDate":"2026-10-25","promisedAmount":200000,"nextContactDate":"2026-10-26"}`. Va'da summasi joriy qoldiqdan oshmaydi; oldingi va'da `pending` bo'lsa yangi va'da qabul qilinmaydi. Aloqa vaqti va xodim server tomonidan yoziladi, tarixdagi qaydlar o'zgartirilmaydi.

`GET /customers/{mijoz_id}/contacts?page=1&limit=20` aloqa tarixini beradi. Va'da holati har safar haqiqiy to'lovlardan hisoblanadi: va'da qaydidan keyin va'da sanasining Toshkent kuni oxirigacha olingan faol `installment` to'lovlari `promisedAmount`ga yetsa `fulfilled`, muddat o'tib yetmasa `broken`, aks holda `pending`. Bekor qilingan yoki muddatdan keyingi to'lovlar eski va'dani bajarmaydi. `paidTowardPromise` hisobga olingan summani ko'rsatadi.

`GET /contacts/follow-ups?through=2026-10-22` sanasigacha bajarilishi kerak bo'lgan aloqalarni ko'rsatadi; sana berilmasa bugun olinadi. Har mijozning eng oxirgi aloqa qaydidagi `nextContactDate` ishlatiladi, yangi aloqa eski vazifani yopadi. `GET /contacts/broken-promises` muddati o'tgan bajarilmagan va'dalarni beradi. Ikkala ro'yxat `page`, `limit` va ixtiyoriy `assignedTo=<userId>` filtrini qabul qiladi; javobda mijozning ismi, telefoni, manzili va mas'ul xodim IDsi ham bor.

## Undiruvchilarning ish ro'yxati

`GET /collections/worklist?bucket=today_due&page=1&limit=20` bugun muddati kelgan, hali to'liq yopilmagan ulushli mijozlarni qaytaradi. `bucket` qiymatlari: `today_due`, `overdue_1_7`, `overdue_8_30`, `overdue_31_plus`, `never_paid`. Oxirgisi muddati kelgan, ammo boshlang'ich to'lovdan keyin hech narsa to'lamagan mijozlar bo'lib, boshqa ro'yxatlar bilan kesishishi mumkin. `dueDate` eng eski yopilmagan oylik ulush sanasi, `daysOverdue` o'tgan kunlar soni, `dueAmount` bugungacha hisoblangan to'lanmagan summa. Muddat savdo sanasidan boshlab har oy hisoblanadi; oy oxiridagi sana keyingi oyning oxirgi kuniga moslanadi. Qoldiqlar xodim tanlagan oylar boyicha olinadi, penya qo'shilmaydi.

`yiguvchi` faqat `assignedTo` orqali o'ziga biriktirilgan mijozlarni ko'radi. `org_admin` barcha mijozlarni ko'radi yoki `assignedTo=<userId>` bilan filtrlaydi. Ro'yxat joriy Toshkent sanasiga hisoblanadi; tarixiy balans suratlari saqlanmagani uchun tarixiy `asOf` filtri yo'q. Mijozga mas'ul xodimni `PATCH /customers/{mijoz_id}` orqali `org_admin` biriktiradi.

## Audit va noto'g'ri to'lovni bekor qilish

Yangi mijoz va to'lovlar yaratilganda `audit_logs` collectionga kim, qachon, qaysi yozuvni yaratgani yoziladi. To'lovni bekor qilish ham auditga oldingi va keyingi to'lov holati hamda balans bilan yoziladi. Audit, balans va to‘lov yozuvi ketma-ket saqlanadi; xatoda qo‘lda rollback bajariladi. Eski amallar uchun tarix avtomatik tiklanmaydi.

Faqat `org_admin` `POST /customers/{mijoz_id}/payments/{paymentId}/void` so'roviga `{"reason":"Kassa qaydida xato"}` yuborib to'lovni bekor qiladi. Sabab 1–500 belgidan iborat bo'lishi kerak. To'lov o'chirilmaydi: `status: "voided"`, `voidedAt`, `voidedBy` va `voidReason` bilan tarixda qoladi. Balansdan ushbu summa ayriladi va qarzga qaytariladi; boshlang'ich to'lov bekor qilinsa `downPayment` ham kamayadi. Bir to'lovni qayta bekor qilish `409` qaytaradi. Eski, bekor qilinmagan to'lovlar javobida `status: "active"` bo'ladi. To'lov bo'yicha mijoz qidirish filtrlari bekor qilingan to'lovlarni hisobga olmaydi.

`GET /customers/{mijoz_id}/audit?page=1&limit=20` faqat `org_admin`ga mijozning audit tarixini yangi yozuvdan boshlab qaytaradi. Har bir yozuvda `action`, `entityType`, `entityId`, `actorId`, `actorRole`, `createdAt`, `reason`, `before` va `after` bor. Barcha endpointlar `/docs` da ham hujjatlashtirilgan.

## Hisobotlar va CSV eksport

Hisobotlarni faqat `org_admin` Bearer token bilan oladi. `from` va `to` sanalari `YYYY-MM-DD` formatida, Toshkent vaqti bo'yicha ikkala cheti ham kiritilgan oralig'ini bildiradi. Berilmasa bugungi kun olinadi. Eng uzun oralig' 3660 kun. `format=csv` qo'shilsa UTF-8 CSV fayl yuklanadi; odatiy javob JSON. CSVda formulaga o'xshash nomlar xavfsiz matn ko'rinishida chiqariladi.

- `GET /reports/revenue?from=2026-10-01&to=2026-10-31&groupBy=day` - tushum va to'lovlar soni kunlar kesimida. `groupBy=month` oylar kesimini beradi. Tushum haqiqiy `paidAt` sanasi bo'yicha olinadi; bekor qilingan to'lovlar hisoblanmaydi. JSONda `rows` va `total` qaytadi.
- `GET /reports/sales?from=2026-10-01&to=2026-10-31&groupBy=region` - hududlar bo'yicha savdo soni va summasi. `groupBy=staff` sotuvni mijozni yaratgan xodim bo'yicha guruhlaydi. Savdo sanasi mijozning `createdAt` maydoni, summa `totalPrice`; keyingi to'lovlar savdo summasini o'zgartirmaydi.
- `GET /reports/debt` - joriy umumiy qarz (`totalDebt`), muddati o'tgan oyliklarning qoplanmagan qismi (`overdueDebt`) va tegishli mijozlar soni. Tarixiy `asOf` qabul qilinmaydi, chunki o'tmishdagi balans suratlari saqlanmagan. Eski yoki nomuvofiq yozuvlar `unclassifiedDebt` va `unclassifiedCustomers`da ko'rsatiladi.
`GET /reports/monthly-underpaid?month=2026-10` shu oy ulushi hali yopilmagan mijozlarni qaytaradi. `paidAmount` shu oy qarziga taqsimlangan summa, shu oy tushumi emas. Qoldiq saqlangan oy taqsimotidan olinadi. Penya yoq.

Kechikkan qarz: `(totalPrice - downPayment)` `termMonths` ulushga taqsimlanadi. Birinchi muddat shartnomadagi paymentStartMonth boyicha: yangida savdo oyi (kun otgan bolsa oy oxiri), eskida keyingi oy. Qisqa oylarda oyning oxirgi kuni. Keyinroq tolash jadvalni uzaytirmaydi. Faol tolovlar xodim tanlagan oylarni yopadi; boshqa oy qarzi saqlanadi. CSV tegishli endpointdagi format=csv orqali olinadi.

## Takroriy to'lovdan himoya

Mobil ilova `POST /customers/{mijoz_id}/payments` ga har bir **yangi** to'lov uchun yangi `Idempotency-Key` header yuboradi (masalan, UUID). Tarmoq xatosi sabab qayta urinishda aynan shu kalitni, mijoz ID sini va bir xil JSON mazmunini yuboradi. Kalit 8–128 belgili bo'lishi, faqat harf, raqam, `.`, `_`, `-`, `:` ishlatishi kerak. Header ixtiyoriy bo'lib, eski ilovalar ishlashda davom etadi; himoya faqat kalit yuborilgan so'rovlarga tatbiq etiladi.

Bir xodim bir xil kalit va so'rovni qayta yuborsa server avvalgi `201` javobni qaytaradi (`Idempotency-Replayed: true` header) va yangi to'lov, audit yoki balans o'zgarishi yaratmaydi. Xuddi shu xodim kalitni boshqa mijoz yoki boshqa JSON mazmuni uchun ishlatsa `409` qaytadi. Kalit xodim ID si bo'yicha ajratiladi va vaqt o'tishi bilan qayta ishlatilmaydi. Takroriy javob birinchi urinishdagi balans suratini qaytaradi; joriy balans uchun `GET /customers/{mijoz_id}` chaqiring. Server `payment_requests` collectionda kalit, so'rovning maxfiy kalit bilan hisoblangan xeshi va birinchi javobni saqlaydi; to'liq karta raqami saqlanmaydi. Yozuv to‘lov, balans va audit bilan ketma-ket saqlanadi.

### Standalone MongoDB va rollback

API yozuvlari xatoda kompensatsion amallar bilan qaytariladi. Bu MongoDB tranzaksiyasi bilan bir xil kafolat bermaydi: process to‘xtashi, tarmoqdagi noaniq natija yoki parallel so‘rov paytida yozuvlar orasida nomuvofiqlik qolishi mumkin. Ishlab chiqarishda logdagi `Rollback xatoligi` ni kuzating va mijoz balansi, `payments`, `daily_plans`, `audit_logs` hamda `payment_requests` yozuvlarini tekshiring.
