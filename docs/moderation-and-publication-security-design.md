# طراحی مسیر امن بازبینی و انتشار آگهی

> وضعیت: سند طراحی؛ هیچ جدول، Edge Function، Auth provider یا تنظیم production ایجاد/تغییر نشده است.

## هدف
پس از سخت‌سازی جدول `ads`، کاربران عادی فقط بتوانند آگهی را در وضعیت `draft` ایجاد و محتوای مجاز آن را ویرایش کنند. تغییر وضعیت به `active` باید فقط از یک مسیر مورد اعتماد انجام شود که هویت بازبین، مجوز او و تصمیم انتشار را بررسی و ثبت کند.

## تصمیم معماری پیشنهادی
1. **کلاینت هرگز مجوز انتشار ندارد.** هیچ column grant یا RLS policy برای UPDATE کردن `ads.status` توسط `anon` یا `authenticated` اضافه نشود.
2. **عملیات بازبینی از Edge Function سمت سرور انجام شود.** تابع باید JWT کاربر را اعتبارسنجی کند، شناسه کاربر را از claims معتبر استخراج کند و عضویت او در جدول داخلی بازبین‌ها را از دیتابیس بررسی کند.
3. **نقش مدیر از user-editable metadata خوانده نشود.** `user_metadata.is_admin` مرجع مجوز نیست.
4. **Service-role key فقط در secret سمت سرور نگهداری شود.** هرگز در Git، HTML، JavaScript مرورگر، log یا پاسخ API قرار نگیرد.
5. **انتشار یک عملیات اتمیک و ثبت‌شده باشد.** تغییر وضعیت و رویداد audit باید در یک تراکنش انجام شوند؛ شکست audit باید کل عملیات را rollback کند.
6. **فایل‌ها قبل از انتشار بررسی شوند.** MIME مرورگر اثبات نوع واقعی فایل نیست؛ محدودیت اندازه/نوع، اعتبارسنجی محتوای واقعی و moderation لازم است.

## مدل داده پیشنهادی (هنوز ایجاد نشده)

### `kala_private.ad_reviewers`
- `user_id uuid primary key references auth.users(id) on delete cascade`
- `role text not null check (role in ('reviewer','admin'))`
- `is_enabled boolean not null default true`
- `created_at timestamptz not null default now()`
- `created_by uuid references auth.users(id)`

دسترسی مستقیم از Data API برای `anon` و `authenticated` بسته باشد. ایجاد اولین مدیر از طریق bootstrap کنترل‌شده توسط مالک پروژه انجام شود؛ ثبت‌نام عمومی یا user metadata نباید بتواند مدیر بسازد.

### `kala_private.ad_moderation_events`
- `id uuid primary key default gen_random_uuid()`
- `ad_id bigint not null references public.ads(id)`
- `actor_user_id uuid not null references auth.users(id)`
- `action text not null check (action in ('approve','reject','request_changes','unpublish'))`
- `from_status text not null`
- `to_status text not null`
- `reason text`
- `created_at timestamptz not null default now()`

جدول audit برای کلاینت قابل نوشتن/ویرایش/حذف نباشد؛ فقط مسیر مدیریتی سمت سرور اجازه ثبت داشته باشد.

## گزارش تخلف و ایمنی چت

مدل گزارش محتوای آگهی و پیام‌های چت، نقش بازبین و اقدامات محدودسازی در `docs/content-reporting-and-user-safety-v1.md` و migration draft `supabase/drafts/20261225000400_content-reporting-and-safety.sql` تعریف شده است. گزارش‌ها و شواهد در `kala_private` نگهداری می‌شوند و دسترسی مستقیم کلاینت ندارند.

## گردش وضعیت پیشنهادی
- `draft`: مالک در حال تکمیل آگهی است.
- `pending_review`: مالک درخواست بررسی داده است.
- `changes_requested`: بازبین اصلاحات خواسته است.
- `rejected`: آگهی رد شده و دلیل ثبت می‌شود.
- `active`: فقط پس از تأیید بازبین و کنترل‌های لازم.
- `suspended`: آگهی فعال به علت گزارش/تخلف متوقف شده است.
- `archived`: مالک آگهی را از دسترس خارج کرده است.

تغییر وضعیت باید با transitionهای مجاز سمت سرور کنترل شود؛ status ارسالی کلاینت مرجع نیست. فعال‌سازی فقط از `pending_review` مجاز است.

## کنترل‌های لازم در Edge Function
- JWT معتبر و کاربر فعال.
- عضویت فعال در `kala_private.ad_reviewers` و نقش مجاز.
- بررسی وضعیت فعلی و transition مجاز در دیتابیس.
- قفل/به‌روزرسانی شرطی برای جلوگیری از race condition.
- بررسی metadata رسانه و تطابق مسیر Storage با مالک/آگهی.
- محدودیت نرخ درخواست و پاسخ بدون افشای جزئیات داخلی.
- ثبت audit در همان تراکنش تغییر وضعیت.
- عدم log کردن JWT، service-role key، شماره تماس یا URL امضاشده رسانه.

## موارد باز پیش از پیاده‌سازی
- روش امن bootstrap اولین مدیر و بازیابی دسترسی.
- تفکیک reviewer/admin و سطح دسترسی هرکدام.
- مدت نگهداری audit و فرایند اعتراض.
- نیاز به اسکن فایل و moderation انسانی.
- سیاست نگهداری/حذف فایل‌ها پس از حذف آگهی یا حساب.

## آزمون‌های پذیرش
- کاربر عادی حتی با درخواست مستقیم REST نمی‌تواند status را فعال کند.
- کاربر عادی نمی‌تواند reviewer خود را ایجاد یا ارتقا دهد.
- کاربر غیرمدیر نمی‌تواند Edge Function انتشار را اجرا کند.
- مدیر غیرفعال‌شده فوراً دسترسی انتشار را از دست می‌دهد.
- هر تغییر وضعیت با actor، action، وضعیت قبل/بعد و زمان ثبت می‌شود.
- شکست درج audit باعث rollback انتشار می‌شود.
- درخواست‌های همزمان transition ناسازگار ایجاد نمی‌کنند.
- انتشار بدون metadata رسانه معتبر رد می‌شود.
- هیچ secret در کلاینت یا repository وجود ندارد.

## مرز اجرای فعلی
این سند صرفاً طراحی است. تا زمانی که Auth، روش bootstrap مدیر، محیط تست و سناریوهای امنیتی تعیین و آزمایش نشده‌اند، هیچ Edge Function یا جدول مدیریتی روی پروژه اصلی ایجاد نشود.
