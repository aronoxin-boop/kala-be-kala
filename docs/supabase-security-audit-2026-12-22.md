# گزارش ممیزی امنیتی Supabase — کالا به کالا

تاریخ بررسی: 2026-12-22
پروژه: `bgybtuydfloufaxmquwr`
وضعیت: بررسی خواندنی؛ هیچ مجوز، جدول، policy یا تنظیمی در پروژه تغییر داده نشده است.

## خلاصه اجرایی

- پروژه فعال و سالم است.
- دو جدول برنامه‌ای در schema عمومی وجود دارد: `ads` و `ad_contacts`.
- هر دو جدول RLS فعال دارند.
- تعداد کاربران Auth صفر است؛ بنابراین هنوز کاربر واقعی ثبت‌شده‌ای در سامانه دیده نمی‌شود.
- Storage bucket و Edge Function برنامه‌ای وجود ندارد.
- **یافته مهم تأییدشده:** نقش `anon` روی جدول `ads` مجوزهای SQL شامل SELECT/INSERT/UPDATE/DELETE و TRUNCATE دارد؛ این بیش از نیاز بازدیدکننده عمومی است.
- `anon` روی `ad_contacts` مجوز SELECT/CRUD ندارد، اما مجوزهای غیرضروری TRUNCATE/REFERENCES/TRIGGER/MAINTAIN دارد.
- `authenticated` روی هر دو جدول CRUD و نیز مجوزهای غیرضروری TRUNCATE/REFERENCES/TRIGGER/MAINTAIN دارد.
- مجوزهای پیش‌فرض برای اشیای آینده نیز نیازمند بازبینی جداگانه‌اند.
- این یافته‌ها به‌معنی اثبات دسترسی به داده خصوصی یا رخداد سوءاستفاده نیستند؛ RLS و سیاست‌های موجود همچنان باید در آزمون API بررسی شوند.

## ۱. مجوزهای واقعی جدول‌های فعلی

مالک هر دو جدول `postgres` است. بررسی مجدد مستقیم `pg_class.relacl`، `aclexplode`، `information_schema.role_table_grants` و `has_table_privilege` نشان داد:

### جدول `public.ads`

- `anon`: مجوزهای SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN.
- `authenticated`: همان مجموعه مجوزها.
- `service_role`: همان مجموعه مجوزها.
- `postgres`: مالک جدول و دارای اختیارات مالک.

بنابراین خروجی قبلی که ACL خام را برای `anon` فقط `Dxtm` تفسیر می‌کرد، صحیح نبود. snapshot فعلی ACL صریح `anon=arwdDxtm/postgres` را نشان می‌دهد و آزمون مؤثر privilege نیز SELECT/INSERT/UPDATE/DELETE/TRUNCATE را تأیید می‌کند. اختلاف قبلی رفع شد: مجوزهای گسترده واقعاً در ACL صریح جدول `ads` ثبت شده‌اند.

### جدول `public.ad_contacts`

- `anon`: TRUNCATE, REFERENCES, TRIGGER, MAINTAIN؛ بدون SELECT/INSERT/UPDATE/DELETE.
- `authenticated`: SELECT, INSERT, UPDATE, DELETE و نیز TRUNCATE, REFERENCES, TRIGGER, MAINTAIN.
- `service_role`: TRUNCATE, REFERENCES, TRIGGER, MAINTAIN در ACL صریح این جدول.
- `postgres`: مالک جدول.

### Sequence `public.ads_id_seq`

ACL صریح برای `anon` و `authenticated` شامل SELECT, UPDATE, USAGE است. برای مسیر درج آگهی از سمت کاربر احراز هویت‌شده، صرفاً USAGE باید حفظ شود؛ نقش ناشناس نباید به sequence نیاز داشته باشد.

**اهمیت:** RLS مجوز TRUNCATE را محدود نمی‌کند. مجوزهای SQL اضافی برای نقش‌های کلاینتی ضروری نیستند و باید با حداقل‌سازی دسترسی اصلاح شوند. وجود مجوز INSERT/UPDATE/DELETE در سطح SQL به‌تنهایی به‌معنی عبور از policyهای RLS نیست؛ آزمون عملی با نقش‌های واقعی API همچنان الزامی است.

## ۲. عضویت نقش‌ها و اختلاف ACL

عضویت‌های مشاهده‌شده در `pg_auth_members` شامل اعطای نقش‌های API به `authenticator` و `supabase_realtime_admin` است؛ این موضوع با طراحی Supabase سازگار است. بررسی‌های جداگانه، مجوزهای مؤثر بالا را برای نقش‌های API تأیید کردند.

در گزارش‌های اولیه، نتیجه ACL خام و privilege مؤثر با هم ناسازگار تفسیر شده بود. اجرای مجدد snapshot کامل نشان داد که در جدول `ads`، ACL صریح `anon` شامل مجوزهای CRUD است. بنابراین دیگر نباید آن را صرفاً inherited یا صرفاً مجوز TRUNCATE فرض کرد.

## ۳. مجوزهای پیش‌فرض برای اشیای آینده

در snapshot تازه، `current_user = postgres` بود و هر دو جدول برنامه‌ای `ads` و `ad_contacts` نیز مالک `postgres` دارند. در `pg_default_acl` برای اشیای آینده‌ای که `postgres` در schema `public` ایجاد می‌کند، مجوزهای اضافی زیر دیده شد:

- جدول‌ها: `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN` برای نقش‌های API.
- sequenceها: مجوز `UPDATE` برای نقش‌های API.
- برای functionهای آینده در `public`، ACL مختص schema فقط اجرای مالک (`postgres`) را نشان می‌دهد؛ اما آزمون تراکنشی ایجاد function جدید پس از اعمال revoke مختص schema نشان داد `anon` و `authenticated` همچنان `EXECUTE` مؤثر دارند. علت، مجوز پیش‌فرض سراسری PostgreSQL برای `PUBLIC` است. حذف آن نیازمند تغییر default ACL سراسری نقش `postgres` است که روی تمام schemaها اثر می‌گذارد؛ این اقدام فعلاً به‌دلیل دامنه اثر گسترده در پیش‌نویس محدود اجرا نشده است. برای توابع جدید public باید در همان migration، بلافاصله پس از ساخت تابع، `REVOKE EXECUTE FROM PUBLIC` و سپس grantهای حداقلی موردنیاز اعمال شود.

برای اشیای ساخته‌شده توسط `supabase_admin` نیز default ACL گسترده‌تری مشاهده شد که شامل CRUD و اجرای function برای نقش‌های API است؛ اما `supabase_admin` یک نقش مدیریتی superuser است و هیچ‌یک از جدول‌های برنامه فعلی را مالک نیست. default ACL این نقش در این مرحله دست‌نخورده می‌ماند.

برای محدودکردن default ACLهای مربوط به `postgres` در `public`، یک پیش‌نویس محدود تهیه شده است. آزمون تراکنشی تأیید کرد که revokeهای مختص schema، مجوزهای اضافی جدول‌ها و sequenceهای آینده را حذف می‌کنند. همان آزمون ثابت کرد revoke مختص schema برای `EXECUTE TO PUBLIC` کافی نیست؛ حذف این مجوز نیازمند default revoke سراسری است و به همین دلیل فعلاً از migration محدود کنار گذاشته شده است. توابع جدید باید در migration خودشان به‌صورت صریح از `PUBLIC` محروم شوند.

## ۴. RLS و policyها

- RLS برای `ads` و `ad_contacts` فعال است.
- `ads` policy عمومی خواندن آگهی‌های فعال دارد.
- درج، ویرایش و حذف آگهی به مالک احراز هویت‌شده محدود شده است.
- `ad_contacts` policyهای مالک‌محور دارد و از مسیر API عمومی expose نشده است.
- دو policy permissive خواندن برای کاربران authenticated روی `ads` هشدار کارایی ایجاد کرده‌اند؛ این هشدار به‌تنهایی رخنه امنیتی نیست و پیش از ادغام policyها باید رفتار مورد انتظار حفظ شود.

## ۵. توابع و triggerها

- `rls_auto_enable()`: تابع SECURITY DEFINER برای فعال‌کردن RLS روی جدول‌های جدید public؛ اجرای مستقیم آن برای anon و authenticated مجاز نیست.
- `set_ads_updated_at()` و `set_ad_contacts_updated_at()`: توابع trigger عادی؛ اجرای مستقیم آن‌ها برای نقش‌های API مجاز نیست.
- Event trigger با نام `ensure_rls` فعال است. این trigger فقط RLS را فعال می‌کند و جایگزین policyهای RLS یا مجوزهای SQL نیست.

## ۶. سایر وضعیت‌ها

- Storage: هیچ bucket برنامه‌ای ساخته نشده و policy آپلود/دریافت وجود ندارد.
- Edge Functions: موردی ثبت نشده است.
- Auth: کاربران ثبت‌شده صفر؛ تأیید ایمیل فعال است؛ URLهای بازگشت production هنوز تکمیل نشده‌اند.
- CAPTCHA و حفاظت در برابر گذرواژه‌های افشاشده هنوز فعال نشده‌اند.
- Advisorهای امنیتی مورد بررسی، finding امنیتی گزارش نکردند؛ این نتیجه جای ممیزی مجوزها و آزمون عملی RLS را نمی‌گیرد.

## ۷. ترتیب اصلاح پیشنهادی

1. snapshot از ACLها، default ACLها، policyها، مالکیت اشیا و migrationها ثبت شد.
2. پیش‌نویس migration برای محدودکردن مجوزهای جدول‌های فعلی تهیه شده است؛ این migration هنوز اجرا نشده.
3. پیش‌نویس جداگانه و محدود برای default privileges نقش `postgres` در schema `public` تهیه شده؛ هنوز اجرا نشده است. آزمون تراکنشی آن برای جدول‌ها و sequenceها موفق بود. موضوع اجرای پیش‌فرض توابع به‌علت اثر سراسری PostgreSQL جدا نگه داشته شده است. default ACL نقش مدیریتی `supabase_admin` دست‌نخورده می‌ماند.
4. مجوز حداقلی هدف: anon فقط SELECT روی `ads`؛ authenticated فقط CRUD موردنیاز که RLS مالکیت را enforce می‌کند؛ `ad_contacts` برای anon بدون مجوز؛ sequence فقط USAGE برای authenticated.
5. آزمون با anon و دو کاربر آزمایشی مستقل؛ بررسی SELECT/INSERT/UPDATE/DELETE/TRUNCATE و دسترسی Storage.
6. اجرای Advisor و بازبینی ACLها و policyها پس از اصلاح.

## ۸. محدودیت و احتیاط

هیچ‌یک از دستورات اصلاحی در این ممیزی اجرا نشده‌اند. پیش از اجرا باید مستندات جاری Supabase، default ACLهای نقش ایجادکننده و نیازهای واقعی PostgREST/Storage بررسی شوند. اجرای تغییرات روی پروژه فعال فقط با migration قابل بازگشت و برنامه آزمون انجام می‌شود.
