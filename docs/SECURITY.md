# אבטחה — TomerSalary (שכר+)

עודכן בשלב 4 (`2026-12-30`). מסמך זה מתאר את אמצעי האבטחה בקוד ואת צעדי ההקשחה הנדרשים ב-Firebase / Google Cloud Console.

## מצב נוכחי בקוד (מאומת)
- **כללי Firestore (`firestore.rules`):** גישה לבעל האפליקציה בלבד (`request.auth.uid == userId` + `email_verified == true` + `email == '148tomer@gmail.com'`), אימות סכימה וטווחים לכל שדה (`meta/settings`, `shifts`, `templates`), אימות מפתחות-שהשתנו-בלבד בעדכוני הגדרות, ודחיית ברירת מחדל (`allow read, write: if false`).
- **CSP ומניעת XSS (`index.html`, `src/lib/escape.js`):**
  - מדיניות `Content-Security-Policy` מוגדרת ב-`<meta>` ללא `'unsafe-inline'` או `'unsafe-eval'` ב-`script-src`, עם `object-src 'none'`, `base-uri 'self'` ו-`form-action 'self'`.
  - סקריפט אתחול ערכת הנושא (`public/theme-init.js`) נטען כקובץ חיצוני (ללא inline script ב-`dist/index.html`).
  - כל שדות הטקסט מהמשתמש/ייבוא/ענן עוברים דרך `escapeHtml` המשותף (`src/lib/escape.js`) וקישורים חיצוניים מאומתים ב-`safeHttpsUrl` (`https:` בלבד).
  - ב-`scripts/lint.mjs` קיימת בדיקת CI האוסרת `insertAdjacentHTML`, `outerHTML`, `document.write`, `eval`, `new Function`, ומדווחת על כל השמת `.innerHTML` בקוד.
- **סודות / מפתחות API:** אין מפתח Gemini API או מפתחות `AIza...` בקוד המעוקב; הגדרות Firebase מוזרקות דרך משתני סביבה `VITE_FIREBASE_*` ב-CI (ונסרקות בכל ריצה).
- **אבחון שגיאות (`src/lib/diagnostics.js`):** דוח האבחון שניתן להעתיק ממסך השחזור אינו כולל שכר, משמרות, הערות, אימייל או UID, ומצנזר דפוסים של אימייל/סכומי `₪`/מפתחות.
- **Firebase App Check:** **לא מופעל ולא מאותחל בקוד** נכון לעכשיו (לא הוגדר מפתח אתר reCAPTCHA ב-`.env.example` או ב-CI). אין לטעון שאכיפת App Check פעילה עד לביצוע השלבים למטה.

## צעדים לביצוע ב-Firebase Console וב-Google Cloud Console (תומר)

### 1. הפעלת App Check (ניטור ← אכיפה)
1. היכנס ל-**Firebase Console → Build → App Check**.
2. לחץ על **Register** עבור אפליקציית ה-Web ובחר **reCAPTCHA Enterprise** (או reCAPTCHA v3).
3. הוסף את מפתח האתר (`site key`) כמשתנה סביבה `VITE_FIREBASE_APPCHECK_SITE_KEY` ב-GitHub Actions (וב-.env מקומי) ולאחר מכן הוסף את אתחול `initializeAppCheck` בקוד (`src/lib/firebaseService.js`).
4. הפעל **Cloud Firestore** במצב **Monitor** (ללא אכיפה) למשך מספר ימים כדי לוודא שכל הבקשות החוקיות מהדפדפן ומה-PWA מזוהות כמאומתות.
5. רק לאחר שהגרף מראה אפס בקשות חוקיות לא-מאומתות, העבר ל-**Enforce** עבור Cloud Firestore.

### 2. ספקי הזדהות (Authentication)
1. היכנס ל-**Firebase Console → Authentication → Sign-in method**.
2. ודא שרק **Google** מופעל (`Enabled`).
3. כבה (`Disable`) כל ספק אחר שאינו בשימוש (Email/Password, Anonymous, Phone וכו׳).

### 3. דומיינים מורשים (Authorized domains)
1. ב-**Firebase Console → Authentication → Settings → Authorized domains**, השאר רק את הדומיינים הנחוצים:
   - `localhost` (לפיתוח מקומי)
   - `<your-project>.firebaseapp.com`
   - דומיין ה-GitHub Pages שלך (למשל `<username>.github.io`)
2. הסר כל דומיין זמני או ישן שאינו בשימוש.

### 4. הגבלת מפתח ה-API (Google Cloud Console)
1. היכנס ל-**Google Cloud Console → APIs & Services → Credentials** ובחר את מפתח ה-API של אפליקציית ה-Web.
2. תחת **Application restrictions**, בחר **Websites (HTTP referrers)** והוסף:
   - `https://<username>.github.io/TomerSalary/*`
   - `https://<your-project>.firebaseapp.com/*`
   - `http://localhost:*/*` (רק אם נדרש לפיתוח מקומי)
3. תחת **API restrictions**, הגבל ל-**Restrict key** ובחר רק את השירותים הנדרשים:
   - Identity Toolkit API
   - Token Service API
   - Cloud Firestore API
   - Firebase Installations API (ו-Firebase App Check API לאחר ההפעלה)

## פערים מתועדים
- **סנכרון ענן להיסטוריית השוואות תלוש (`payslipAudit`):** בשלב זה השוואות התלוש נשמרות ב-`localStorage` ובקובץ הגיבוי (JSON v4), ולא בסאב-קולקשן נפרד ב-Firestore, כדי להימנע משינוי סכימה הדורש פריסה מחדש של `firestore.rules`. ניתן להוסיף `users/{userId}/payslipAudits/{monthKey}` בסבב הבא לאחר פריסת כללי האבטחה המעודכנים.
