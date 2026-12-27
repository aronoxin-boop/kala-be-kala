import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const mediaValidation = readFileSync(new URL('src/features/media/validation.js', root), 'utf8');
const listingValidation = readFileSync(new URL('src/features/listings/validation.js', root), 'utf8');
const formAdapter = readFileSync(new URL('src/app/listing-form-adapter.js', root), 'utf8');
const localDraftStore = readFileSync(new URL('src/features/listings/local-draft-store.js', root), 'utf8');
const mediaPreparationErrors = readFileSync(new URL('src/features/media/preparation-errors.js', root), 'utf8');
const serialMediaQueue = readFileSync(new URL('src/features/media/serial-task-queue.js', root), 'utf8');
const imageNormalization = readFileSync(new URL('src/features/media/image-normalization.js', root), 'utf8');
const mediaSignatureInspection = readFileSync(new URL('src/features/media/inspect-media-signature.js', root), 'utf8');
const mediaPreparation = readFileSync(new URL('src/features/media/prepare-media-selection.js', root), 'utf8');
const mediaPreviewUrlStoreSource = readFileSync(new URL('src/features/media/media-preview-url-store.js', root), 'utf8');

assert.match(html, /<!doctype html>/i, 'HTML5 doctype is required');
assert.match(html, /<html[^>]*lang="fa"[^>]*dir="rtl"/i, 'The document must be Persian RTL');

const requiredIds = [
  'adsList', 'searchInput', 'searchBtn', 'categories', 'registerBtn',
  'adForm', 'adTitle', 'adCategory', 'adProvince', 'adCity',
  'adOffered', 'wantedList', 'addWantBtn', 'cashDirection',
  'cashAmount', 'mediaFiles', 'mediaPreview', 'clearDraftBtn',
  'draftPreview', 'formMessage'
];

for (const id of requiredIds) {
  assert.ok(html.includes('id="' + id + '"'), `Required UI element is missing: ${id}`);
}

const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
assert.ok(inlineScripts.length > 0, 'At least one inline application script is required');

for (const [index, match] of inlineScripts.entries()) {
  const isModule = /\btype=["']module["']/.test(match[0]);
  const source = isModule
    ? match[1].replace(/^\s*import\s+\{[^}]+\}\s+from\s+['"][^'"]+['"];\s*$/gm, '')
    : match[1];
  const syntaxInput = isModule ? `(async () => {\n${source}\n})()` : source;
  new vm.Script(syntaxInput, { filename: `index.html:inline-script-${index + 1}` });
}

assert.match(html, /wantedList\.children\.length\s*>=\s*5/, 'The form must cap swap wants at five');
assert.match(html, /import \{ validateMediaFiles, getMediaKind, MEDIA_ACCEPT \} from '\.\/src\/features\/media\/validation\.js'/, 'The listing form must use the tested media validator and mobile format allowlist');
assert.match(html, /const candidateFiles=\[\.\.\.mediaQueue\.map\(item=>item\.source\),\.\.\.accepted,file\]/, 'Each selected file must be validated together with the existing and already accepted queue entries');
assert.match(html, /validateMediaFiles\(candidateFiles\)/, 'The media queue must validate the accumulated selection before accepting each file');
assert.match(html, /for\s*\(const file of accepted\)\s*\{\s*const entry=/, 'Only files accepted by the aggregate validator may enter the media queue');
assert.match(html, /function removeMediaItem/, 'The media queue must support removing an individual file');
assert.match(html, /function moveMediaItem/, 'The media queue must preserve user-controlled media ordering');
assert.match(html, /function prepareQueueItem/, 'The media queue must support per-file preparation retries');
assert.match(html, /if\(mediaQueue\.some\(item=>!item\.preparedFile\)\)/, 'The form must not silently omit media items that are not ready');
assert.match(html, /await localDraftStore\.save\(payload\)/, 'The local draft action must persist the current form and media queue');
assert.match(html, /await localDraftStore\.clear\(\)/, 'The form must provide a local draft deletion path');

assert.match(html, /createLocalDraftStore/, 'The listing form must use the IndexedDB local draft store');
assert.match(html, /autoSaveLocalDraft\.checked/, 'Local draft autosave must require explicit opt-in');
assert.match(html, /restoreLocalDraftBtn/, 'The listing form must expose an explicit draft recovery action');
assert.match(html, /restoreLocalDraftMediaQueue\(draft\.media\)/, 'Draft recovery must normalize interrupted media processing before rendering');
assert.match(localDraftStore, /ids\.has\(item\.id\)/, 'Draft media recovery must reject duplicate item identifiers');
assert.match(localDraftStore, /\["processing", "ready", "converted", "video_ready"\]\.includes\(status\)/, 'Unprepared media must never be restored as ready');
assert.match(html, /deleteLocalDraftBtn/, 'The listing form must expose local draft deletion');
assert.match(html, /پیش‌نویس و فایل‌های انتخابی روی همین دستگاه ذخیره شد/, 'The UI must explain local-only draft storage');
assert.match(html, /پس از ۷ روز منقضی می‌شوند/, 'The UI must disclose local draft expiry');
assert.doesNotMatch(html, /localStorage\.(setItem|getItem)/, 'Draft content must not be stored in localStorage');
assert.match(localDraftStore, /indexedDBRef\.open/, 'Local drafts must use IndexedDB');
assert.match(localDraftStore, /7 \* 24 \* 60 \* 60 \* 1000/, 'Local drafts must expire after seven days');
assert.match(localDraftStore, /accessToken|categoryAttributes/, 'The draft serializer must use an explicit field allowlist rather than serializing arbitrary form state');


assert.match(html, /createSerialTaskQueue/, 'Media preparation must use a serial task queue to limit peak memory');
assert.match(html, /function scheduleMediaPreparation\(id\)/, 'New media files and retries must use the shared preparation scheduler');
assert.match(html, /enqueueMediaPreparation\(\(\)=>prepareQueueItem\(id\)\)/, 'The shared scheduler must serialize preparation work by queue item ID');
assert.match(serialMediaQueue, /tail = current\.catch/, 'A failed media task must not poison later queued work');
assert.match(html, /getMediaPreparationErrorMessage/, 'The media queue must map preparation failures to safe user guidance');
assert.match(html, /entry\.failureMessage\|\|/, 'The media queue must display mapped preparation guidance');
assert.match(mediaPreparationErrors, /quotaexceedederror/, 'Storage quota failures must be recognized case-insensitively');
assert.match(mediaPreparationErrors, /out of memory/, 'Memory allocation failures must be recognized');
assert.match(mediaPreparationErrors, /GENERIC_MESSAGE/, 'Unknown failures must use a safe generic message');
assert.match(mediaValidation, /MAX_MEDIA_FILES\s*=\s*8/, 'The media validator must cap selection at eight files');
assert.match(mediaValidation, /MAX_MEDIA_FILE_BYTES\s*=\s*50 \* 1024 \* 1024/, 'The media validator must cap each file at 50 MiB');
assert.match(mediaValidation, /file\.size\s*<=\s*0/, 'The media validator must reject empty files');
assert.match(imageNormalization, /canvas\.width\s*=\s*0/, 'Image canvas backing memory must be released after normalization');
assert.match(imageNormalization, /canvas\.height\s*=\s*0/, 'Image canvas dimensions must be reset during cleanup');
assert.match(imageNormalization, /bitmap\?\.close/, 'Decoded source bitmaps must be closed during cleanup');
assert.match(html, /video\.pause\(\);video\.removeAttribute\('src'\);video\.load\(\)/, 'Video preview elements must release playback resources before their object URLs are revoked');
assert.match(html, /querySelectorAll\('img'\)\.forEach\(image=>image\.removeAttribute\('src'\)\)/, 'Image preview elements must release their source before object URL revocation');
assert.match(mediaSignatureInspection, /file\.slice\(0, 64\)\.arrayBuffer\(\)/, 'Media signature inspection must read only a bounded header');
assert.match(mediaSignatureInspection, /media_signature_mismatch/, 'Mismatched media signatures must fail closed');
assert.match(mediaPreparation, /inspectMediaSignature\(sourceFile\)/, 'Browser File media must pass through signature inspection before preparation');
assert.match(mediaPreviewUrlStoreSource, /revokeObjectURL/, 'Temporary media URLs must be released by the dedicated URL store');
assert.match(html, /addEventListener\('pagehide',\(\)=>\{revokeMediaUrls\(\);\}\)/, 'Preview object URLs must be released on pagehide');
assert.match(html, /addEventListener\('pageshow',event=>\{if\(event\.persisted\)renderMediaQueue\(\);\}\)/, 'Previews must be rebuilt when restored from the back-forward cache');
assert.match(html, /reportValidity\(\)/, 'Native form validation must run before preview');
assert.match(html, /form\.querySelectorAll\('input,select,textarea'\)\.forEach\(field=>\{field\.setCustomValidity\(''\);field\.removeAttribute\('aria-invalid'\);\}\)/, 'Reset must clear stale custom and accessibility validation errors');
assert.match(html, /textContent\s*=/, 'User-facing status/content should use safe text assignment');
assert.match(html, /:focus-visible\s*\{[^}]*outline:/, 'Keyboard focus must remain visibly indicated');
assert.match(html, /aria-label="خواسته اول معاوضه"/, 'The first swap-want input must have an accessible name');
assert.match(html, /aria-describedby="mediaHint"/, 'The media input must reference its usage guidance');
assert.match(html, /<form id="adForm" aria-labelledby="adFormTitle">/, 'The listing form must expose an accessible name');
assert.match(html, /<h2 id="adFormTitle">ثبت آگهی معاوضه<\/h2>/, 'The listing form heading must label the form');
assert.match(html, /id="mediaHint"/, 'Media guidance must have a stable accessible target');
assert.match(html, /setAttribute\('aria-label','خواسته دیگر معاوضه'\)/, 'Dynamically added swap-want inputs must have accessible names');
assert.match(html, /getElementById\('adTitle'\)\.focus\(\{preventScroll:true\}\)/, 'Opening the listing form must move focus to its first field');
assert.doesNotMatch(html, /\.innerHTML\s*=|insertAdjacentHTML\s*\(/i, 'Unsafe HTML string insertion is not allowed');

assert.doesNotMatch(html, /createListingDraftService|create_listing_draft/, 'The live form must not call the uninstalled draft RPC');
assert.doesNotMatch(html, /createListingFormSubmission|createListingDraftController|listing-draft-controller\.js/, 'The live form must not wire the draft bridge/controller before backend readiness gates pass');
assert.match(html, /بررسی و پیش‌نمایش آگهی/, 'The current submit action must remain explicitly preview-only');
assert.match(html, /پیش‌نمایش آماده شد؛ اطلاعات هنوز ذخیره یا منتشر نشده‌اند/, 'The submit result must not imply persistence or publication');
assert.match(html, /import \{ serializeListingForm \} from '\.\/src\/app\/listing-form-adapter\.js'/, 'The form must use the tested DOM adapter');
assert.match(html, /import \{ validateListingDraft \} from '\.\/src\/features\/listings\/validation\.js'/, 'The form must use the shared listing validator');
assert.match(html, /serializeListingForm\(form,\s*\{files:/, 'The submit handler must serialize prepared media queue files through the adapter');
assert.match(html, /validateListingDraft\(input\)/, 'The submit handler must validate normalized listing data');
assert.match(formAdapter, /export function serializeListingForm/, 'The form adapter must expose its tested serializer');
assert.match(listingValidation, /export function validateListingDraft/, 'The listing validator must expose its tested validation contract');
assert.doesNotMatch(html, /\.storage\.from\([^)]*\)\.upload\s*\(/, 'The preview-only form must not upload media before Storage is configured');
assert.match(html, /اطلاعات هنوز ذخیره یا منتشر نشده‌اند/, 'The UI must clearly state that preview data is not persisted');

console.log('Static checks passed: HTML shell, required form controls, inline JavaScript syntax, validation, media limits, URL cleanup, safe text rendering, and preview-only write gates.');
