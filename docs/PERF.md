# ביצועים ותקציבי Bundle — TomerSalary (שכר+)

עודכן בשלב 4 (`2026-12-30`). נמדד אוטומטית בכל ריצת CI דרך `npm run perf` (`scripts/perf-budget.mjs`).

## תקציבי gzip (רמת דחיסה 9) ותוצאות מדידה בפועל (`2026-12-30`)
| מדד | מדוד בפועל (gzip) | גודל גולמי (raw) | תקציב | סטטוס |
| --- | --- | --- | --- | --- |
| HTML ראשוני (`dist/index.html`) | `0.97 KB` | `2.42 KB` | `≤ 15 KB` | עבר |
| JS ראשוני (`index.js` + `theme-init.js`) | `90.91 KB` | `333.25 KB` | `≤ 350 KB` | עבר |
| CSS ראשוני (`index.css`) | `11.48 KB` | `69.01 KB` | `≤ 60 KB` | עבר |
| סה״כ JS כולל Firebase ו-lazy chunks | `327.08 KB` | `1,147.00 KB` | `≤ 350 KB` | עבר |

### פירוט lazy chunks (gzip level 9)
- `assets/annualAuditView-*.js`: `6.95 KB` gz (`26.50 KB` raw)
- `assets/lawGuideView-*.js`: `6.90 KB` gz (`24.21 KB` raw)
- `assets/preferredWorkView-*.js`: `6.02 KB` gz (`21.48 KB` raw)
- `assets/sampleData-*.js`: `0.91 KB` gz (`3.73 KB` raw)
- `assets/firebase-core-*.js`: `64.96 KB` gz (`214.83 KB` raw)
- `assets/firebase-firestore-*.js`: `150.42 KB` gz (`523.00 KB` raw)

## פיצול קוד (Lazy Loading) שכבר קיים
- `src/views/preferredWorkView.js` — נטען דינמית רק בלשונית מועדפת.
- `src/views/lawGuideView.js` — נטען דינמית רק בלשונית חוקי עבודה / קבועי מס.
- `src/views/annualAuditView.js` — נטען דינמית רק בלשונית שנתי ותלוש.
- `src/lib/sampleData.js` — נטען דינמית רק בעת טעינת משמרות לדוגמה.
- `firebase/app` + `firebase/auth` (`firebase-core`) ו-`firebase/firestore` (`firebase-firestore`) — נטענים באופן אסינכרוני רק כש-Firebase מוגדר.

## אופליין (PWA)
בעת בנייה, פלאגין Vite ב-`vite.config.js` פולט `dist/asset-manifest.json` עם כל קבצי `.js` ו-`.css` הבנויים. ב-`public/sw.js` (`sachar-pwa-v5`), שלב `install` שומר את מעטפת האפליקציה וגם את כל ה-assets מתוך `asset-manifest.json` כך שמשתמש חוזר יקבל אפליקציה מלאה באופליין כולל לשוניות lazy.

## פער מתועד: Playwright E2E
בדיקות E2E באמצעות Playwright לא נוספו בשלב זה כדי שלא להוסיף תלויות כבדות (`@playwright/test`) ודפדפני Chromium ל-`package.json` / `package-lock.json` ול-CI. בשלב הבא מומלץ להוסיף Playwright כ-workflow נפרד הממוקד בנתיבי אמת: פתיחת משמרת מ-shortcut, שמירה וטעינה מחדש באופליין, השוואת תלוש, ו-dialog focus trap.
