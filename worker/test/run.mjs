// يُشغَّل قبل كل نشر للخادم: node worker/test/run.mjs — يفشل النشر إن رجع خطأ قديم
import { cleanPromo, classify, jobScore } from '../src/classify.js';
import { CASES } from './cases.mjs';
let bad = 0;
for (const t of CASES) {
  const out = cleanPromo(t.text);
  const c = classify(out, { now: new Date('2026-12-01') });
  const js = jobScore(out, c, {});
  const errs = [];
  for (const k of t.keep || []) if (!out.includes(k)) errs.push('حُذف ما يجب أن يبقى: ' + k);
  for (const d of t.drop || []) if (out.includes(d)) errs.push('بقي ما يجب حذفه: ' + d);
  if (t.title && !String(c.title).includes(t.title)) errs.push(`العنوان «${c.title}» لا يحتوي «${t.title}»`);
  if (t.ok && js.verdict === 'reject') errs.push('رُفض الإعلان: ' + js.why.join('، '));
  for (const sp of t.specs || []) if (!c.specs.includes(sp)) errs.push(`الاختصاص «${sp}» ناقص (المصنَّف: ${c.specs.join(',')})`);
  for (const sp of t.nospecs || []) if (c.specs.includes(sp)) errs.push(`اختصاص خاطئ «${sp}» (المصنَّف: ${c.specs.join(',')})`);
  if (t.govs && c.govs.join(',') !== t.govs) errs.push(`المحافظة «${c.govs.join(',')}» بدل «${t.govs}»`);
  if (errs.length) { bad++; console.log('❌ ' + t.name + '\n   ' + errs.join('\n   ')); } else console.log('✅ ' + t.name);
}
if (bad) { console.log(`\n${bad} حالة فشلت`); process.exit(1); }
console.log(`\nكل الحالات (${CASES.length}) ناجحة`);
