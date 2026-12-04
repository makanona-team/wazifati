// 4.0.22: مكتبة اختبارات من إعلانات حقيقية أخطأ فيها النظام. أضف كل حالة جديدة هنا.
// keep: أسطر يجب أن تبقى • drop: أسطر يجب أن تُحذف • title: يجب أن يحتويه العنوان • ok: يجب أن يُقبل كإعلان
export const CASES = [
  {
    name: 'آدم: تابع منصة … للوظائف 👇 + عنوان بلغتين',
    text: `📢 إعلان شاغر وظيفي | Vacancy Announcement\nالمسمى الوظيفي | Position:\nمسؤول/ة حماية (Protection Officer)\nمكان العمل | Location:\n📍 دير الزور، سوريا (Deir ez-Zor, Syria)\n🔗 للتفاصيل والتقديم | For details and application:\nhttps://forms.gle/Fb8XKU2yVFYMfNUG9\n#شواغر_وظيفية #فرص_عمل #Vacancy #Jobs #Syria\nتابع منصة آدم للوظائف على تيليجرام 👇\nhttps://t.me/adamjobs\nتابع منصة آدم للوظائف على واتساب 👇\nhttps://whatsapp.com/channel/xyz`,
    keep: ['https://forms.gle/Fb8XKU2yVFYMfNUG9', 'دير الزور'], drop: ['تابع منصة آدم', '#شواغر_وظيفية', 't.me/adamjobs'], title: 'Protection Officer', ok: true,
  },
  {
    name: 'PIN: ترويج عالق بإعلان مكتمل + سطر «منظمةPIN»',
    text: `منظمةPIN\n\nموظفي يوميات\nالاختصاصات المطلوبة\n(الأمن الغذائي والتغذية-المراقبة والتقييم-الري والاصحاح-التعافي الاقتصادي وتطوير الأسواق-التعليم والحماية-اللوجستي والمشتريات الموارد البشرية-الأمن والسلامة والوصول-العلاقات العامة)\n|📝 آخر موعد للتقديم: 31-12-2026\n|🏢 دمشق،حلب،ادلب،حماة،ديرالزور،الرقة\n|🌐 الرابط:\nhttps://airtable.com/appzL0zUekg5s2k3L/shr4SMihqqfOZAYOb\n\n⬅️ كن أول من يعرف بالفرص والوظائف الشاغرة وتابع بوابة الوظائف السورية على  واتساب:\nhttps://whatsapp.com/channel/0029VbAeAEXJkK7D7JfFbX0g\n\nتليغرام\nhttps://t.me/JobsPortal1\nمع تمنياتنا للجميع بالتوفيق والنجاح`,
    keep: ['airtable.com', 'آخر موعد'], drop: ['كن أول من يعرف', 'JobsPortal1', 'whatsapp.com/channel', 'مع تمنياتنا'], title: 'موظفي يوميات', ok: true,
  },
  {
    name: 'مهندسين: وسوم في أول السطر',
    text: `#محافظات #مهندسين  فرص عمل مهندسين للعمل في إنشاء محطات توليد الكهرباء في سوريا\nUCC Holding is hiring electrical and mechanical engineers for power plants.\nPriority will be given to Syrian professionals.\nSend your CV to: m.alhiassah@uccholding.com\nPlease share this opportunity.`,
    keep: ['m.alhiassah@uccholding.com'], drop: [], title: 'فرص عمل مهندسين', ok: true,
  },
  {
    name: 'أسطر تقديم حقيقية يجب ألا تُحذف',
    text: `مطلوب محاسب لشركة في حلب\nخبرة سنتين\nتابع التقديم عبر الرابط التالي\nhttps://forms.gle/abc\nللتواصل واتساب 0999123456\nآخر موعد 2026-12-30`,
    keep: ['تابع التقديم عبر الرابط', '0999123456', 'forms.gle/abc'], drop: [], title: 'محاسب', ok: true,
  },
  // 4.1: إعلانات BARD: فقرة «من نحن» كانت تصنّف «مدرب حلاقة» حماية ومتابعة ومياه، وتجعل العنوان «من نحن»، وتضيف كل محافظات الشمال الشرقي
  {
    name: 'BARD: مدرب صيانة الموبايل (هاشتاغ ملتصق بالمسمى)',
    text: `#اعلان_وظيفة:مدرب/ة صيانة الموبايل\n#من_نحن:\nمؤسسة بكرا أحلى للإغاثة والتنمية _ BARD\nهي مؤسسة غير ربحية غير حكومية ومستقلة تعمل في مجالات الحماية وإدارة الحالة والمياه والإصحاح والمتابعة والتقييم في شمال شرق سوريا.\n#المهام:\n- تدريب المستفيدين على صيانة الهواتف\n#مكان_العمل: الحسكة\nللتقديم: https://forms.gle/a1`,
    title: 'مدرب صيانة الموبايل', specs: ['livelihoods'], nospecs: ['meal', 'wash', 'protection', 'admin'], govs: 'hasakah', ok: true,
  },
  {
    name: 'BARD: مدرب الحلاقة بلا # (كان العنوان «من نحن»)',
    text: `اعلان_وظيفة: مدرب/ة الحلاقة الرجالية\n#من_نحن:\nمؤسسة بكرا أحلى للإغاثة والتنمية _ BARD\nهي مؤسسة غير ربحية غير حكومية ومستقلة تعمل في مجالات الحماية وإدارة الحالة والمياه والإصحاح والمتابعة والتقييم في شمال شرق سوريا.\nالمهام:\nتدريب الشباب على الحلاقة\nالحسكة\nللتقديم https://forms.gle/a2`,
    title: 'مدرب الحلاقة الرجالية', specs: ['livelihoods'], nospecs: ['meal', 'wash', 'protection', 'admin'], govs: 'hasakah', ok: true,
  },
  {
    name: 'متابعة وتقييم بالعربي والإنجليزي',
    text: `تعلن منظمة شفق عن حاجتها إلى مسؤول متابعة وتقييم MEAL Officer في دير الزور\nالمهام: جمع البيانات وتحليلها\nللتقديم https://forms.gle/a3`,
    specs: ['meal'], nospecs: ['admin'], govs: 'deirezzor', ok: true,
  },
  {
    name: 'مهندس صرف صحي: WASH وهندسة لا صحة',
    text: `مطلوب مهندس صرف صحي في الحسكة للعمل مع منظمة\nللتقديم https://forms.gle/a5`,
    specs: ['wash', 'engineering'], nospecs: ['health'], ok: true,
  },
  {
    name: 'عامل نظافة: خدمات لا WASH',
    text: `مطلوب عامل نظافة لمكتب منظمة في الرقة\nللتواصل واتساب 0999999999`,
    specs: ['drivers'], nospecs: ['wash'],
  },
  {
    name: '«للمقابلة» لا تعني قابلة (صحة)',
    text: `تعلن جمعية عن حاجتها لمحاسب\nالمهام: إعداد التقارير المالية\nسيتم التواصل مع المقبولين للمقابلة\nدير الزور للتقديم https://forms.gle/a6`,
    specs: ['finance'], nospecs: ['health'], ok: true,
  },
  {
    name: 'UNICEF: ذيل «وبإمكانكم متابعة قناتنا على واتساب» يُحذف (واتساب ليست وسيلة تقديم)',
    text: `#عدة_محافظات\n📢 فرصة عمل لدى اليونيسف – سوريا\nتعلن منظمة اليونيسف عن حاجتها لتعيين مسؤول/ة السياسات الاجتماعية\n📍 أماكن العمل: دمشق، حلب\nإجادة اللغتين العربية والإنجليزية.\nhttps://jobs.unicef.org/jobs/batch-recruitment\nللمزيد من فرص العمل والدورات التدريبية والمناقصات تابعونا على تلغرام :\nhttps://t.me/wazafne175\nوبإمكانكم متابعة قناتنا على واتساب :\nhttps://whatsapp.com/channel/0029VaBZ63W1yT294EIjjP0d`,
    keep: ['jobs.unicef.org', 'اليونيسف'], drop: ['t.me/wazafne175', 'whatsapp.com/channel', 'متابعة قناتنا', 'للمزيد من فرص العمل'], ok: true,
  },
];
