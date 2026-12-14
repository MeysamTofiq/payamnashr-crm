# پیغامنشر | Payamnashr CRM

**نسخهٔ ۰٫۱٫۰ در حال توسعه است | 0.1.0 · Work in progress**

**[تور تصویری پنج صفحه با داده‌های ساختگی | Explore five CRM screens with sample data](https://meysamtofiq.github.io/MeysamTofiq/crm.html)**

پیغامنشر یک CRM فارسی و راست‌به‌چپ است. مدیر می‌تواند ماژول و فرم بسازد، دسترسی تیم‌ها را تنظیم کند و برای داده‌های واردشده از Excel و CSV گزارش و داشبورد بسازد. کاربران می‌توانند برای پرونده‌ها یادداشت و پیوست ثبت کنند و تغییرات را دنبال کنند. موتور فرایند، تحلیل SLA و اتصال مالی هنوز تکمیل نشده‌اند.

Payamnashr is a Persian, right-to-left CRM built with Next.js, TypeScript and MongoDB. Teams can define modules and forms, manage access, import CSV and XLSX records, and build reports and dashboards. Records support threaded notes, attachments and conversion rules. Workflow automation, SLA analysis and financial integration are still under development.

This standalone rewrite used [YetiForce CRM](https://github.com/YetiForceCompany/YetiForceCRM) as a reference. It runs without PHP.

## تصاویر برنامه | Screenshots

این تصاویر از اجرای آزمایشی با داده‌های ساختگی گرفته شده‌اند. برای دیدن هر صفحه، عنوانش را باز کنید.

These screenshots show the development build with synthetic data. Expand a section to see more.

![داشبورد گزارش‌ها و نمودارها | Reports and charts](docs/screenshots/dashboard.png)

<details>
<summary>مدیریت فرم‌ها و فیلدها | Form builder</summary>

![تنظیم فرم و فیلدها | Form and field settings](docs/screenshots/form-builder.png)

</details>

<details>
<summary>پروندهٔ مشتری و یادداشت‌ها | Customer record and notes</summary>

![یادداشت‌های پرونده | Record notes](docs/screenshots/notes.png)

</details>

<details>
<summary>کاتالوگ محصولات و واردسازی داده | Product catalog and data import</summary>

![کاتالوگ محصولات | Product catalog](docs/screenshots/catalog.png)

![نتیجهٔ واردسازی | Import results](docs/screenshots/import.png)

</details>

<details>
<summary>نمای موبایل | Mobile views</summary>

<p align="center">
  <img src="docs/screenshots/mobile-dashboard.png" width="42%" alt="داشبورد موبایل | Mobile dashboard">
  <img src="docs/screenshots/mobile-record.png" width="42%" alt="پرونده در موبایل | Mobile record view">
</p>

</details>

**برای پیگیری مشتری، چه اطلاعاتی باید در اولین نگاه دیده شود؟** [پیشنهادتان را در Issues بنویسید](https://github.com/MeysamTofiq/payamnashr-crm/issues/new).

Which details do you need first when following up with a customer? [Share feedback](https://github.com/MeysamTofiq/payamnashr-crm/issues/new) or [contact me on LinkedIn](https://www.linkedin.com/in/meysam-tofiq-4227862b9/).

### Local setup

Use Node.js 24+ and put `mongod` on your PATH. Run `npm ci`, copy `.env.example` to `.env.local`, then run `npm run local:db`, `npm run runtime:init` and `npm run auth:bootstrap`. Start `npm run dev` and `npm run worker` in separate terminals. Open the temporary setup link saved in `.runtime/bootstrap-admin-url.txt`. The default web address is `http://127.0.0.1:3100`.

## اجرای محلی در Windows

به Node.js نسخهٔ ۲۴ یا جدیدتر و MongoDB نیاز دارید. `mongod` را در PATH قرار دهید یا مسیر آن را با `LOCAL_MONGOD_BINARY` تنظیم کنید.

از همین پوشه، فقط در نصب اول:

```powershell
npm.cmd ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm.cmd run local:db
npm.cmd run runtime:init
```

فرمان `local:db` یک replica set تک‌عضوی مخصوص توسعه با نام `crmRewriteLocal` روی loopback و پورت `27118` اجرا و در پس‌زمینه روشن نگه می‌دارد. داده‌ها در `.data/mongo-local/` ماندگارند. اجرای مجدد آن از همان نمونه استفاده می‌کند و داده/تنظیم را پاک نمی‌کند. اگر پورت متعلق به سرویس دیگری باشد، آن را تغییر نمی‌دهد. در صورت تغییر `LOCAL_MONGODB_PORT` باید پورت `MONGODB_URI` را نیز هماهنگ کنید.

برای کار روی کد، دو ترمینال باز نگه دارید:

```powershell
# ترمینال اول: وب با بازخوانی تغییرات
npm.cmd run dev
```

```powershell
# ترمینال دوم: پردازش کارهای پس‌زمینه
npm.cmd run worker
```

آدرس پیش‌فرض وب `http://127.0.0.1:3100` است. بستن ترمینال وب یا Ctrl+C سرویس وب را متوقف می‌کند؛ داشتن build به‌تنهایی به معنی روشن‌بودن سرور نیست. `PORT` و `HOST` از `.env.local` خوانده می‌شوند. `AUTH_ORIGIN` باید دقیقاً با origin وب هماهنگ باشد؛ خارج از loopback، ورود به HTTPS نیاز دارد.

## ورود و تنظیم قابلیت‌ها

پس از `runtime:init`، با `npm.cmd run auth:bootstrap` لینک موقت مدیر را در `.runtime/bootstrap-admin-url.txt` بسازید. این فایل حاوی کلید محرمانه است؛ آن را commit یا منتشر نکنید. کلید یک‌بارمصرف است و پس از ۳۰ دقیقه منقضی می‌شود. ساخت کاربر، نقش، تیم، صف و مجوزها از `/admin/identity` انجام می‌شود.

در `/admin/metadata` می‌توان ماژول/فیلد، رجیستری، فرم، نگاشت تبدیل، کاتالوگ، پروفایل واردسازی، گزارش و داشبورد ساخت. ذخیره فقط پیش‌نویس را تغییر می‌دهد؛ اعتبارسنجی/آزمون و انتشار جدا هستند. داده‌ها با `apiKey` پایدار خوانده و نوشته می‌شوند؛ تغییر label کلید را تغییر نمی‌دهد. حذف/تغییر نوع فیلد مجاز نیست و کلیدها دوباره قابل استفاده نیستند. rollback با انتشار نسخه تازه انجام می‌شود. ماژول یا KPI سازمانی خودکار seed نمی‌شود.

`/workspace` ماژول‌های مجاز و `/workspace/tools` کاتالوگ، واردسازی، گزارش و داشبورد منتشرشده را نمایش می‌دهند. نقش مدیر هنگام انتشار ماژول مجوز مدیریت آن را دریافت می‌کند؛ نقش‌های دیگر باید صریحاً مجوز `crm.<moduleKey>` بگیرند. ساخت فرم شخصی نیازمند مجوز `configuration.form.personal` در کنار دسترسی فیلدهای ماژول است. مجوز تبدیل مستقل و به‌شکل `crm.convert.<conversionKey>` است. مخفی‌بودن دکمه جای کنترل سمت سرور نیست.

در پرونده‌ی ذخیره‌شده، «نمایش یادداشت‌ها» یادداشت‌ها و پاسخ‌ها را با مجوز مستقل `crm.notes.<moduleKey>` دریافت می‌کند. این مجوز با scope پرونده‌ی والد سنجیده می‌شود و به مجوز خواندن همان پرونده نیز نیاز دارد؛ فیلد `body` در read/create/update/delete کنترل می‌شود و masking متن، دسترسی به یادداشت و نسخه‌های آن را می‌بندد. انتشار ماژول، مشابه مجوز CRM، این منبع را به مدیر نصب اضافه می‌کند؛ برای ماژول‌های قبلاً منتشرشده و نقش‌های دیگر، مجوز را صریحاً در مدیریت هویت تنظیم کنید. صرف خواندن یا ویرایش پرونده مجوز یادداشت نیست.

متن یادداشت plain text است؛ HTML اجرا نمی‌شود. نویسنده و زمان از سرور می‌آیند؛ تغییر نویسنده، پرونده یا رابطه‌ی پاسخ در درخواست ویرایش رد می‌شود. ویرایش/غیرفعال‌کردن فقط برای نویسنده با مجوز همان action و شماره نسخه‌ی جاری مجاز است و دلیل اجباری دارد. هر تغییر، snapshot تازه‌ی غیرقابل ویرایش با دلیل و audit تراکنشی می‌سازد. غیرفعال‌کردن متن را از فهرست پنهان می‌کند، پاسخ‌های قبلی را نگه می‌دارد و پاسخ تازه به آن را رد می‌کند؛ کاربران مجاز همچنان نسخه‌ها را می‌بینند. یادداشت روی پرونده‌ی حذف‌شده/تبدیل‌شده یا parent ناموجود/غیرفعال ثبت نمی‌شود. نوشتن تراکنشی روی والد، رقابت یادداشت با بستن پرونده را کنترل می‌کند و نسخه‌ی کسب‌وکار پرونده را عوض نمی‌کند. انتقال یادداشت‌های مبدا هنگام تبدیل و تاریخچه‌ی پرونده‌ی بسته همچنان تحویل نشده‌اند.

قرارداد API یادداشت زیر `/api/v1/crm/<moduleKey>/<recordId>/notes` است:

| درخواست | ورودی |
|---|---|
| `GET /notes` | `after` عدد موقعیت و `limit` بین ۱ و ۵۰؛ پیش‌فرض ۲۰، ترتیب ایجاد |
| `POST /notes` | `{ body, parentId? }`؛ متن غیرخالی تا ۱۰۰۰۰ واحد طول رشته، پاسخ فقط به یادداشت همان پرونده |
| `PATCH /notes/<noteId>` | `{ action: "edit", version, body, reason }` یا `{ action: "deactivate", version, reason }`؛ دلیل غیرخالی تا ۵۰۰ واحد طول رشته |
| `GET /notes/<noteId>/history` | `after` شماره نسخه و `limit`؛ snapshotها به ترتیب نسخه |

پاسخ فهرست و تاریخچه `items/nextCursor` دارد. سقف بدنه‌ی JSON برابر ۳۲KiB است؛ اولین محدودیت متن یا اندازه‌ی بدنه که پر شود اعمال می‌شود. writeها به session، Origin و CSRF حساب جاری نیاز دارند. query تکراری/ناشناخته و کلید اضافی در بدنه رد می‌شوند؛ فیلدهای نویسنده یا رابطه در PATCH پذیرفته نیستند. هیچ API برای بازنویسی مستقیم تاریخچه یا حذف فیزیکی یادداشت ارائه نشده است.

«بررسی سلامت پیوست‌ها» در پرونده، اندازه و SHA-256 پیوست‌های قابل نمایش را با snapshot هنگام بارگذاری تطبیق می‌دهد. API آن `POST /api/v1/files/integrity` با `{ ids: [...] }` است؛ ۱ تا ۵۰ UUID یکتا، session/Origin/CSRF و حداکثر ۲۰ درخواست در دقیقه برای هر کاربر. خروجی فقط `items: [{ id, status }]` است: `valid`، `missing`، `corrupt` یا `unavailable`. فایل ناشناخته و خارج از tenant/scope یا دارای فیلد masked نتیجه‌ی یکسان `unavailable` دارند؛ storage آن‌ها خوانده نمی‌شود و نام/مسیر/checksum افشا نمی‌شود. دسترسی مالک artifact یا رابطه‌ی پیوستِ رکورد مجاز مطابق قرارداد دانلود بررسی می‌شود. خطای غیرمنتظره‌ی storage کل بررسی را ناموفق می‌کند و با نتیجه‌ی سالم جایگزین نمی‌شود؛ درخواست موفق audit دارد. دانلود فایل مفقود/تغییرکرده با `FILE_MISSING/FILE_CORRUPT` و HTTP 409 رد می‌شود. این قابلیت روی artifact ذخیره‌شده کار می‌کند و URL خارجی را واکشی نمی‌کند.

تبدیل در پرونده‌ی ذخیره‌شده نمایش داده می‌شود. تعریف تبدیل می‌تواند وضعیت‌های مجاز را روی فیلدهای مبدا محدود کند. برای هر مقصد، کاربر بین ساخت رکورد جدید و انتخاب صریح رکورد موجود از جست‌وجوی مجاز انتخاب می‌کند؛ تطبیق خودکار و overwrite خودسرانه وجود ندارد. policy منتشرشده‌ی `linkOnly` فقط ارتباط را ثبت می‌کند و `fillEmpty` فقط فیلدهای خالیِ مجاز را تکمیل می‌کند. مقصدها، بسته‌شدن مبدا و audit در یک تراکنش ثبت می‌شوند؛ رکورد تبدیل‌شده از فهرست و API فعال خارج می‌شود. تاریخچه‌ی قابل مشاهده‌ی تبدیل‌های بسته هنوز نیازمند طراحی رابط مستقل است.

در داشبورد، نمای قیف به ترتیب صریح مرحله‌ها در تعریف ابزارک نیاز دارد. این ترتیب داده‌ی قابل تنظیم است و از ترتیب خروجی query حدس زده نمی‌شود. نمودار خطی فقط برای گروه‌بندی روی فیلد تاریخ منتشر می‌شود. نمایش نبود داده یا ترکیب نامعتبر نمودار جای گزارش واقعی را نمی‌گیرد.

ساختار والد/فرزند یک قابلیت اختیاری ماژول است؛ هیچ ماژول سازمانی برای آن خودکار ساخته نمی‌شود. پیش از انتشار اولیه‌ی ماژول، فیلد رابطه‌ی اختیاری به همان ماژول را به‌عنوان `hierarchy.parentField` و سقف عمق را بین ۲ تا ۵۰ انتخاب کنید. مسیر والد و فرزندان مجاز از پرونده‌ی ذخیره‌شده قابل مشاهده‌اند. چرخه، عبور کل زیرشاخه از سقف عمق و حذف/تبدیل رکورد دارای فرزند فعال رد می‌شوند. نوشتن ساختار در یک ماژول با قفل تراکنشی هماهنگ می‌شود تا دو جابه‌جایی هم‌زمان چرخه نسازند؛ این قفل روی CRUD ماژول‌های بدون سلسله‌مراتب اعمال نمی‌شود.

فعال‌سازی سلسله‌مراتب روی ماژولی که قبلاً بدون آن منتشر شده و تغییر تنظیم ساختار دارای رکورد، به مهاجرت صریح نیاز دارد؛ مسیر مهاجرت هنوز تحویل نشده است. جابه‌جایی زیرشاخه‌ای با بیش از ۱۰۰۰ فرزند نیز به‌جای اسکن تراکنشی نامحدود رد می‌شود و نیازمند مسیر مهاجرت گروهی است. نمایش ساختار فقط مجوز جاری رکورد/فیلد را به‌کار می‌گیرد؛ والد خارج از دسترسی یا رابطه‌ی masked افشا نمی‌شود.

محاسبه Excel فقط برای قالب نسخه‌دار تأییدشده، با SUM/ROUND، عملگرهای حسابی و ارجاع سلول اجرا می‌شود. چهار ورودی را می‌توان به A1 تا A4 و نتیجه را به A12 نگاشت کرد. مقادیر اعشاری API رشته‌اند؛ واحد IRR/IRT، precision و روش گردکردن باید صریح باشند. `half-up` فعلی قرارداد موتور محدود است و سیاست مالی مصوب سازمان محسوب نمی‌شود. رکورد متصل به فرم با فرم دیگری بی‌صدا ویرایش نمی‌شود؛ تغییر نسخه نیازمند مهاجرت صریح است.

واردسازی CSV باید UTF-8 و XLSX دارای مقادیر ثابت باشد؛ فرمول، ماکرو و لینک خارجی پذیرفته نیست. حداکثر دو مگابایت، ۵۰۰۰ ردیف و ۱۰۰ ستون است. ابتدا پروفایل نگاشت را منتشر کنید، سپس فایل را بارگذاری و گزارش dry-run را بازبینی کنید. worker برای بررسی و ثبت باید روشن باشد. هر ردیف و checkpoint در یک تراکنش commit می‌شوند؛ ادامه از checkpoint داده ثبت‌شده را تکرار نمی‌کند. مجوز و فعال‌بودن اجراکننده هنگام اجرا مجدد بررسی می‌شود. replace کامل فعال نشده است؛ backup و تأیید لازم آن هنوز باید در قرارداد P18 تحویل شود.

برای اجرای نسخه‌ی buildشده، به‌جای `dev`:

```powershell
npm.cmd run build
npm.cmd start
```

هم‌زمان `dev` و `build` را روی همان `.next` اجرا نکنید. در Linux نیز فرمان‌های npm یکسان‌اند؛ برای launcher محلی باید `mongod` در PATH باشد یا `LOCAL_MONGOD_BINARY` تنظیم شود.

## توقف و نگهداری

وب و worker در ترمینال با Ctrl+C متوقف می‌شوند. توقف دیتابیس توسعه:

```powershell
npm.cmd run local:db:stop
```

این فرمان فقط پس از تأیید نام replica set و مسیر داده‌ی اختصاصی همین پروژه shutdown می‌کند و پوشه‌ی داده را حذف نمی‌کند. برای روشن‌کردن دوباره همان داده‌ها `npm.cmd run local:db` را اجرا کنید. log دیتابیس در `.data/mongo-local/mongod.log` است. `local:db` ابزار توسعه‌ی تک‌ماشین است و جای First-Run Setup/backup/نصب production فاز P18 را نمی‌گیرد.

فایل `.env.local`، داده‌ها، فایل‌های مشتری، log و خروجی build در Git نادیده گرفته شده‌اند. کلید یا رمز واقعی را وارد فایل نمونه، گزارش تست یا commit نکنید. seed اولیه نام ذخیره‌شده‌ی نصب را reset نمی‌کند.

## بررسی سلامت

- `/api/v1/health/live`: زنده‌بودن process وب، پاسخ 200 حتی هنگام قطع دیتابیس.
- `/api/v1/health/ready`: اتصال به primary در replica set و دسترسی ذخیره‌سازی؛ پاسخ 200 برای آماده یا 503 برای نیازمند راه‌اندازی.
- پاسخ readiness وضعیت worker را اندازه نمی‌گیرد. worker process جداگانه است؛ راه‌اندازی و اجرای handler آن در آزمون مستقل بررسی می‌شود.

صف MongoDB دارای dedup در tenant، claim اتمیک، lease و heartbeat، retry محدود و dead-letter است. تضمین اجرای کار at-least-once است؛ handler باید تکرارپذیر باشد و AbortSignal را رعایت کند. handlerهای `runtime.check` و `imports.execute` در کد ثبت شده‌اند؛ API عمومی برای اجرای handler دلخواه وجود ندارد. صف جای موتور BPMS نیست.

## بررسی کیفیت

آزمون‌های یکپارچه و smoke از MongoDB موقت استفاده می‌کنند. اگر `mongod` در PATH نیست، مسیر آن را در `TEST_MONGOD_BINARY` تنظیم کنید. برای بررسی رابط در مرورگر، `TEST_BROWSER_EXECUTABLE` را هم تنظیم کنید.

```powershell
npm.cmd run verify
npm.cmd run test:integration
npm.cmd run smoke
```

## فونت و رابط

فونت وزیرمتن variable با `next/font/local` سرو می‌شود؛ مجوز و هش در `src/app/fonts/` قرار دارند. تنظیمات سه پروفایل × روشن/تیره و ده پالت در حساب کاربر ذخیره می‌شوند. رنگ وضعیت‌ها قفل‌اند و رنگ دکمه منتشرشده فرم با پالت کاربر عوض نمی‌شود؛ متن آن با contrast مناسب سیاه/سفید انتخاب می‌شود.
