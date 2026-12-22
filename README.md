# DIY GOLD DETECTOR

تطبيق ويب لتحليل تردد الإشارة الصوتية القادمة من دارة كاشف معادن خارجية.

## التجهيز وإعادة البناء

راجع دليل [إعادة البناء على Cloudflare Workers](docs/CLOUDFLARE_DEPLOY_AR.md) قبل ربط المستودع أو إعادة النشر.

فرع النسخة المعاد بناؤها:
`feature/spec-aligned-rebuild`

## الفحوص

```bash
npm install
npm test
```

يتطلب النشر Wrangler 4.20.0 أو أحدث، ويستخدم ملف `wrangler.toml` إعداد Worker والأصول الثابتة.
