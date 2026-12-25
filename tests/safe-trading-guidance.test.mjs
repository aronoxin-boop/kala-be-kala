import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('homepage exposes a readable safe-trading guide', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /راهنمای معامله امن/);
  assert.match(html, /رسید تصویری/);
  assert.match(html, /رمز یک‌بارمصرف/);
  assert.match(html, /لینک‌های ناشناس/);
  assert.match(html, /مکان عمومی و امن/);
  assert.match(html, /گزارش آگهی و پیام مشکوک/);
  assert.match(html, /تضمین قطعی امنیت یا صحت معامله نیست/);
});

test('safety guidance does not claim that the platform guarantees payment or custody', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /در نسخه آزمایشی فعلی پرداخت یا امانت‌داری وجه انجام نمی‌دهد/);
  assert.match(html, /گزارش‌ها برای بررسی انسانی ارسال می‌شوند/);
});
