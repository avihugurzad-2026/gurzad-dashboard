# המשימה: דשבורד ניהולי אישי לשני סניפי O-SPA (מודיעין + ראשון לציון)

אתה בונה לי דשבורד ווב פרטי, בעברית ו-RTL, שמציג נתונים חיים משני עסקים שמנוהלים במערכת Buyz. יש לי גישת קריאה בלבד למסד הנתונים (MySQL/MariaDB). אני לא מפתח: תסביר לי בפשטות, תקבל לבד החלטות טכניות סבירות, ותשאל אותי רק על מה שבאמת תלוי בי.

המסמך הזה הוא מקור האמת למבנה הנתונים ולכללי החישוב. אם משהו לא כתוב כאן, תבדוק עם `DESCRIBE <table>` ותשאל אותי. אל תנחש משמעות של עמודה.

## 1. פרטי חיבור

**אין חיבור ישיר למסד.** הנתונים מגיעים מקובץ `dashboard_ops.php` בשרת של Buyz (ראה סעיף 11). המפתח לא נשמר בריפו: מזינים אותו בדשבורד, הגדרות ← חיבורי המערכות (הגדרות כלליות, חיבור אחד לכל העסקים) ← ״Buyz · נתוני תפעול״, והוא נשמר מוצפן בשרת.

- שמור את הפרטים בקובץ `.env` מחוץ לתיקייה הציבורית, והוסף אותו ל-`.gitignore`. אסור שהם יופיעו בקוד, בדפדפן, בלוגים או בתשובות שלך.
- החיבור למסד נעשה רק מהשרת. הדפדפן מקבל JSON מוכן, אף פעם לא גישה ישירה.
- אם החיבור נחסם (timeout / Access denied / Host not allowed), כנראה צריך לאשר את כתובת ה-IP שממנה מתחברים. תגיד לי מה הכתובת ואעביר לשובל.

## 2. כללי ברזל

1. **קריאה בלבד.** רק `SELECT`, `SHOW`, `DESCRIBE`. אם הדשבורד צריך לשמור משהו (הגדרות, יעדים, הערות, cache), זה נשמר במסד נפרד שלי.
2. **המסד משותף להרבה עסקים שלא שייכים לי.** כל שאילתה חייבת לסנן לשני הסניפים בלבד. עשה זאת במקום אחד בקוד: רשימת מזהים מותרים בשרת, ודחייה של כל `supplier_id` אחר שמגיע מהדפדפן.
3. **זה מסד חי.** תמיד לסנן גם לפי תאריכים, לא להריץ סריקות מלאות, ולשמור תוצאות ב-cache (5–10 דקות להיום, שעה ומעלה לתקופות שנסגרו).
4. **בלי `SELECT *`.** לבחור עמודות בשם. ב-`suppliers`, `team_members`, `payments` ו-`bookings` יש גם סודות, טוקנים ופרטים אישיים. מ-`suppliers` לקרוא רק `id, name, slug, city, logo, network_id, is_active, vat_percent`.
5. **טבלאות שלא נוגעים בהן:** `admin_users` (מלבד `username`, `display_name`), `buyz_sessions`, `otp_codes`, `signup_otp`, `payment_config`, `sms_config`, `owner_*` (מלבד מה שמתואר בסעיף 8), `supplier_meta_integrations`, `health_declaration_*` (מידע רפואי), `customer_files`, `wa_*`, `ig_bot_*`, `security_ip_guard`, `portal_*`.
6. **פרטיות לקוחות:** ברירת המחדל היא נתונים מצטברים. שם וטלפון של לקוח מוצגים רק במסך שביקשתי במפורש, ולא נשלחים לשום שירות חיצוני.
7. **הדשבורד עצמו נעול** בהתחברות עם סיסמה חזקה, ב-HTTPS, עם `noindex`.

## 3. זיהוי שני הסניפים

כל סניף הוא שורה ב-`suppliers`. לסניף מודיעין יש `slug = 'ospa'`. את ראשון לציון מאתרים כך:

```sql
SELECT id, name, slug, city, network_id
FROM suppliers
WHERE slug = 'ospa'
   OR ((name LIKE '%spa%' OR name LIKE '%ספא%')
       AND (name LIKE '%ראשון%' OR city LIKE '%ראשון%'))
   OR (network_id > 0 AND network_id = (SELECT s.network_id FROM suppliers s WHERE s.slug = 'ospa' LIMIT 1));
```

הצג לי את התוצאה ובקש ממני לאשר מה הם שני הסניפים, לפני שאתה ממשיך. אחר כך שמור את שני ה-`id` בהגדרות השרת. בדוגמאות למטה `:sid` הוא סניף אחד. להשוואה או לסיכום מריצים לכל סניף ומחברים.

## 4. מפת הטבלאות

| נושא | טבלה | עיקרי |
|---|---|---|
| טיפולים | `services` | `id, supplier_id, name, duration_minutes, base_price, category, is_active` |
| תוספות | `service_addons`, `booking_addons` | מתחברות דרך `services.id` / `bookings.id`, אין להן `supplier_id` |
| תורים | `bookings` | סעיף 6 |
| משתתפים בתור | `booking_participants` | דרך `booking_id` |
| מסמכי הכנסה | `invoices` | סעיף 5 |
| תשלומים | `payments` | `type` (booking / voucher / staff_cart / external), `amount, status, payment_method, booking_id, voucher_id, num_payments, source, created_at, updated_at` |
| החזרים חלקיים | `payment_refunds` | `payment_id, amount, status` (`refunded` / `done` = הכסף הוחזר) |
| קטלוג שוברים | `products` | **סוגי שוברים, לא מוצרי חנות.** עמודת העסק נקראת `supplier` ולא `supplier_id` |
| שוברים שנמכרו | `vouchers` | `product` → `products.id`, `status, amount, created_at, redeemed_at, expires_at, deleted_at`. אין `supplier_id` |
| מכירות מוצרים | `staff_cart_orders` | `team_member_id, lines_json, total_amount, status, source, payment_id, created_at` |
| מוצרי חנות ומלאי | `supplier_store_products` | `name, price, cost_price, stock_quantity, is_active` (`stock_quantity` ריק = ללא מעקב מלאי) |
| כרטיסיות | `punch_cards`, `punch_card_purchases`, `punch_card_redemptions` | מימושים מתחברים דרך `purchase_id` |
| לידים | `supplier_leads` | `source, status, service_id, created_at, meta_campaign_name, meta_adset_name, meta_ad_name` |
| שמות מקורות | `supplier_lead_sources` | `source_key` → `label` |
| עובדים | `team_members` | `id, full_name, role, salary_type, salary_amount, employment_type, portal_username, is_active` |
| שעות עבודה | `team_shifts` | סעיף 7 |
| חדרי טיפול | `supplier_treatment_rooms` | `id, name, is_active` |
| שעות פתיחה | `business_hours`, `closed_dates` | `day_of_week`: 0 = ראשון, 6 = שבת |
| הוצאות | `supplier_fixed_expenses` | סעיף 8 |

המערכת מתעדכנת כל הזמן. לפני שימוש ראשון בטבלה הרץ עליה `DESCRIBE`. בשורות ישנות יכולות להיות עמודות ריקות.

## 5. הכנסות: כך מחשבים בדיוק כמו ב-Buyz

**הכנסה = חשבוניות שהופקו + תשלומים שהושלמו ואין להם מסמך. לא `bookings.total_price`.**

- נספרות רק שורות `invoices.kind = 'invoice'`. סוגים אחרים (`invoice_replaced`, `credit_*`, `partial_credit_*`, `fix_credit_*`) לא נספרים.
- חשבונית שזוכתה במלואה יורדת. בהחזר חלקי `invoices.amount` כבר מעודכן לסכום שנשאר, אז אין להפחית שוב.
- תור שמומש בשובר לא נספר, כי ההכנסה נרשמה כשהשובר נקנה.
- התאריך הקובע הוא מועד הפקת המסמך, לא מועד הטיפול. החזר מקטין את החודש של המכירה המקורית, ולכן חודש שעבר יכול להשתנות.
- הסכומים כוללים מע"מ. לפני מע"מ: `amount / (1 + suppliers.vat_percent / 100)`.

```sql
-- הכנסות לפי יום וסוג, לסניף אחד. :date_from ו-:date_to כולל, בפורמט YYYY-MM-DD
SELECT x.d, x.kind, SUM(x.amount) AS total, COUNT(*) AS cnt
FROM (
  SELECT DATE(i.created_at) AS d,
         CASE WHEN COALESCE(i.booking_id, 0) > 0 THEN 'booking'
              WHEN p.type = 'voucher'    THEN 'voucher'
              WHEN p.type = 'staff_cart' THEN 'product_sale'
              ELSE 'booking' END AS kind,
         i.amount
  FROM invoices i
  LEFT JOIN payments p ON p.id = i.payment_id
  LEFT JOIN bookings b ON b.id = i.booking_id AND b.supplier_id = i.supplier_id
  WHERE i.supplier_id = :sid
    AND i.kind = 'invoice'
    AND COALESCE(b.voucher_id, 0) = 0
    AND NOT EXISTS (SELECT 1 FROM invoices c
                    WHERE c.refund_of = i.id AND c.kind IN ('credit_invoice', 'credit_receipt'))
    AND i.created_at >= :date_from AND i.created_at < DATE_ADD(:date_to, INTERVAL 1 DAY)

  UNION ALL

  SELECT DATE(COALESCE(pay.updated_at, pay.created_at)),
         CASE pay.type WHEN 'voucher' THEN 'voucher'
                       WHEN 'staff_cart' THEN 'product_sale'
                       ELSE 'booking' END,
         pay.amount - COALESCE((SELECT SUM(r.amount) FROM payment_refunds r
                                WHERE r.payment_id = pay.id AND r.status IN ('refunded', 'done')), 0)
  FROM payments pay
  WHERE pay.supplier_id = :sid
    AND pay.status = 'completed'
    AND DATE(COALESCE(pay.updated_at, pay.created_at)) BETWEEN :date_from AND :date_to
    AND (
          (pay.type = 'booking' AND COALESCE(pay.payment_method, '') NOT IN ('voucher', 'punch_card'))
       OR (pay.type = 'voucher' AND COALESCE(pay.payment_method, '') NOT IN ('manual', 'cash'))
       OR  pay.type = 'external'
       OR (pay.type = 'staff_cart' AND EXISTS (SELECT 1 FROM staff_cart_orders o
                                               WHERE o.payment_id = pay.id AND o.status = 'paid'))
        )
    AND NOT EXISTS (SELECT 1 FROM invoices i2 WHERE i2.payment_id = pay.id)
    AND NOT (pay.type = 'booking' AND pay.booking_id IS NOT NULL
             AND EXISTS (SELECT 1 FROM invoices i3
                         WHERE i3.booking_id = pay.booking_id
                           AND i3.supplier_id = pay.supplier_id
                           AND i3.payment_id IS NULL))
) x
WHERE x.amount > 0.009
GROUP BY x.d, x.kind
ORDER BY x.d;
```

אם מנוע החיבור לא מאפשר לחזור על פרמטר בעל אותו שם (למשל PDO בלי emulation), תן שם ייחודי לכל מופע.

**אמצעי תשלום:** `COALESCE(payments.payment_method, bookings.payment_method, 'credit')`. הערכים `credit` ו-`credit_card` הם אותו דבר. יש גם `cash`, `bit`, `paybox`, `bank_transfer`, `external_provider` (ספק חיצוני, כמו אתרי קופונים).

**חוב פתוח בתורים:** `SUM(total_price)` לפי `booking_date`, עם `payment_status = 'unpaid'` ו-`status IN ('confirmed', 'completed')`.

## 6. תורים, מכירות, שוברים ולידים

עמודות מרכזיות ב-`bookings`: `booking_ref, supplier_id, service_id, booking_date, start_time, end_time, created_at, participant_count, total_price, discount_amount, status, payment_status, voucher_id, team_member_id, team_member_ids, treatment_room_id, created_by_username, customer_name, customer_phone, booking_source, booking_utm_source, booking_utm_campaign, booking_click_type, cancelled_at`.

- **`booking_date` = מתי הטיפול. `created_at` = מתי נמכר.** "כמה טיפולים היו בחודש" לפי הראשון, "כמה נמכר בחודש" לפי השני. כתוב על כל כרטיס באיזה תאריך מדובר.
- `team_member_ids` היא רשימה מופרדת בפסיקים, לטיפול עם כמה מטפלים.
- **אין טבלת לקוחות.** לקוח = מספר טלפון. לנרמל לספרות בלבד ולהפוך `972XXXXXXXXX` ל-`0XXXXXXXXX`. לקוח חדש = התור הראשון שלו אי פעם באותו סניף נופל בתקופה.
- **מי מכר:** `created_by_username` ← `admin_users.username`, לתצוגה `display_name`. ריק = הזמנה אונליין.

**תור שנחשב עסקה** (תור אונליין נשאר `pending` עד שהעסק מאשר, אבל אם נכנס כסף הוא עסקה):

```sql
( b.status IN ('scheduled', 'confirmed', 'completed')
  OR (b.status = 'pending' AND EXISTS (
        SELECT 1 FROM payments pm
        WHERE pm.booking_id = b.id AND pm.status IN ('completed', 'paid') AND pm.amount > 0
          AND NOT EXISTS (SELECT 1 FROM invoices cd
                          WHERE cd.payment_id = pm.id
                            AND cd.kind IN ('credit_invoice', 'credit_receipt')))) )
```

סטטוסים נוספים: `cancelled` בוטל, `no_show` לא הגיע, `abandoned` נטש לפני תשלום.

**מכירות מוצרים:** רק `staff_cart_orders.status = 'paid'`. המוכר/ת לפי `team_member_id`. `source = 'web'` = הזמנה מהאתר. `lines_json` הוא מערך של שורות עם `name`, `qty`, `unit_price`. תשלומים מסוג `external` ששויכו למוכרת (`payments.seller_team_member_id`) נחשבים גם הם למכירות שלה, לפי `seller_sale_at`.

**מכירות שוברים:** `payments` עם `type = 'voucher'`, `status = 'completed'` ו-`payment_method <> 'manual'` (שובר שהונפק ידנית הוא לרוב מתנה או פיצוי). הסניף לפי `payments.supplier_id`. מצב השובר: `payments.voucher_id` ← `vouchers.id`, בלי שורות עם `deleted_at`.

**מקור הזמנה, לפי הסדר:**
1. `booking_source`, ואם ריק `booking_utm_source`.
2. `booking_click_type`: `fbclid` = Meta, `gclid` / `gbraid` / `wbraid` = Google, `ttclid` = TikTok.
3. ליד עם אותו טלפון ב-`supplier_leads`.
4. אחרת: אין מוכר/ת = "אתר", יש = "ידני / ללא מקור".

שם המקור לתצוגה: `supplier_lead_sources.label` לפי `supplier_id` ו-`source_key`. אם אין התאמה, להציג את הערך עצמו.

## 7. שעות ושכר

סופרים רק שעות שדווחו בפועל, לא משמרות מתוכננות:

```sql
SELECT tm.id, tm.full_name,
       SUM(TIME_TO_SEC(s.end_time) - TIME_TO_SEC(s.start_time)
           + IF(s.end_time < s.start_time, 86400, 0)) / 3600 AS hours
FROM team_shifts s
JOIN team_members tm ON tm.id = s.team_member_id AND tm.supplier_id = s.supplier_id
WHERE s.supplier_id = :sid
  AND s.status = 'approved'
  AND s.shift_date BETWEEN :date_from AND :date_to
  AND s.start_time IS NOT NULL AND s.end_time IS NOT NULL
  AND (s.source IN ('punch', 'manual') OR (s.source IS NULL AND DATE(s.created_at) >= s.shift_date))
GROUP BY tm.id, tm.full_name;
```

`salary_type`: `hourly` = שעות × תעריף, `per_session` = טיפולים × תעריף, `monthly` = סכום קבוע. ב-Buyz השכר הסופי כולל גם בונוסים, עמלות, מדרגות וקיזוזים, ולכן כל חישוב פשוט יסומן בדשבורד **"אומדן שכר בסיס"** ולא "שכר".

## 8. הוצאות ורווח

`supplier_fixed_expenses` עם `is_active = 1`, לפי `calc_type`:
- `fixed_monthly`: הסכום `amount` לחודש.
- `per_participant`: `amount` × מספר המשתתפים בחודש.
- `percent`: `rate` אחוז מההכנסות, לפי אמצעי התשלום ב-`payment_scope` (`all` = הכול).

הטבלה מחזיקה את ההגדרות של היום ולא היסטוריה, אז בחודשים קודמים זה קירוב.

`owner_expenses` מכילה קבלות של כמה עסקים ואנשים. מותר לקרוא ממנה רק שורות ש-`entity` שלהן שייך לאחד משני הסניפים דרך `owner_businesses`:

```sql
SELECT e.month, SUM(e.total) AS total
FROM owner_expenses e
JOIN owner_businesses ob ON ob.id = e.entity
WHERE ob.supplier_id = :sid
  AND e.month BETWEEN :month_from AND :month_to      -- YYYY-MM
  AND (e.dup_of IS NULL OR e.dup_ok = 1)
GROUP BY e.month;
```

ייתכן שלסניף אין שם נתונים. אל תחבר אוטומטית את שתי הטבלאות: אותה הוצאה (למשל שכירות) יכולה להופיע בשתיהן. כל רווח שמוצג יסומן "אומדן" ויפרט מה כלול ומה חסר.

## 9. מה לבנות בגרסה הראשונה

בורר סניף קבוע למעלה: **שניהם יחד / מודיעין / ראשון לציון**. לצידו בורר תקופה: היום, 7 ימים, החודש, חודש קודם, השנה, טווח חופשי. כל מסך מגיב לשניהם, עם השוואה לתקופה מקבילה קודמת.

1. **סקירה:** הכנסות, מספר עסקאות, ממוצע לעסקה, גרף יומי, פילוח תורים / שוברים / מוצרים, והסניפים זה מול זה.
2. **תורים:** היום והשבוע הקרוב, טיפולים מובילים, ביטולים ואי-הגעה, שעות וימים חזקים.
3. **מכירות:** לפי מוכר/ת, מוצרים מובילים, שוברים, אמצעי תשלום.
4. **לידים ומקורות:** לידים לפי מקור, עסקאות והכנסות לפי מקור, אחוז המרה.
5. **צוות:** שעות בפועל וטיפולים לכל עובד/ת.
6. **הוצאות ורווח (אומדן).**

**עיצוב:** נקי, מודרני, מרווח, מותאם קודם לטלפון ונוח גם במחשב. סכומים בפורמט `₪12,345`, תאריכים `DD/MM/YYYY`, אזור זמן `Asia/Jerusalem`. מצבי טעינה, "אין נתונים" ושגיאה לכל כרטיס. כשל בשאילתה אחת לא מפיל את העמוד, ואף פעם לא מוצג 0 במקום שגיאה.

**מבנה הקוד:** כל חישובי הנתונים בשכבה אחת בשרת (פונקציה אחת לכל מדד), והמסכים רק מציגים. כך אוכל לבקש ממך בהמשך כרטיס, גרף או מסך חדש בלי שהמספרים יסתרו זה את זה.

## 10. סדר עבודה

1. שאל אותי רק: איפה הדשבורד יתארח, ואם יש לי העדפת צבעים או לוגו. אם אין לי העדפה טכנית, תבחר אתה.
2. התחבר, אתר את שני הסניפים ובקש אישור.
3. **אימות מספרים לפני עיצוב:** חשב הכנסות של החודש הקודם לכל סניף, ואני אשווה למסך "הכנסות" בפורטל של Buyz. אם יש פער, מצא את הסיבה לפני שממשיכים.
4. בנה קודם את הסקירה, הראה לי, ואז את שאר המסכים.
5. שמור את המסמך הזה בפרויקט, **בלי פרטי ההתחברות**, כקובץ `CLAUDE.md`, ועדכן אותו בכל דבר חדש שלמדנו על הנתונים.

כשאבקש בעתיד נתון חדש: בדוק אם הוא קיים במסד, אמור לי באיזו הגדרה אתה משתמש (לפי איזה תאריך, כולל או בלי מע"מ), ואם הוא לא קיים אמור זאת במקום להמציא.


---

## 11. איך זה בנוי בדשבורד הזה, ומה למדנו

- **מיקום:** מסך `/business/ospa` בתוך הדשבורד הקיים (אותו אירוח ב־Cloudflare Workers, אותה התחברות).
- **שכבת הנתונים:** שמות השאילתות ב־`api/_lib/integrations/buyzQueries.ts`, פונקציה אחת לכל מדד ב־`api/_lib/ospa.ts`, ה־API ב־`api/ospa.ts`, טיפוסים ותקופות ב־`shared/ospa.ts`. המסך `src/pages/business/OspaPage.tsx` רק מציג.
- **סניפים מותרים:** נבחרים ומאושרים במסך פעם אחת ונשמרים בהגדרות החיבור בשרת. כל מזהה אחר נדחה.
- **ערוץ אחד (2026-12-28):** `POST {q, p}` ל־`dashboard_ops.php` עם `X-API-KEY`, מהשרת בלבד. ה־SQL נמצא רק בקובץ שאצל Buyz, ושובל מתחזק אותו. נתון שאין לו שאילתה: כותבים את ה־SELECT המדויק ושולחים לשובל להוסיף. `to` לא כולל.
- **המפתח קורא את כל העסקים ב־Buyz.** ההגבלה לסניפים שלנו היא אצלנו בשרת, ורשימת `suppliers` לא נשלחת לדפדפן.
- **`sold`:** `n`/`total` כוללים גם תורים ממתינים ששולמו (כמו דוחות Buyz). לעמלות ולשכר משתמשים רק ב־`n_payroll`/`total_payroll` (מאושרים והושלמו).
- **`cart`:** כולל תשלומים אונליין ששויכו למוכרת. `name = null` מוצג כ״ללא שיוך״.
- **הוצאות באחוזים:** `percentExpenses` עם `[sid, from, to]`, חודש קלנדרי אחד בכל קריאה. לוקחים את `cost` כמו שהוא, רק `is_active = 1`, ולא מחשבים אחוזים לבד. מ־`fixedExpenses` לוקחים רק `fixed_monthly` ו־`per_participant`, אחרת האחוזים נספרים פעמיים.
- **שכר עובדים (2026-12-28, בקשת אביהו: כל ההוצאות נכנסות):** השאילתה `payroll` עם `[sid, from, to]`, חודש קלנדרי בכל קריאה, שורה לכל עובד/ת ו־`total` = השכר הסופי של Buyz (`payroll_compute()`). לא מחשבים שכר לבד. נשמר ומוצג רק הסכום הכולל. כל עוד השאילתה לא קיימת, המסך אומר שהשכר חסר ולא מציג 0.
- **כל ההוצאות (`monthExpenses`, 2026-12-30):** `[sid, from, to]`, חודש קלנדרי בכל קריאה, שורה לכל הוצאה: `kind` (`payroll` / `marketing` / `fixed` / `variable` / `percent`), `label`, `total` לפני מע״מ. כשהיא מגיעה היא מחליפה את `payroll`, `fixedExpenses` ו־`percentExpenses` לאותו חודש. רשימה ריקה, שורה בלי סכום, או בלי שורות שכר ושיווק נחשבות חסרות. התשובה של Buyz כששכר חסר נשמרת ב־`payrollError`.
- **כך הפורטל של Buyz מחשב (צילום מסך של אביהו, מודיעין, 2026-12-30):** הכנסות נטו (בלי מע״מ) 161,088 − הוצאות תפעוליות 48,833 − שכר עובדים 53,130 = רווח נקי 59,126. ההוצאות התפעוליות הן 23 הוצאות הפעילות שאנחנו מקבלים (27,911) ועוד **שיווק ממומן** (20,922), שאינו באף שאילתה. קבלות (`owner_expenses`) לא נכנסות לחישוב הזה.
- **הוצאה ידנית עד ש־Buyz שולח:** רשומת `biz_expenses` עם `until_buyz` לא נספרת בחודש שהגיע במלואו (`monthExpenses`).
- **שכר ידני (2026-12-30):** עד ש־`payroll` מגיע, מזינים שכר לחודש במסך ההוצאות (רשומת `biz_expenses` עם `staff_pay`). בחודש ש־Buyz שלח בו שכר, הרשומה הידנית לא נספרת.
- **הוצאות קבועות לפני הפתיחה:** Buyz נותן הוצאה קבועה כפי שהיא מוגדרת היום, בלי תאריך התחלה. בחודשים שלפני החודש הראשון עם הכנסה הן לא נספרות (`externalExpense`), אחרת סניף חדש מציג הפסדים מלפני שנפתח.
- **תצוגת הכנסות (בקשת אביהו, 2026-12-30):** בעסקים המספר הגדול כולל מע״מ, ומתחתיו בקטן הסכום בלי מע״מ. החישוב הפנימי, הרווח והתרשימים נשארים לפני מע״מ (`withVat` ב־`src/data/derive.ts`).
- **תמלוגים (2026-12-28):** ראשון משלם 5% מכל המחזור בחודש שעובר 55,000 ₪, והם הכנסה של מודיעין. מחזור, סף ותמלוג כולל מע״מ. שדות `royalty_pct`, `royalty_over`, `royalty_to` על העסק, חישוב ב־`src/data/derive.ts`. אם מודיעין תוציא על זה חשבונית ב־Buyz, הסכום ייספר פעמיים וצריך להפסיק להוסיף אותו.
- **עומס על Buyz (החלטה של אביהו, 2026-12-28):** לכל היותר בדיקה אוטומטית אחת ב־15 דקות. הבדיקה היא השאילתה `changes` (קריאה אחת לכל הסניפים), ורק סניף שהשתנה נמשך במלואו. חודשים סגורים נקראים פעם ביום. כל עוד אין `changes` בקובץ של Buyz, משיכה מלאה לכל היותר פעם בשעה. סניף אחד בכל בקשה, כי משיכה מלאה היא עד 25 קריאות ובתוכנית החינמית של Cloudflare יש 50 לבקשה.
- **cache:** 15 דקות לתקופה שכוללת את היום, 12 שעות לתקופה סגורה. תוצאה עם שגיאה לא נשמרת.
- **השוואה לתקופה מקבילה:** היום מול אותו יום בשבוע שעבר (יום מלא), החודש מול אותם ימים בחודש הקודם, השנה מול אותם ימים בשנה שעברה.
- **עסקה** בסקירה = מסמך הכנסה או תשלום בלי מסמך, לפי סעיף 5.
- **מצב (2026-12-28):** החישוב הושווה לשאילתה של סעיף 5 על מסד מקומי עם נתונים מומצאים. עוד לא נבדק מול המסד האמיתי. מסכים 2 עד 6 עוד לא נבנו.
