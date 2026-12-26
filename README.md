# GlassFlow CRM — Shower Glass Lead, Auto-Reply & Follow-Up Manager

آپ کے شاور گلاس بزنس کے لیے ایک مکمل، آسان اور تیز لیڈ مینجمنٹ اور آٹو ریپلائی سسٹم۔

## 1. ابھی فوراً استعمال کیسے کریں (بغیر کسی خرچ یا سیٹ اپ کے)
- **[index.html](index.html)** کو کسی بھی موبائل یا کمپیوٹر براؤزر میں کھولیں (یا **Antigravity** میں `glassflow_crm.html` آرٹیفیکٹ اوپن کریں)۔
- **English / اردو** بٹن سے زبان تبدیل کریں۔
- تمام کسٹمرز، کوٹیشنز، سائٹ وزٹ اور فالو اپ خود بخود ڈیوائس میں محفوظ رہتے ہیں۔
- ہفتے یا مہینے میں ایک بار **Settings → Download Backup (JSON)** یا **Export CSV (Excel)** کر لیں۔

## 2. اہم فیچرز
- **Today's Follow-ups (آج کے فالو اپ):** تاخیر شدہ (Overdue) اور آج کے کسٹمرز سب سے اوپر — کوئی میسج کبھی نیچے نہیں دبے گا۔
- **1-Click Auto Follow-Up Queue:** ایک کلک سے تیار میسج، تصویر/ویڈیو لنکس اور قیمت کے ساتھ واٹس ایپ کھل جاتا ہے اور لاگ خود محفوظ ہو جاتا ہے۔
- **Auto-Reply & Media Library:** اپنی فوٹو، ویڈیو اور PDF کیٹلاگ لنکس اور ویلکم میسج (جو لوکیشن اور سائز مانگے) ایک جگہ سیٹ کریں۔
- **Auto Price Rate Card & Calculator:** گلاس کی قسم، فنش، ہارڈویئر کلر اور سائز کے حساب سے فوراً قیمت نکالیں۔
- **Live Bot Simulator:** کسٹمر کی طرح میسج لکھ کر ٹیسٹ کریں کہ بوٹ کیا جواب دے گا۔
- **Reports & Pipeline:** دیکھیں فیس بک، انسٹاگرام اور واٹس ایپ میں سے کون سا ایڈ زیادہ کنفرم آرڈر دے رہا ہے۔

## 3. 24/7 مکمل آٹو میٹک میسجنگ (پھیر فون بند ہونے پر بھی)
فون یا براؤزر سے پیچھے سے (background میں) خودکار میسج بھیجنے کے لیے **Meta WhatsApp Business Cloud API** درکار ہوتی ہے:
1. CRM میں **Auto-Reply** ٹیب سے `Download Config JSON` کر کے `server/glassflow-bot-config.json` میں رکھیں۔
2. Meta Developers پر WhatsApp Cloud API بنائیں اور اپنا `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, اور `META_VERIFY_TOKEN` سیٹ کریں۔
3. `server/auto-reply-webhook.js` کو کسی لائیو سرور (Railway / Render / VPS) پر چلائیں:
   ```bash
   PORT=3000 \
   META_VERIFY_TOKEN=glassflow_verify_2026 \
   META_PHONE_NUMBER_ID=YOUR_PHONE_ID \
   META_ACCESS_TOKEN=YOUR_PERMANENT_TOKEN \
   META_FOLLOWUP_TEMPLATE_NAME=your_approved_template \
   node server/auto-reply-webhook.js
   ```
4. **ضروری اصول (WhatsApp Policy):** کسٹمر کے آخری میسج کے **24 گھنٹے کے اندر** کوئی بھی آٹو ریپلائی (فوٹو، ویڈیو، قیمت، لوکیشن) جا سکتا ہے۔ 24 گھنٹے کے **بعد** خودکار فالو اپ بھیجنے کے لیے Meta سے ایک **Approved Message Template** بنانا لازمی ہوتا ہے۔
