# کالا به کالا — طرح تفصیلی دیتابیس نسخه ۱

> وضعیت: پیشنهاد طراحی؛ صرفاً سند است و هیچ SQL یا تغییری روی Supabase اجرا نشده است.
> شاخه: `architecture/blueprint-v1`
> وابستگی: `docs/architecture-v1.md`

## ۱. تصمیم معماری

برای MVP، مدل داده را بر مبنای «آگهی + خواسته‌های متعدد + پیشنهاد معاوضه» می‌سازیم. آگهی و پیشنهاد معاوضه موجودیت‌های جدا هستند. اطلاعات تماس، فایل‌ها و پیام‌ها از داده عمومی آگهی جدا می‌مانند.

**قاعده مهم:** جدول فعلی `ads` را فعلاً حذف یا rename نمی‌کنیم. ابتدا ساختار جدید در migration مستقل طراحی و در محیط آزمایشی ساخته می‌شود؛ سپس داده آزمایشی و مسیر مهاجرت از `ads` بررسی می‌شود. هیچ مهاجرت مخربی بدون backup و آزمون انجام نمی‌شود.

## ۲. جدول‌های MVP

### ۲.۱ `profiles`
- `id uuid primary key references auth.users(id) on delete cascade`
- `display_name text not null`
- `avatar_path text null`
- `province_id`, `city_id` (در صورت ایجاد جداول مکان؛ در MVP می‌توان ابتدا کد/نام استاندارد ذخیره کرد)
- `bio text null` با سقف طول
- `account_status text not null default 'active'` با مقادیر کنترل‌شده: active, restricted, suspended
- `created_at`, `updated_at`

اطلاعاتی مثل ایمیل تأییدشده، نقش مدیریتی یا مجوزها از فیلدهای قابل‌ویرایش user_metadata خوانده نشوند. نقش مدیریتی فقط از منبع امن سمت سرور/دیتابیس تعیین شود.

### ۲.۲ `categories`
- `id bigint generated always as identity primary key`
- `slug text unique not null` (شناسه پایدار انگلیسی)
- `name_fa text not null`
- `parent_id bigint null references categories(id)`
- `is_active boolean not null default true`
- `sort_order integer not null default 0`

دسته‌ها سلسله‌مراتبی‌اند؛ تغییر عنوان فارسی نباید شناسه آگهی‌ها را خراب کند. slug پس از انتشار عمومی بی‌دلیل تغییر نکند.

### ۲.۳ `listings`
- `id uuid primary key default gen_random_uuid()`
- `owner_id uuid not null references profiles(id)`
- `category_id bigint not null references categories(id)`
- `title text not null`, `offered_item text not null`, `description text not null`
- `province_name text not null`, `city_name text not null` (در MVP نام‌های واردشده؛ در نسخه بعدی با شناسه‌های مرجع مکان جایگزین می‌شوند)
- `status text not null default 'draft'`: draft, pending_review, active, paused, reserved, completed, rejected, archived
- `published_at timestamptz null`, `expires_at timestamptz null`
- `created_at`, `updated_at`, `deleted_at timestamptz null`

ایندکس‌های اولیه: (status, published_at desc)، (category_id, status, published_at desc)، (province_name, city_name, status)، (owner_id, created_at desc). برای جست‌وجوی متن فارسی، پس از انتخاب روش نهایی جست‌وجو، ایندکس مناسب جداگانه اضافه می‌شود.

### ۲.۴ `listing_wants`
هر آگهی می‌تواند چند خواسته داشته باشد.
- `id uuid primary key default gen_random_uuid()`
- `listing_id uuid not null references listings(id) on delete cascade`
- `category_id bigint null references categories(id)`
- `want_type text not null`: category, specific_item, flexible
- `description text not null`
- `priority smallint not null default 0`
- `created_at timestamptz not null default now()`

در نسخه اول، ویژگی‌های خاص هر خواسته در description ثبت می‌شود؛ وقتی فیلترهای تخصصی هر دسته تثبیت شد، فیلدهای ساختاریافته یا جدول مشخصات دسته‌ای اضافه می‌شوند.

### ۲.۵ `listing_cash_terms`
- `listing_id uuid primary key references listings(id) on delete cascade`
- `direction text not null`: none, owner_pays, owner_receives
- `amount_minor bigint null` (عدد صحیح در کوچک‌ترین واحد پولی توافق‌شده)
- `currency_code text not null default 'IRR'`
- `updated_at timestamptz not null default now()`

قید: direction=none یعنی amount_minor باید صفر یا null باشد؛ direction غیر none نیازمند مبلغ مثبت است. واحد پولی در کل سامانه یکسان و در UI صریح نمایش داده شود. تبدیل تومان/ریال در مرز ورودی و نمایش انجام شود، نه با مقادیر مبهم در DB.

### ۲.۶ `listing_media`
- `id uuid primary key default gen_random_uuid()`
- `listing_id uuid not null references listings(id) on delete cascade`
- `owner_id uuid not null references profiles(id)`
- `bucket_id text not null`, `object_path text not null`
- `media_kind text not null`: image, video
- `mime_type text not null`, `size_bytes bigint not null`
- `duration_seconds integer null` (برای ویدئو)
- `sort_order smallint not null default 0`
- `review_status text not null default 'pending'`: pending, approved, rejected
- `created_at timestamptz not null default now()`
- unique(bucket_id, object_path)

مالکیت باید هم در RLS جدول و هم در Storage policy کنترل شود. مسیر پیشنهادی فایل: شناسه کاربر/شناسه آگهی/شناسه تصادفی فایل؛ نام فایل اصلی کاربر به‌عنوان مسیر ذخیره نشود. رکورد متادیتا به‌تنهایی مجوز دسترسی به فایل نیست.

### ۲.۷ `swap_offers`
- `id uuid primary key default gen_random_uuid()`
- `listing_id uuid not null references listings(id)` (آگهی دریافت‌کننده پیشنهاد)
- `proposer_id uuid not null references profiles(id)`
- `target_owner_id uuid not null references profiles(id)`
- `offered_listing_id uuid null references listings(id)` (دارایی پیشنهادی کاربر؛ در MVP می‌تواند آگهی فعال متعلق به پیشنهاددهنده باشد)
- `message text null`
- `cash_direction text not null default 'none'`: none, proposer_pays, target_pays
- `cash_amount_minor bigint null`
- `status text not null default 'pending'`: pending, countered, accepted, rejected, withdrawn, expired, cancelled
- `parent_offer_id uuid null references swap_offers(id)` (زنجیره پیشنهاد متقابل)
- `created_at`, `updated_at`, `responded_at timestamptz null`

قیدهای تجاری: پیشنهاددهنده نباید مالک آگهی مقصد باشد؛ آگهی مقصد باید active و قابل پیشنهاد باشد؛ در MVP پیشنهاددهنده باید مالک آگهی پیشنهادی باشد یا پیشنهاد نقدی/شرحی مجاز طبق قواعد محصول داشته باشد. این قواعد با trigger/تابع تراکنشی امن enforce می‌شوند، نه صرفاً فرم مرورگر.

### ۲.۸ `conversations` و `conversation_members`
- conversations: `id uuid pk`, `offer_id uuid unique references swap_offers(id)`, `created_at`
- conversation_members: `conversation_id uuid references conversations(id) on delete cascade`, `user_id uuid references profiles(id)`, `joined_at`, `last_read_at`; کلید اصلی مرکب (conversation_id, user_id)

در MVP گفتگو فقط پس از ایجاد پیشنهاد ساخته شود و اعضا فقط پیشنهاددهنده و مالک آگهی مقصد باشند.

### ۲.۹ `messages`
- `id uuid primary key default gen_random_uuid()`
- `conversation_id uuid not null references conversations(id) on delete cascade`
- `sender_id uuid not null references profiles(id)`
- `body text not null` با سقف طول و اعتبارسنجی سمت سرور
- `created_at timestamptz not null default now()`
- `edited_at timestamptz null`, `deleted_at timestamptz null`

فقط اعضای گفتگو امکان خواندن دارند؛ درج پیام فقط برای عضو فعال و در گفتگوی مجاز. پیوست پیام در MVP غیرفعال بماند تا سیاست رسانه و گزارش تخلف کامل شود.

## ۳. جدول‌های مرحله بعد

این موارد برای روز اول ضروری نیستند و بعد از MVP اضافه می‌شوند:
- `favorites`: ذخیره آگهی توسط کاربر؛ unique(user_id, listing_id).
- `reports`: گزارش کاربر/آگهی/پیام با وضعیت رسیدگی و سابقه مدیر.
- `user_blocks`: مسدودسازی کاربران و جلوگیری از پیام/پیشنهاد.
- `notifications`: اعلان درون‌برنامه‌ای؛ ارسال push/email بعداً.
- `admin_audit_log`: رویدادهای حساس مدیریتی با دسترسی فقط سرور/مدیر.
- تطبیق زنجیره‌ای سه‌طرفه و چندطرفه: پس از اثبات کارکرد پیشنهادهای دونفره، با موجودیت مستقل برای زنجیره و تأیید جداگانه هر عضو.

## ۴. ماتریس دسترسی پیشنهادی

| موجودیت | ناشناس | کاربر واردشده | مالک | عضو گفتگو | مدیر |
|---|---|---|---|---|---|
| آگهی فعال | خواندن فیلدهای عمومی | خواندن | مدیریت آگهی خود | مانند کاربر | رسیدگی |
| آگهی draft/private | هیچ | هیچ | خواندن/ویرایش | هیچ | رسیدگی کنترل‌شده |
| خواسته‌های آگهی فعال | خواندن | خواندن | مدیریت | خواندن | رسیدگی |
| رسانه تأییدشده آگهی فعال | دریافت عمومی | دریافت | مدیریت | دریافت | رسیدگی |
| رسانه pending | هیچ | هیچ | مدیریت فایل خود | هیچ | بررسی |
| پیشنهاد معاوضه | هیچ | إنشاء پیشنهاد | مشاهده/پاسخ به پیشنهاد دریافتی | در صورت عضویت | رسیدگی |
| پیام | هیچ | هیچ | فقط اگر عضو گفتگو | خواندن/ارسال | دسترسی محدود و ممیزی‌شده |
| اطلاعات تماس خصوصی | هیچ | فقط طبق رضایت/قواعد تعامل | اطلاعات خودش | فقط در صورت مجاز بودن | دسترسی محدود |

تمام قواعد فوق باید با RLS و مجوزهای SQL و در موارد حساس با توابع تراکنشی سمت سرور enforce شوند. مخفی کردن UI یا فیلتر کردن داده در جاوااسکریپت کافی نیست.

## ۵. سیاست Storage پیشنهادی

- دو bucket منطقی: `listing-media-private` برای فایل‌های pending و `listing-media-public` برای رسانه تأییدشده. اگر محدودیت‌های Storage انتقال فایل را پیچیده کند، می‌توان یک bucket خصوصی با لینک امضاشده را انتخاب کرد؛ انتخاب نهایی بعد از آزمون دسترسی.
- آپلود فقط برای authenticated و فقط زیر پوشه‌ای که بخش اول آن auth.uid() و بخش دوم شناسه آگهی تحت مالکیت همان کاربر است.
- INSERT فقط برای فایل جدید؛ UPDATE/upsert در MVP غیرفعال تا مجوزهای لازم و خطر overwrite روشن باشد.
- دانلود عمومی فقط برای فایل تأییدشده مربوط به آگهی active؛ فایل pending خصوصی بماند.
- حذف فایل فقط توسط مالک آگهی در وضعیت مجاز یا مسیر امن مدیریتی؛ حذف object از طریق Storage API انجام شود، نه حذف مستقیم ردیف‌های schema داخلی Storage.
- کنترل اندازه، MIME واقعی، امضای فایل، تعداد عکس، تعداد ویدئو و مدت ویدئو. سقف ۵۰MB پلن فعلی حد بالای فنی است، نه سقف پیشنهادی محصول.
- پاک‌سازی فایل یتیم و فایل آگهی حذف‌شده با job امن و قابل‌ممیزی.

مستند رسمی Supabase می‌گوید Storage از RLS روی `storage.objects` استفاده می‌کند و بدون policy آپلودی مجاز نیست؛ برای upsert به مجوزهای INSERT و SELECT و UPDATE نیاز است. جداول داخلی schema مربوط به Storage نباید مستقیماً دستکاری شوند؛ عملیات فایل از API انجام شود.

## ۶. الزامات RLS و صحت داده

1. RLS برای همه جدول‌های قابل‌دسترسی از API فعال باشد.
2. مالکیت با `auth.uid()` و FK واقعی بررسی شود.
3. UPDATE هم شرط `USING` و هم `WITH CHECK` داشته باشد.
4. شناسه فرستنده، مالک آگهی، نقش مدیر و وضعیت‌های مدیریتی از کلاینت قابل جعل نباشند.
5. برای تغییر وضعیت پیشنهاد، قبول همزمان، ایجاد گفتگو و درج اعضا از تابع تراکنشی امن استفاده شود تا race condition ایجاد نشود.
6. مجوز SQL نقش anon/authenticated حداقلی باشد؛ RLS به‌تنهایی کافی نیست.
7. سیاست‌ها با سه حالت anon، کاربر A، کاربر B و مدیر آزمایش شوند.
8. شماره تماس و اطلاعات خصوصی در view عمومی یا endpoint آگهی منتشر نشود.

## ۷. ترتیب پیاده‌سازی و آزمون

- گام A: تثبیت واژه‌نامه دسته‌ها، واحد پول و وضعیت‌ها.
- گام B: migration جداول profiles/categories/listings/listing_wants/listing_cash_terms.
- گام C: تست RLS دو کاربر و کاربر ناشناس؛ عدم امکان تغییر owner_id و status.
- گام D: bucket و listing_media؛ تست upload/read/delete و دسترسی فایل pending.
- گام E: swap_offers و پیشنهاد متقابل؛ آزمون درخواست‌های همزمان و پیشنهاد به آگهی رزروشده.
- گام F: conversations/messages و آزمون عدم دسترسی کاربر خارج از گفتگو.
- گام G: مهاجرت کنترل‌شده داده‌های آزمایشی از جدول قدیمی ads و سپس تصمیم درباره بازنشستگی آن.

## ۸. مواردی که عمداً هنوز قطعی نشده‌اند

- نام نهایی bucket و public/private strategy، تا زمان تست policy و تجربه نمایش رسانه.
- واحد پولی داخلی (IRR یا تومان)؛ باید یک‌بار تصمیم گرفته و در تمام API/UI ثابت شود.
- استاندارد مرجع استان/شهر.
- سقف تعداد/حجم عکس و ویدئو و مدت مجاز؛ باید با هزینه پلن و تجربه موبایل سنجیده شود.
- استفاده از UUID یا bigint برای کلیدهای اصلی؛ این سند برای موجودیت‌های کاربری UUID پیشنهاد می‌کند، اما migration نهایی باید با الگوی فعلی و نیازهای query هماهنگ شود.

## ۹. وضعیت اجرا

- این سند فقط طرح ساختار است.
- هیچ جدول جدیدی ساخته نشده است.
- هیچ policy یا bucket جدیدی ساخته نشده است.
- هیچ داده‌ای جابه‌جا یا حذف نشده است.
- قبل از اجرای migration، SQL نهایی باید با محیط آزمایشی، تست RLS و نسخه پشتیبان بررسی شود.
