# Hardening آزمایشی دیتابیس و Storage

> وضعیت: فقط پیش‌نویس؛ هیچ SQL، bucket، policy یا تنظیمی روی پروژه اصلی اجرا نشده است.

## فایل‌های پیش‌نویس

- `supabase/drafts/20261222000400_harden_ads_and_add_ad_media.sql`
  - سخت‌سازی جدول فعلی `public.ads` با کلید bigint.
  - وضعیت پیش‌فرض آگهی جدید `draft`.
  - درج از سمت کاربر فقط با وضعیت draft.
  - مجوز UPDATE فقط برای ستون‌های محتوایی؛ `status` و `owner_id` قابل تغییر نیستند.
  - محدودکردن SELECT عمومی به ستون‌های غیرمالکیتی؛ `owner_id` فقط برای authenticated.
  - ساخت `public.ad_media` با محدودیت MIME، حجم 50 MiB و مسیر UUID؛ درج metadata فقط توسط تابع سروری پس از اعتبارسنجی محتوای واقعی فایل.
  - سقف ۸ ردیف رسانه برای هر آگهی با advisory transaction lock.

- `supabase/drafts/20261222000500_storage_ad_media_policies.sql`
  - policyهای مستقل برای upload، read و delete در `storage.objects`.
  - مسیر مالک/آگهی/UUID؛ آپلود فقط در آگهی draft متعلق به همان کاربر.
  - هیچ خواندن عمومی مستقیم از Storage وجود ندارد؛ رسانه عمومی فقط از طریق URL امضاشده کوتاه‌عمرِ صادرشده توسط مسیر سروری trusted ارائه می‌شود.
  - بدون UPDATE policy؛ overwrite و move مجاز نیست.

## نکته مهم درباره bucket

Bucket را با SQL نسازید و جدول‌های داخلی `storage.buckets` یا `storage.objects` را مستقیم تغییر ندهید. طبق راهنمای فعلی Supabase، bucket از Storage API یا داشبورد ساخته و تنظیم می‌شود:

- ID: `ad-media`
- Public: خاموش (private)
- File size limit: 50 MiB
- Allowed MIME: `image/jpeg`, `image/png`, `image/webp`, `video/mp4`, `video/webm`

## ترتیب اجرای آزمایشی

1. یک Supabase local یا محیط آزمایشی دورریختنی آماده شود؛ پروژه اصلی هدف آزمون نیست.
2. ابتدا پیش‌نویس 004 اجرا شود.
3. دو حساب Auth مستقل A و B ساخته شوند.
4. آزمون‌های جدول آگهی، ستون‌ها، contacts و سقف ۸ رسانه اجرا شوند.
5. Bucket خصوصی با تنظیمات بالا از Storage API ساخته شود.
6. پیش‌نویس 005 اجرا شود.
7. آزمون‌های upload/download/delete با JWT واقعی A و B و anon اجرا شوند.
8. مجوزهای مؤثر، policyها، خطاهای Advisor و رفتار Data API بازبینی شوند.

## ماتریس آزمون اجباری

| سناریو | نتیجه مورد انتظار |
|---|---|
| anon درج/ویرایش/حذف آگهی | رد |
| anon خواندن contact | رد |
| A درج آگهی با status=active | رد |
| A درج آگهی با status=draft و owner_id خودش | مجاز |
| A تغییر status یا owner_id آگهی | رد در سطح column privilege |
| B خواندن/ویرایش/حذف draft متعلق به A | رد |
| A درج مستقیم ردیف metadata در ad_media | رد؛ فقط تابع finalize سروری مجاز است |
| anon و authenticated خواندن ستون storage_path از ad_media | رد در سطح column privilege؛ فقط service_role سمت سرور مجاز است |
| تابع finalize برای فایل معتبر در draft خود A | مجاز |
| finalize برای آگهی B، آگهی active یا محتوای جعلی | رد |
| فایل با MIME/اندازه/مسیر نامعتبر | رد |
| رسانه نهم برای یک آگهی، حتی در درج همزمان | رد |
| anon یا B خواندن فایل draft متعلق به A | رد |
| anon دانلود/فهرست‌کردن مستقیم فایل حتی برای آگهی active | رد |
| مسیر سروری پس از تأیید آگهی active و metadata معتبر، URL امضاشده کوتاه‌عمر صادر کند | مجاز |
| overwrite/upsert یا move | رد |
| حذف آگهی و پاک‌سازی فایل‌های Storage | نیازمند job قابل retry؛ هنوز پیاده‌سازی نشده |

## پوشش فعلی آزمون خودکار PostgreSQL

- CI روی PostgreSQL 17، پیش‌نویس‌های 004 و 005 را در یک دیتابیس کاملاً دورریختنی اجرا می‌کند.
- مجوزهای مؤثر ستون‌ها، RLS آگهی‌ها، جداسازی دو کاربر A/B، محدودیت دسترسی anon و سیاست‌های آپلود/خواندن Storage آزمایش می‌شوند.
- این fixture روی PostgreSQL 17 واقعی اجرا می‌شود و کامپایل SQL، مجوزهای مؤثر، RLS شبیه‌سازی‌شده و رفتار Storage policyها را در مدل کنترل‌شده می‌آزماید؛ اما جایگزین آزمون نهایی با Auth/Storage واقعی Supabase و JWTهای صادرشده از پروژه نیست.
- آزمون رفتاری سقف ۸ رسانه، رد رسانه نهم و رقابت دو درج همزمان در CI موفق شده است. برای آزمون همزمان، یک trigger موقت فقط در دیتابیس دورریختنی CI قفل advisory را نگه می‌دارد تا دو درخواست واقعاً بر سر یک آگهی رقابت کنند؛ trigger آزمایشی پس از تست حذف می‌شود.

## محدودیت‌ها و ریسک‌های باز

- پیش‌نویس‌های SQL در PostgreSQL 17 ایزوله کامپایل و آزمون رفتاری شده‌اند؛ بااین‌حال هنوز روی Supabase زنده اجرا نشده‌اند و آزمون یکپارچه با Auth/Storage واقعی و JWTهای صادرشده از پروژه انجام نشده است. بنابراین همچنان پیش‌نویس‌اند، نه migration تأییدشده.
- Bucket creation و محدودیت‌های آن خارج از SQL انجام می‌شود.
- انتشار آگهی به یک مسیر trusted moderation نیاز دارد؛ فعلاً عمداً هیچ client role امکان فعال‌کردن آگهی ندارد.
- تابع finalize باید امضای باینری/نوع واقعی فایل را بررسی کند؛ MIME ارسالی مرورگر به‌تنهایی قابل اعتماد نیست. اسکن بدافزار/محتوای نامناسب پیش از انتشار عمومی هنوز باید تعیین و پیاده‌سازی شود.
- پاک‌سازی فایل orphan پس از حذف metadata یا آگهی به job قابل retry نیاز دارد.
- policyهای Storage و RLS جدول metadata مستقل‌اند و هر دو باید جداگانه با نقش‌های واقعی آزمایش شوند.
- URL امضاشده فقط پس از بررسی وضعیت active، وجود metadata، تطابق مسیر و محدودیت انقضا از Edge Function صادر شود؛ service-role key هرگز به کلاینت نرسد.
- چون SELECT در Storage هم دانلود و هم listing را پوشش می‌دهد، رفتار list باید جداگانه آزموده و در صورت نیاز با helperهای operation-aware محدود شود.

## منابع رسمی بررسی‌شده

- Supabase Storage access control: https://supabase.com/docs/guides/storage/security/access-control
- Supabase Storage buckets: https://supabase.com/docs/guides/storage/buckets/fundamentals
- Supabase Storage permissions: https://supabase.com/docs/guides/storage/security/permissions
- Supabase column-level privileges: https://supabase.com/docs/guides/database/postgres/column-level-security
- Supabase Storage schema: https://supabase.com/docs/guides/storage/schema/design


## پیش‌نویس 006 و مسیر نهایی‌سازی رسانه

- `supabase/drafts/20261222000600_finalize_ad_media_rpc.sql` تابع اتمیک `finalize_ad_media` را اضافه می‌کند: قفل ردیف آگهی، کنترل مالکیت و draft، قفل ردیف Storage object با `FOR KEY SHARE`، درج metadata و retry idempotent.
- همین پیش‌نویس quota اتمیک ۲۰ درخواست در دقیقه برای هر کاربر را از طریق `consume_ad_media_finalize_quota` و جدول داخلی تک‌ردیفی اضافه می‌کند.
- Storage policy حذف از helper محدود `kala_private.is_own_finalized_media_path` استفاده می‌کند؛ این helper فقط برای authenticated قابل اجراست، در schema غیرقابل‌نمایش قرار دارد و صرفاً وجود رسانه نهایی‌شده متعلق به خود کاربر را به‌صورت boolean بررسی می‌کند. به‌این‌ترتیب نیازی به اعطای SELECT روی ستون خصوصی `storage_path` به کاربر نیست.
- Edge Function اولیه `supabase/functions/finalize-ad-media/index.ts` اضافه شده است. JWT را با Auth بررسی می‌کند، قبل از signed URL مسیر را به مالک/آگهی مقید می‌کند، فقط یک Range محدود از object می‌خواند و سپس RPC نهایی‌سازی را فراخوانی می‌کند.
- Deno CI تابع را type-check و تست‌های ماژول اعتبارسنجی را اجرا می‌کند.
- اجرای کامل SQL CI در PostgreSQL 17 ایزوله موفق شده است: compile/apply draftهای 004/005/006، تست RPC و idempotency، quota ۲۰/۲۱، privilege assertions، رفتار دو کاربر و anon، محافظت حذف مستقیم رسانه نهایی‌شده، سقف ۸ فایل، رد فایل نهم و درج همزمان.
- اجرای static guardrails نیز موفق است. این CIها همچنان شبیه‌سازی کنترل‌شده‌اند؛ آزمون یکپارچه با JWT واقعی Auth، Storage واقعی و bucket واقعی پروژه هنوز انجام نشده است.

نتایج آخرین اجراهای موفق:
- SQL CI: https://github.com/aronoxin-boop/kala-be-kala/actions/runs/50938768658
- Static CI: https://github.com/aronoxin-boop/kala-be-kala/actions/runs/50938785280
- Deno type-check و unit tests: https://github.com/aronoxin-boop/kala-be-kala/actions/runs/50938422244

**وضعیت اجرا:** تمام فایل‌های فوق همچنان draft یا کد deploy‌نشده روی شاخه آزمایشی‌اند. هیچ migration، bucket، policy، secret، Auth setting یا Edge Function روی پروژه اصلی اجرا/تغییر داده نشده است.


## به‌روزرسانی ۲۲ دسامبر ۲۰۲۶ — حذف رسانه، orphan cleanup و quota

این بخش، وضعیت قدیمی‌تر همین سند درباره «هنوز پیاده‌سازی نشده» را به‌روز می‌کند:

- draft 007 حذف امن رسانه را اضافه کرده است: claim پیش از حذف Storage، وضعیت `deleting` برای جلوگیری از صدور signed URL، حذف فایل فقط از Storage API، تکمیل metadata پس از حذف موفق و امکان retry کنترل‌شده.
- draft 007 همچنین صف پایدار پاک‌سازی فایل‌های orphan را با مهلت ۲۴ ساعت، batch محدود، lease، retry و قفل همزمانی اضافه کرده است. زمان‌بندی Cron هنوز فعال نشده و هیچ job زنده‌ای اجرا نمی‌شود.
- draft 008 جدول خصوصی quota حذف رسانه و RPC اتمیک `consume_ad_media_delete_quota` را اضافه می‌کند. تابع Edge پس از تأیید JWT، سقف ۱۰ درخواست در هر پنجره ثابت یک‌دقیقه‌ای برای هر کاربر را مصرف می‌کند؛ درخواست یازدهم 429 و `Retry-After: 60` دریافت می‌کند.
- تست SQL در PostgreSQL 17 محدودیت ۱۰/۱۱ درخواست و مستقل‌بودن quota دو کاربر را بررسی کرده است.
- CORS تابع `finalize-ad-media` از wildcard به allowlist دقیق `ALLOWED_ORIGINS` تغییر کرده است. مقدار واقعی origin تا انتخاب میزبان نهایی تنظیم نشده و تابع بدون allowlist با حالت fail-closed متوقف می‌شود.
- SQL CI شامل draftهای 004 تا 008، تست‌های finalization، deletion، orphan queue، quota و RLS است. این آزمون‌ها موفق‌اند، اما هنوز جایگزین آزمون یکپارچه با پروژه واقعی Supabase نیستند.
- rate limit مبتنی بر IP برای endpoint عمومی تحویل رسانه هنوز پیاده‌سازی نشده است؛ استفاده از هدرهای IP قابل جعل ممنوع است. انتخاب gateway/WAF یا شمارنده توزیع‌شده و جلوگیری از دور زدن endpoint مستقیم Supabase همچنان مانع انتشار است.

**آخرین وضعیت:** همه موارد بالا فقط در شاخه `architecture/blueprint-v1` هستند. هیچ migration، bucket، policy، secret، Auth setting، Edge Function یا Cron روی پروژه زنده اجرا/فعال نشده است.
