// تصنيف إعلانات الوظائف بالكلمات المفتاحية (مجاني، بدون ذكاء اصطناعي).
// يستخرج: هل هو إعلان وظيفة، المسمى، الجهة، المحافظات، الاختصاصات، نوع الجهة، موعد الإغلاق، رابط التقديم.

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '')   // تشكيل وتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
}

// كلمة عربية/إنكليزية تُطابق كجزء من كلمة للعربية (بسبب ال، و، ب…) وككلمة كاملة للإنكليزية القصيرة.
function rx(list) {
  const parts = list.map(w => {
    let word = norm(w).trim(), end = false;
    if (word.endsWith('$')) { end = true; word = word.slice(0, -1); }
    const n = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*[-_]?\\s*');
    if (!/^[a-z0-9]/.test(word)) return n;              // عربي: يطابق داخل الكلمة (ال، و، ب…)
    return '\\b' + n + (end || word.length <= 4 ? '\\b' : '');   // إنكليزي: بداية كلمة
  });
  return new RegExp(parts.join('|'), 'i');
}

// ===== الاختصاصات =====
// 4.1: قاموس من ثلاث طبقات لكل اختصاص:
//   • كلمة عادية = «مؤكدة» (مسمى وظيفي أو مصطلح خاص بالاختصاص)
//   • «~كلمة» = «مساندة» (عامة، تظهر في إعلانات أخرى): في المسمى تُحسب إلا إذا ظهرت كلمة نفي، وفي نص الإعلان وزنها نصف
//   • القائمة الرابعة = كلمات نفي: تُسقط الكلمة المساندة (مثال: «صحي» في «مهندس صرف صحي» ليست صحة)
export const SPECS = [
  ['admin', 'إدارة وموارد بشرية', [
    'موارد بشريه', 'الموارد البشريه', 'شوون الموظفين', 'شوون العاملين', 'مسوول اداري', 'موظف اداري', 'مساعد اداري', 'مساعده اداريه', 'مسوول اداريه', 'اداري مكتب', 'مدير مكتب', 'سكرتير', 'سكرتاريه',
    'موظف استقبال', 'موظفه استقبال', 'مسوول توظيف', 'تعيينات', 'ارشيف', 'ارشفه', 'مدخل بيانات', 'ادخال بيانات', 'مسوول شوون',
    'human resource', 'hr', 'hr officer', 'hr assistant', 'hr manager', 'hr specialist', 'admin officer', 'admin assistant', 'administrative', 'administrat', 'office manager', 'office assistant',
    'receptionist', 'secretary', 'recruit', 'talent acquisition', 'data entry', 'archiv', 'personnel', 'payroll officer',
    '~اداري', '~اداريه', '~admin', '~توظيف', '~استقبال'], []],
  ['finance', 'مالية ومحاسبة', [
    'محاسب', 'محاسبه', 'المحاسبه', 'مسوول مالي', 'مدير مالي', 'موظف مالي', 'مساعد مالي', 'مسوول الحسابات', 'قسم الحسابات', 'مدقق', 'خزينه', 'امين صندوق', 'ضرايب', 'مسك دفاتر',
    'finance', 'financial', 'accountant', 'accounting', 'audit', 'cashier', 'treasury', 'bookkeep', 'finance officer', 'grant accountant', 'payroll', 'tax$',
    '~المالي', '~ماليه', '~رواتب', '~budget', '~صندوق', '~حسابات', '~تدقيق'], ['صندوق الامم', 'صندوق السكان', 'unfpa']],
  ['logistics', 'مشتريات ولوجستيك ومستودعات', [
    'مشتريات', 'مسوول مشتريات', 'مسوول لوجستي', 'لوجست', 'مستودع', 'امين مستودع', 'امين مخزن', 'مخازن', 'سلسله التوريد', 'سلاسل الامداد', 'تخليص جمركي', 'مخلص جمركي', 'نقل وشحن', 'شحن بحري', 'اسطول',
    'procurement', 'logistic', 'supply chain', 'supply officer', 'warehouse', 'storekeeper', 'store keeper', 'fleet', 'purchas', 'inventory', 'freight', 'shipping', 'customs clearance',
    '~توريد', '~شحن', '~مخزن', '~stock'], []],
  ['meal', 'متابعة وتقييم MEAL', [
    'متابعه وتقييم', 'المتابعه والتقييم', 'رصد وتقييم', 'الرصد والتقييم', 'رصد ومتابعه', 'مساءله', 'المساءله', 'جوده البرامج', 'مسوول متابعه', 'موظف متابعه', 'مساعد متابعه', 'جمع بيانات', 'جامع بيانات', 'جامعي بيانات',
    'تحليل بيانات', 'محلل بيانات', 'ادارة المعلومات', 'اداره المعلومات', 'مراقب ميداني', 'باحث ميداني', 'مسح ميداني', 'تقييم احتياجات', 'الشكاوي والملاحظات',
    'meal', 'm&e', 'm & e', 'monitoring and evaluation', 'monitoring & evaluation', 'monitoring officer', 'meal officer', 'meal assistant', 'evaluation officer', 'accountability', 'cfm', 'aap',
    'information management', 'im officer', 'enumerator', 'data analyst', 'data collector', 'data officer', 'tpm', 'third party monitoring', 'research officer', 'researcher', 'needs assessment', 'kobo', 'power bi',
    '~monitoring', '~evaluation', '~تقييم', '~متابعه', '~survey', '~مسح', '~بيانات'], ['متابعه المرضي', 'متابعه الحالات', 'مدخل بيانات', 'ادخال بيانات', 'data entry', 'قواعد بيانات', 'database']],
  ['protection', 'حماية وإدارة حالة', [
    'حمايه الطفل', 'حمايه الطفوله', 'مسوول حمايه', 'موظف حمايه', 'مساعد حمايه', 'العنف القايم', 'العنف المبني', 'اداره الحاله', 'اداره حاله', 'مدير حاله', 'مدير الحاله', 'دعم نفسي', 'نفسي اجتماعي',
    'اخصايي اجتماعي', 'اخصايي نفسي', 'باحث اجتماعي', 'مساحه امنه', 'تمكين المراه', 'ذوي الاعاقه', 'مرافقه قانونيه', 'رصد الحمايه',
    'child protection', 'protection officer', 'protection assistant', 'gbv', 'case manag', 'case worker', 'caseworker', 'psychosocial', 'pss', 'mhpss', 'social worker', 'safeguarding', 'legal aid',
    'safe space', 'women empowerment', 'disability inclusion', 'psea',
    '~حمايه', '~protection', '~gender', '~نوع اجتماعي', '~اطفال'], ['معلم', 'teacher', 'روضه', 'رياض اطفال', 'طب اطفال', 'طبيب اطفال']],
  ['health', 'صحة وتغذية', [
    'طبيب', 'طبيبه', 'صيادل', 'صيدل', 'ممرض', 'ممرضه', 'تمريض', 'مخبر', 'فني مخبر', 'اشعه', 'تخدير', 'تغذيه', 'اخصايي تغذيه', 'قابله قانونيه', 'مشفي', 'مستشفي', 'مستوصف', 'عياده', 'اسعاف', 'جراح', 'طب اسنان', 'اسنان',
    'لقاح', 'مثقف صحي', 'توعيه صحيه', 'عامل صحي', 'صحه مجتمعيه', 'علاج فيزيايي', 'صحه انجابيه', 'رعايه صحيه',
    'doctor', 'physician', 'nurse', 'midwi', 'pharmac', 'laborator', 'radiolog', 'nutrition', 'clinic', 'hospital', 'anesthe', 'surgeon', 'paramedic', 'dentist', 'dental', 'epidemiolog', 'vaccin',
    'cmam', 'iycf', 'chw', 'community health', 'physiotherap', 'medical officer',
    '~صحه', '~صحي', '~health', '~medical'], ['صرف صحي', 'اصحاح', 'sanitation', 'صحي وبيئي', 'تامين صحي', 'health insurance']],
  ['wash', 'مياه وإصحاح WASH', [
    'اصحاح', 'صرف صحي', 'مياه الشرب', 'شبكات المياه', 'شبكه المياه', 'محطه مياه', 'محطات المياه', 'محطه ضخ', 'معالجه المياه', 'تحليه', 'مهندس مياه', 'فني مياه', 'ابار مياه', 'تعزيز النظافه', 'ترويج النظافه', 'توعيه بالنظافه',
    'wash', 'sanitation', 'hygiene promot', 'water supply', 'water and sanitation', 'water engineer', 'water treatment', 'wash officer', 'wash engineer',
    '~مياه', '~water', '~نظافه', '~hygiene'], ['عامل نظافه', 'عمال نظافه', 'عامله نظافه', 'cleaner', 'cleaning', 'مياه معدنيه']],
  ['livelihoods', 'سبل عيش وأمن غذائي وزراعة', [
    'سبل العيش', 'سبل عيش', 'امن غذايي', 'الامن الغذايي', 'زراع', 'بيطر', 'ثروه حيوانيه', 'مهندس زراعي', 'ارشاد زراعي', 'دواجن', 'تمكين اقتصادي', 'نقد مقابل العمل', 'منح صغيره', 'مشاريع صغيره', 'سلاسل القيمه',
    'تدريب مهني', 'حرف يدويه', 'حلاق', 'حلاقه', 'خياط', 'خياطه', 'صيانه موبايل', 'صيانه الموبايل', 'صيانه جوالات', 'صيانه الجوال', 'صيانه الهواتف', 'تجميل', 'كوافير', 'نجار', 'حداده', 'تطريز',
    'livelihood', 'food security', 'fsl', 'agricultur', 'agronom', 'veterinar', 'livestock', 'poultry', 'cash transfer', 'cash assistance', 'cash for work', 'cva', 'economic recovery', 'early recovery',
    'small business', 'small grants', 'value chain', 'vocational', 'tvet', 'tailor', 'sewing', 'barber', 'hairdress', 'beauty', 'carpent', 'blacksmith',
    '~مهني', '~مهنيه', '~غذايي'], ['سلامه مهنيه', 'خبره مهنيه', 'مهنيه عاليه']],
  ['education', 'تعليم', [
    'معلم', 'معلمه', 'مدرس', 'مدرسه لغه', 'تربوي', 'روضه', 'رياض اطفال', 'مرشد نفسي', 'مرشد تربوي', 'ميسر', 'محو اميه', 'مدرب', 'مدربه', 'محاضر', 'مشرف تربوي', 'تعليم غير رسمي',
    'teacher', 'education', 'tutor', 'instructor', 'facilitator', 'trainer', 'lecturer', 'education officer', 'teaching',
    '~تعليم', '~مدرسه', '~school', '~learning'], ['حارس', 'عامل', 'سايق', 'تعليم جامعي', 'e-learning']],
  ['engineering', 'هندسة ومأوى وإعادة تأهيل', [
    'مهندس', 'هندس', 'مشرف موقع', 'مراقب فني', 'اعاده تاهيل', 'كهربا', 'ميكانيك', 'مهندس مدني', 'هندسه مدنيه', 'معماري', 'لحام', 'مضخات', 'تكييف', 'خرسانه', 'انشايي', 'رسم هندسي', 'مكتب فني', 'جداول الكميات', 'مساح اراضي', 'مساح طبوغرافي',
    'engineer', 'engineering', 'shelter', 'rehabilitation', 'site supervisor', 'surveyor', 'civil engineer', 'mechanical', 'electrical', 'architect', 'quantity', 'autocad', 'welding', 'pumps', 'hvac',
    'concrete', 'structural', 'asme', 'boq',
    '~انشاء', '~ترميم', '~construction', '~infrastructure', '~nfi', '~بنيه تحتيه', '~مواد بناء', '~كميات'], ['مساحه امنه']],
  ['oil', 'نفط وطاقة', [
    'نفط', 'بترول', 'الغاز', 'غاز طبيعي', 'طاقه شمسيه', 'طاقه متجدده', 'مصفاه', 'حفر ابار', 'محطه توليد', 'سلامه مهنيه', 'خزانات نفط', 'خطوط انابيب', 'انابيب نفط', 'مفتش لحام', 'ابار نفط', 'حقل نفطي', 'حقول نفطيه',
    'oil', 'petroleum', 'gas', 'solar', 'refiner', 'drilling', 'power plant', 'hse', 'api 650', 'api 653', 'api 1104', 'api std', 'pipeline', 'welding inspector', 'wellhead', 'renewable',
    '~الطاقه', '~energy', '~حقول'], []],
  ['it', 'تقنية معلومات واتصالات وبرمجة', [
    'تقنيه معلومات', 'تكنولوجيا المعلومات', 'برمج', 'مطور', 'دعم فني', 'مهندس شبكات', 'فني شبكات', 'مصمم جرافيك', 'مصمم مواقع', 'امن معلومات', 'قواعد بيانات',
    'it officer', 'it assistant', 'it support', 'it specialist', 'ict', 'developer', 'software', 'programmer', 'system admin', 'sysadmin', 'frontend', 'front-end', 'backend', 'back-end', 'full stack', 'fullstack',
    'flutter', 'android', 'ios', 'devops', 'database', 'cyber', 'ui/ux', 'ux', 'graphic design', 'web developer', 'python', 'javascript', 'php', 'laravel', 'qa engineer',
    '~شبكات', '~network', '~web', '~تصميم', '~اتصالات', '~حاسوب', '~كمبيوتر'], ['تصميم داخلي', 'تصميم انشايي', 'تصميم معماري', 'شبكات المياه', 'شبكه المياه', 'شبكات الصرف', 'شبكات الكهرباء', 'شبكات الحمايه', 'استخدام الحاسوب', 'استخدام الكمبيوتر', 'computer skills']],
  ['management', 'إدارة برامج وتنسيق', [
    'مدير مشروع', 'مدير برنامج', 'مدير برامج', 'مدير منطقه', 'مدير قطاع', 'اداره مشاريع', 'اداره المشاريع', 'مسوول مشروع', 'مسوول برنامج', 'شراكات', 'كتابه مقترحات', 'تطوير اعمال', 'قايد فريق', 'رييس قسم',
    'project manager', 'programme manager', 'program manager', 'area manager', 'country director', 'team leader', 'team lead', 'partnership', 'grants', 'business development', 'project officer',
    'program officer', 'programme officer', 'project coordinator', 'program coordinator', 'field coordinator', 'deputy director', 'head of',
    '~منسق', '~منسقه', '~coordinator', '~director', '~proposal'], ['منسق تعليم', 'منسق حمايه']],
  ['media', 'إعلام وتواصل وترجمة', [
    'صحفي', 'مسوول تواصل', 'التواصل الخارجي', 'علاقات عامه', 'مونتاج', 'صانع محتوي', 'كاتب محتوي', 'ترجم', 'مترجم', 'مناصره', 'مصور', 'مذيع', 'مراسل صحفي', 'سوشال ميديا', 'تواصل اجتماعي',
    'communications officer', 'communication officer', 'communications manager', 'journalist', 'photograph', 'content creator', 'content writer', 'copywrit', 'translat', 'interpret', 'advocacy',
    'public relation', 'social media', 'videograph', 'video editor', 'media officer',
    '~اعلام', '~تصوير', '~media', '~video', '~marketing'], ['اعلام المستفيدين']],
  ['legal', 'قانون', [
    'محامي', 'محاميه', 'قانوني', 'قانونيه', 'مستشار قانوني', 'امتثال', 'عقود', 'شوون قانونيه',
    'lawyer', 'legal', 'law$', 'compliance', 'paralegal', 'attorney', 'contracts officer',
    '~حقوق'], ['حقوق الانسان', 'حقوق الطفل', 'حقوق المراه']],
  ['drivers', 'سائقون وحراسة وخدمات', [
    'سايق', 'سايقه', 'حارس', 'حراسه', 'عامل نظافه', 'عمال نظافه', 'عامله نظافه', 'عامل خدمه', 'طباخ', 'فني صيانه', 'كهربايي', 'سباك', 'نادل', 'امن وسلامه', 'ميكانيكي سيارات', 'فني تكييف',
    'driver', 'guard', 'cleaner', 'security officer', 'safety and security', 'cook', 'technician', 'mechanic', 'electrician', 'plumber', 'waiter', 'messenger', 'office boy', 'janitor',
    '~maintenance', '~صيانه', '~مراسل'], ['مدرب', 'صيانه موبايل', 'صيانه الموبايل', 'صيانه جوالات', 'صيانه الجوال', 'صحفي']],
  ['sales', 'مبيعات وتسويق وخدمة عملاء', [
    'مبيعات', 'تسويق', 'مندوب', 'مندوبه', 'خدمه عملاء', 'خدمه الزباين', 'كاشير', 'بايع', 'بايعه', 'مركز اتصال', 'كول سنتر', 'تسويق الكتروني', 'مسوق',
    'sales', 'customer service', 'call center', 'call centre', 'telesales', 'telemarketing', 'retail', 'marketing officer', 'digital marketing', 'e-commerce', 'account manager',
    '~marketing', '~متجر'], []],
  ['training', 'تدريب ومنح وتطوع', [
    'منحه', 'منح دراسيه', 'تطوع', 'متطوع', 'زماله', 'تدريب مجاني', 'دوره مجانيه', 'دورات مجانيه', 'برنامج تدريبي', 'تدريب عملي', 'فرصه تدريب', 'معسكر',
    'internship', 'intern$', 'scholarship', 'fellowship', 'volunteer', 'bootcamp', 'free course', 'training program', 'trainee',
    '~تدريب', '~دوره', '~دورات', '~training', '~course'], ['تدريب مهني']],
].map(([id, name, kw, neg]) => {
  const strong = kw.filter(w => !w.startsWith('~')), weak = kw.filter(w => w.startsWith('~')).map(w => w.slice(1));
  return {
    id, name, re: rx([...strong, ...weak]), sre: rx(strong), wre: weak.length ? rx(weak) : null, neg: neg.length ? rx(neg) : null,
    sw: strong.map(w => rx([w])), ww: weak.map(w => rx([w])),
  };
});

// ===== المحافظات =====
export const GOVS = [
  ['damascus', 'دمشق', ['damascus', 'dimashq']],
  ['rifdimashq', 'ريف دمشق', ['ريف دمشق', 'rural damascus', 'rif dimashq', 'rif damascus', 'دوما', 'جرمانا', 'صحنايا', 'قدسيا', 'الزبداني', 'يبرود', 'النبك', 'الكسوه', 'داريا', 'المعضميه', 'عربين', 'douma', 'jaramana', 'zabadani', 'darayya']],
  ['aleppo', 'حلب', ['حلب', 'aleppo', 'halab', 'منبج', 'عفرين', 'اعزاز', 'مدينه الباب', 'جرابلس', 'كوباني', 'عين العرب', 'السفيره', 'مارع', 'الاتارب', 'دارة عزة', 'manbij', 'afrin', 'azaz', 'a\'zaz', 'al-bab', 'al bab', 'jarablus', 'kobani', 'kobane', 'atareb']],
  ['idlib', 'إدلب', ['ادلب', 'idlib', 'idleb', 'سرمدا', 'الدانا', 'معره مصرين', 'اريحا', 'جسر الشغور', 'حارم', 'سلقين', 'كفر تخاريم', 'اطمه', 'معرة النعمان', 'sarmada', 'dana', 'harem', 'harim', 'salqin', 'atmeh', 'jisr']],
  ['homs', 'حمص', ['حمص', 'homs', 'تدمر', 'القصير', 'الرستن', 'تلكلخ', 'تلبيسه', 'المخرم', 'palmyra', 'tadmur', 'rastan', 'qusayr']],
  ['hama', 'حماة', ['حماه', 'hama', 'hamah', 'مدينه السلميه', 'مصياف', 'محرده', 'السقيلبيه', 'صوران', 'salamiyah', 'salamieh', 'masyaf', 'mhardeh']],
  ['latakia', 'اللاذقية', ['اللاذقيه', 'لاذقيه', 'latakia', 'lattakia', 'jableh', 'جبله', 'القرداحه', 'الحفه']],
  ['tartus', 'طرطوس', ['طرطوس', 'tartus', 'tartous', 'بانياس', 'صافيتا', 'الدريكيش', 'banias', 'baniyas', 'safita']],
  ['daraa', 'درعا', ['درعا', 'daraa', 'dara\'a', 'deraa', 'مدينه نوي', 'بصري الشام', 'مدينه ازرع', 'الصنمين', 'طفس', 'nawa', 'bosra', 'izraa']],
  ['sweida', 'السويداء', ['السويداء', 'سويداء', 'sweida', 'suwayda', 'suwaida', 'swaida', 'as-sweida', 'شهبا', 'صلخد', 'shahba']],
  ['quneitra', 'القنيطرة', ['القنيطره', 'quneitra', 'qunaitra', 'خان ارنبه']],
  ['deirezzor', 'دير الزور', ['دير الزور', 'ديرالزور', 'دير زور', 'deir ez-zor', 'deir ezzor', 'deir-ez-zor', 'deir al-zour', 'deir al zour', 'deir ez zor', 'deirezzor', 'deir-ezzor', 'der ezzor', 'dez', 'الميادين', 'البوكمال', 'هجين', 'الشحيل', 'البصيره', 'العشاره', 'ذيبان', 'الكسره', 'غرانيج', 'الجرذي', 'المريعيه', 'mayadin', 'mayadeen', 'bukamal', 'abu kamal', 'albukamal', 'hajin', 'busayrah', 'thiban', 'diban', 'shuhail', 'kasrah']],
  ['raqqa', 'الرقة', ['الرقه', 'رقه', 'raqqa', 'raqqah', 'rakka', 'الطبقه', 'عين عيسي', 'المنصوره', 'تل ابيض', 'tabqa', 'tabqah', 'ain issa', 'tal abyad', 'tell abyad']],
  ['hasakah', 'الحسكة', ['الحسكه', 'حسكه', 'hasakah', 'hassakeh', 'hasaka', 'al-hasakah', 'hassake', 'hasakeh', 'القامشلي', 'قامشلي', 'عامودا', 'المالكيه', 'ديريك', 'راس العين', 'الشدادي', 'الهول', 'تل تمر', 'الدرباسيه', 'القحطانيه', 'qamishli', 'qamishly', 'qamishlo', 'amuda', 'derik', 'malikiyah', 'ras al-ain', 'ras al ain', 'shaddadi', 'al-hol', 'al hol', 'tal tamer']],
].map(([id, name, kw]) => ({ id, name, re: rx(kw) }));

const DAMASCUS_ONLY = /(?<!ريف\s{0,3})دمشق|(?<!rural\s{0,3})(?<!rif\s{0,3})\bdamascus/i;
const NES = rx(['شمال شرق سوريا', 'شمال شرقي سوريا', 'شمال وشرق سوريا', 'north east syria', 'northeast syria', 'north-east syria', 'nes$', 'ne syria', 'الجزيره السوريه']);
const NWS = rx(['شمال غرب سوريا', 'شمال غربي سوريا', 'north west syria', 'northwest syria', 'north-west syria', 'nws$', 'nw syria']);
const ALL_SYRIA = rx(['جميع المحافظات', 'كافه المحافظات', 'كل المحافظات', 'all governorates', 'various locations', 'multiple locations', 'جميع المناطق السوريه']);
const REMOTE = rx(['عن بعد', 'من المنزل', 'اونلاين', 'remote', 'work from home', 'online', 'freelance', 'فري لانس', 'عمل حر']);
const ABROAD = rx(['غازي عنتاب', 'عنتاب', 'gaziantep', 'antep', 'تركيا', 'turkey', 'türkiye', 'turkiye', 'istanbul', 'اسطنبول', 'هاتاي', 'hatay', 'اورفا', 'urfa', 'اربيل', 'erbil', 'العراق', 'iraq', 'amman', 'الاردن', 'jordan', 'لبنان', 'lebanon', 'بيروت', 'beirut', 'السعوديه', 'saudi', 'الامارات', 'دبي', 'dubai', 'uae', 'قطر', 'qatar', 'الكويت', 'kuwait', 'المانيا', 'germany', 'europe', 'اوروبا', 'مصر', 'egypt',
  // 4.0.24: العراق والأردن ولبنان بمدنها (مثال: استمارة صيادلة ذي قار)
  'ذي قار', 'ذيقار', 'thi qar', 'thiqar', 'الناصريه', 'nasiriyah', 'بغداد', 'baghdad', 'البصره', 'basra', 'الموصل', 'mosul', 'كركوك', 'kirkuk', 'النجف', 'najaf', 'كربلاء', 'كربلا', 'karbala', 'السليمانيه', 'sulaymaniyah', 'دهوك', 'duhok', 'الانبار', 'anbar', 'ميسان', 'الديوانيه', 'بابل', 'نينوي', 'ninewa', 'اقليم كردستان', 'kurdistan region', 'krg', 'اربد', 'irbid', 'الزرقاء', 'zarqa', 'المفرق', 'mafraq', 'الزعتري', 'zaatari', 'البقاع', 'bekaa', 'عكار', 'akkar', 'sidon']);

// ===== نوع الجهة =====
const UN = rx(['الامم المتحده', 'unicef', 'يونيسف', 'اليونيسف', 'unhcr', 'المفوضيه الساميه', 'wfp', 'برنامج الاغذيه', 'undp', 'unfpa', 'who', 'world health organization', 'منظمه الصحه العالميه', 'iom', 'المنظمه الدوليه للهجره', 'ocha', 'unops', 'fao', 'الفاو', 'unrwa', 'الاونروا', 'un-habitat', 'unhabitat', 'unesco', 'unmas', 'united nations', 'ohchr', 'undss', 'un women', 'ilo', 'منظمه العمل الدوليه']);
const NGO = rx(['منظمه', 'جمعيه', 'مؤسسه خيريه', 'هيئه الاغاثه', 'الهلال الاحمر', 'الصليب الاحمر', 'ngo', 'ingo', 'foundation', 'relief', 'humanitarian', 'انساني', 'انسانيه', 'charity', 'international rescue', 'irc', 'nrc', 'norwegian refugee', 'drc', 'danish refugee', 'mercy corps', 'save the children', 'care international', 'world vision', 'oxfam', 'concern worldwide', 'medair', 'msf', 'medecins', 'imc', 'international medical corps', 'people in need', 'pin', 'blumont', 'sams', 'syria relief', 'violet', 'بنفسج', 'shafak', 'شفق', 'bahar', 'بهار', 'ihh', 'goal', 'acted', 'reach initiative', 'impact', 'solidarites', 'premiere urgence', 'acf', 'action against hunger', 'handicap international', 'humanity & inclusion', 'icrc', 'sarc', 'sarc', 'الامانه السوريه للتنميه', 'syria trust', 'creative associates', 'chemonics', 'proximity', 'giz', 'tdh', 'terre des hommes', 'ghiras', 'غراس', 'hihfad', 'حراس', 'hurras', 'qatar charity', 'قطر الخيريه', 'إحسان', 'ihsan', 'mercy-usa', 'uossm', 'syrian forum', 'المنتدي السوري', 'kesk', 'women now', 'ثمار', 'سند', 'non-governmental', 'غير حكوميه', 'nonprofit', 'non-profit']);
const GOV = rx(['وزاره', 'مديريه', 'مكتب المحافظ', 'مسابقه', 'الجهات العامه', 'الجهات الحكوميه', 'الموسسه العامه', 'المؤسسه العامه', 'الشركه العامه', 'الشركه السوريه للنفط', 'مجلس مدينه', 'مجلس محافظه', 'الاداره الذاتيه', 'الاداره المدنيه', 'جامعه دمشق', 'جامعه حلب', 'جامعه الفرات', 'جامعه تشرين', 'جامعه البعث', 'جامعه حمص', 'جامعه حماه', 'مرسوم', 'الحكومه', 'جهه حكوميه', 'ministry', 'directorate', 'municipality', 'government', 'public sector', 'القطاع العام', 'وظيفه حكوميه', 'دوايير الدوله', 'دوائر الدوله', 'مكتب التشغيل']);
const PRIVATE = rx(['شركه', 'مؤسسه', 'مطعم', 'مكتب', 'معمل', 'مصنع', 'متجر', 'صالون', 'مركز', 'فندق', 'مدرسه خاصه', 'مشفي خاص', 'company', 'co.', 'ltd', 'llc', 'group', 'agency', 'startup', 'factory', 'restaurant', 'hotel', 'store', 'shop', 'bank', 'بنك', 'مصرف']);
export const SECTORS = [['un', 'أمم متحدة'], ['ngo', 'منظمات'], ['gov', 'حكومي'], ['private', 'قطاع خاص'], ['unknown', 'غير محدد']];

// ===== هل هو إعلان وظيفة؟ =====
const JOBWORDS = rx(['وظيف', 'شاغر', 'توظيف', 'فرصه عمل', 'فرص عمل', 'فرصه', 'مطلوب', 'تعلن', 'يعلن', 'نبحث عن', 'بحاجه الي', 'عن حاجتها', 'للتقديم', 'التقديم', 'قدم الان', 'السيره الذاتيه', 'سيره ذاتيه', 'الراتب', 'دوام', 'تدريب', 'منحه', 'تطوع', 'مسابقه', 'تعيين', 'vacanc', 'job', 'jobs', 'position', 'hiring', 'we are looking', 'looking for', 'apply', 'deadline', 'closing date', 'cv', 'resume', 'recruit', 'consultan', 'internship', 'scholarship', 'fellowship', 'volunteer', 'role', 'opportunit', 'tender', 'مناقصه', 'عرض سعر', 'rfq', 'rfp']);
const TENDER = rx(['مناقصه', 'عروض اسعار', 'طلب عروض', 'tender', 'rfq', 'rfp', 'request for quotation', 'request for proposal', 'invitation to bid', 'استدراج عروض']);

// ===== التواريخ =====
const AR_MONTHS = [
  ['كانون الثاني', 'يناير', 'جانفي'], ['شباط', 'فبراير', 'فيفري'], ['اذار', 'مارس'], ['نيسان', 'ابريل', 'افريل'], ['ايار', 'مايو', 'ماي'], ['حزيران', 'يونيو', 'جوان'],
  ['تموز', 'يوليو', 'جويليه'], ['اب', 'اغسطس', 'اوت'], ['ايلول', 'سبتمبر'], ['تشرين الاول', 'اكتوبر'], ['تشرين الثاني', 'نوفمبر'], ['كانون الاول', 'ديسمبر'],
];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function monthOf(w) {
  w = norm(w).trim();
  const en = EN_MONTHS.findIndex(m => w.startsWith(m));
  if (en >= 0 && /^[a-z]/.test(w)) return en + 1;
  for (let i = 0; i < 12; i++) for (const n of AR_MONTHS[i]) if (w === norm(n) || w === 'ال' + norm(n)) return i + 1;
  return 0;
}
const AR_MONTH_RX = AR_MONTHS.flat().map(norm).sort((a, b) => b.length - a.length).join('|');

function mk(y, m, d) {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt;
}
function iso(dt) { return dt.toISOString().slice(0, 10); }

/** يقرأ أول تاريخ في نص قصير. now: Date */
export function parseDate(s, now) {
  const t = norm(s);
  let m;
  // 2026-11-30 / 2026/11/30
  if ((m = t.match(/(20\d\d)[\/\-.](\d{1,2})[\/\-.](\d{1,2})/))) return mk(+m[1], +m[2], +m[3]);
  // 30/11/2026  30-11-26  30.11.2026
  if ((m = t.match(/(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(20\d\d|\d\d)(?!\d)/))) {
    let a = +m[1], b = +m[2];
    if (b > 12 && a <= 12) [a, b] = [b, a];   // صيغة أمريكية
    return mk(+m[3], b, a);
  }
  // 30 November 2026 / 30 تشرين الثاني 2026 / 30 Nov
  const reDMY = new RegExp(`(\\d{1,2})\\s*(?:st|nd|rd|th)?\\s*(?:of\\s+)?(?:من\\s+)?(?:شهر\\s+)?([a-z]{3,9}|${AR_MONTH_RX})\\.?\\s*,?\\s*(20\\d\\d)?`);
  if ((m = t.match(reDMY))) {
    const mo = monthOf(m[2]);
    if (mo) return withYear(m[3], mo, +m[1], now);
  }
  // November 30, 2026
  if ((m = t.match(/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(20\d\d)?/))) {
    const mo = monthOf(m[1]);
    if (mo) return withYear(m[3], mo, +m[2], now);
  }
  // 30/11 بدون سنة
  if ((m = t.match(/(?<![\d\/])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d\/])/))) {
    let a = +m[1], b = +m[2];
    if (b > 12 && a <= 12) [a, b] = [b, a];
    return withYear(null, b, a, now);
  }
  return null;
}
function withYear(y, mo, d, now) {
  if (y) return mk(+y, mo, d);
  let dt = mk(now.getUTCFullYear(), mo, d);
  if (dt && dt.getTime() < now.getTime() - 60 * 864e5) dt = mk(now.getUTCFullYear() + 1, mo, d);
  return dt;
}

const DEADLINE_KW = /(اخر موعد|اخر يوم|اخر تاريخ|موعد الاغلاق|تاريخ الاغلاق|موعد اغلاق|تاريخ انتهاء|ينتهي التقديم|يغلق التقديم|اغلاق التقديم|التقديم متاح حتي|التقديم حتي|لغايه|حتي تاريخ|حتي يوم|المهله|deadline|closing date|close date|closing on|closes on|apply before|apply by|last date|application deadline|applications close|end of application|end of applications|due date|end date|expiry date|expires|valid until|open until)/g;

export function findDeadline(text, now) {
  const t = norm(text);
  let best = null, m;
  DEADLINE_KW.lastIndex = 0;
  while ((m = DEADLINE_KW.exec(t))) {
    const seg = t.slice(m.index + m[0].length, m.index + m[0].length + 70);
    const d = parseDate(seg, now);
    if (d && plausible(d, now)) { best = d; break; }
  }
  return best ? iso(best) : '';
}
function plausible(d, now) {
  const diff = (d.getTime() - now.getTime()) / 864e5;
  return diff > -45 && diff < 240;
}

// ===== الروابط =====
const SOCIAL = /(t\.me|telegram\.(me|org)|facebook\.com|fb\.com|fb\.me|instagram\.com|whatsapp\.com|wa\.me|chat\.whatsapp|twitter\.com|x\.com|tiktok\.com|youtube\.com|youtu\.be|linkedin\.com\/(?!jobs))/i;
const APPLYISH = /(airtable\.com|tally\.so|surveymonkey|cognitoforms|formstack|forms\.zohopublic|survey123|arcgis\.com\/share|hirebee|recruitee|breezy\.hr|teamtailor|forms\.gle|docs\.google\.com\/forms|kobo|ee\.kobotoolbox|jotform|typeform|forms\.office|forms\.microsoft|apply|career|recruit|jobs?\b|vacanc|hr\.|bamboohr|workable|lever\.co|greenhouse|smartrecruiters|zoho|oracle|successfactors|taleo|inspira|reliefweb|untalent|impactpool|devex|bayt\.com|linkedin\.com\/jobs|wuzzuf)/i;

export function findApply(text, links = []) {
  const all = [...links, ...(String(text).match(/https?:\/\/[^\s<>"'()\]]+/g) || [])]
    .map(u => u.replace(/[.,،؛;:!?)]+$/, ''))
    .filter(u => /^https?:\/\//i.test(u));
  const nonSocial = all.filter(u => !SOCIAL.test(u));
  const best = nonSocial.find(u => APPLYISH.test(u)) || nonSocial[0];
  if (best) return best;
  const mail = String(text).match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  return mail ? 'mailto:' + mail[0] : '';
}

// ===== المسمى والجهة =====
const GENERIC_LINE = rx(['اعلان وظيفه', 'اعلان عن', 'اعلان توظيف', 'فرصه عمل', 'فرص عمل', 'شاغر وظيفي', 'وظيفه شاغره', 'وظايف شاغره', 'مطلوب للعمل', 'vacancy announcement', 'job announcement', 'job opportunity', 'job vacancy', 'we are hiring', 'hiring', 'new job', 'وظيفه جديده', 'عاجل', 'urgent', 'فرصه', 'رابط التقديم', 'للتقديم']);
const TITLE_LABEL = /(?:^|\n)\s*[^\n\w؀-ۿ]{0,4}\s*(?:المسمي الوظيفي|المسمي|الشاغر الوظيفي|الوظيفه الشاغره|المركز الوظيفي|عنوان الوظيفه|اسم الوظيفه|الوظيفه|الشاغر|المنصب|position title|position|job title|title|vacancy title|vacancy|role|post)\s*[:：\-–—]\s*([^\n]{3,140})/i;
const ORG_LABEL = /(?:^|\n)\s*[^\n\w؀-ۿ]{0,4}\s*(?:اسم المنظمه|المنظمه|الجهه|الجهه المعلنه|اسم الشركه|الشركه|المؤسسه|صاحب العمل|organization|organisation|company|employer|agency|hiring organization)\s*[:：\-–—]\s*([^\n]{2,80})/i;
const ORG_INLINE = /(?:ال)?(منظمه|جمعيه|مؤسسه|شركه|هيئه|مديريه|وزاره)\s+([^\n،,.:؛()\-–]{2,40})/;
const ANN_LABEL = /^(?:اعلان\s*(?:عن\s*)?(?:وظيفه|شاغر|توظيف|فرصه عمل)|وظيفه\s*شاغره|شاغر\s*وظيفي|فرصه\s*عمل|مطلوب\s*(?:للعمل)?|job\s*(?:vacancy|announcement|opening)|vacancy(?:\s*announcement)?|we\s*are\s*hiring)\s*[:：\-–—]\s*(.{3,})$/i;
const ANNOUNCE = /(?:تعلن|يعلن|ترغب|تبحث|يبحث)[^\n]{0,60}?(?:عن حاجتها|عن حاجته|عن توفر|عن وجود|عن فتح باب التقديم|عن|بحاجه)\s*(?:الي|ل|لـ|لشغل)?\s*(?:شاغر|وظيفه|منصب)?\s*([^\n]{3,90}?)(?=\s+(?:في|ب|لدي|ضمن|لمشروع|للعمل)\s|[.،,\n]|$)/;

function cleanLine(s) {
  return String(s || '')
    .replace(/[#*_~`|•●▪️◾◽▫️■□►▶➖➡️⬅️👇👈👉🔹🔸🔶🔷✅☑️✔️📌📍📢📣🔴🟢🔵⭕❗❕‼️💼🗓️📅⏰⏳🌐🔗✨⭐🌟]+/gu, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\-–—:.\s]+|[\-–—:.\s]+$/g, '');
}

// 3.9.1: عنوان «المسمى الوظيفي» في سطر والقيمة في السطر التالي (مثل منشورات وظّفني)
const TITLE_LABEL_ALONE = /^(?:الوظيفه المطلوبه|اسم الشاغر|عنوان الشاغر|المسمي الوظيفي المطلوب|الوظيفه المعلن عنها|job position|post title|position name|role title|role|job|المسمي الوظيفي|المسمي|الشاغر الوظيفي|الشاغر|الوظيفه الشاغره|اسم الوظيفه|عنوان الوظيفه|المنصب|المركز الوظيفي|job title|position title|position|vacancy|title)\s*[:：\-–—]?$/i;

// 4.0.18: عنوان ثنائي اللغة «المسمى الوظيفي | Position:» ← كل جزء عنوان حقل
function labelAlone(line) {
  const parts = String(line || '').split(/[|/\\]|(?<=[\u0600-\u06FF])\s+(?=[A-Za-z])|(?<=[A-Za-z])\s+(?=[\u0600-\u06FF])/).map(x => norm(cleanLine(x || ''))).filter(Boolean);
  return parts.length > 0 && parts.every(x => TITLE_LABEL_ALONE.test(x));
}

export function isLabelTitle(t) { return labelAlone(t) || TITLE_LABEL_ALONE.test(norm(cleanLine(t))); }

export function findTitle(text) {
  const raw = String(text);
  const n = norm(raw);
  let m = n.match(TITLE_LABEL);
  if (m) { const t = pickRaw(raw, n, m.index + m[0].indexOf(m[1]), m[1].length); if (!/^[#\d\s\-]+$/.test(t)) return t; }
  const lines = raw.split('\n');
  // 4.1: «#اعلان_وظيفة: مدرب صيانة الموبايل» / «إعلان وظيفة: …» ← ما بعد النقطتين هو المسمى
  for (const ln of lines.slice(0, 5)) {
    const c = cleanLine(ln), am = norm(c).match(ANN_LABEL);
    if (am) { const cn = norm(c), t = cleanLine(cn.length === c.length ? c.slice(cn.length - am[1].length) : am[1]); if (t.length >= 3 && !badTitle(t) && !GENERIC_LINE.test(norm(t))) return shortTitle(t); }
  }
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    if (TITLE_LABEL_ALONE.test(norm(cleanLine(lines[i]))) || labelAlone(lines[i])) {
      for (const nx of lines.slice(i + 1, i + 4)) { const c = cleanLine(nx); if (c.length >= 3 && !/^[#\d\s\-]+$/.test(c)) return shortTitle(c); }
    }
  }
  for (const ln0 of lines.slice(0, 8)) {
    const ln = ln0.replace(/^(\s*#[^\s#]+)+\s*/u, '');   // 4.0.20: «#محافظات #مهندسين فرص عمل…» ← بلا الوسوم
    const c = cleanLine(ln);
    if (c.length < 4 || c.length > 120) continue;
    if (/^[#\d\s\-–.]+$/.test(c)) continue;   // رقم تسلسلي للقناة (مثل 4295 في وظّفني)
    if (TITLE_LABEL_ALONE.test(norm(c)) || labelAlone(ln)) continue;
    if (/^https?:/i.test(c)) continue;
    const cn = norm(c);
    if (GENERIC_LINE.test(cn) && c.length < 45 && !SPECS.some(s => s.re.test(cn))) continue;
    if (/^(السلام|مرحبا|اهلا|صباح|مساء|hello|hi|dear)/i.test(cn)) continue;
    if (/^(ال)?(منظمه|شركه|مؤسسه|جمعيه|هيئه|organization|organisation|company)\s*[^\s]{1,25}$/i.test(cn) && lines.length > 3) continue;   // «منظمةPIN» سطر الجهة وليس المسمى
    if (badTitle(c)) continue;   // 3.9: عنوان فقرة أو اسم مدينة ليس مسمى وظيفياً
    const an = cn.match(ANNOUNCE);
    if (an && an[1].length >= 3) return shortTitle(cleanLine(an[1]));
    return shortTitle(c);
  }
  m = n.match(ANNOUNCE);
  if (m) return pickRaw(raw, n, m.index + m[0].lastIndexOf(m[1]), m[1].length);
  return cleanLine(lines.find(l => cleanLine(l).length > 3) || '').slice(0, 100);
}
// norm لا يغيّر طول النص (استبدال حرف بحرف) عدا حذف التشكيل؛ لذلك نعيد القصّ على النص المطبّع ونرجع للأصل إن تطابق الطول.
function shortTitle(t) {
  if (t.length <= 80) return t;
  const cut = t.search(/\s(closing|deadline|apply|https?:|اخر موعد|آخر موعد|للتقديم)|\.\s/i);
  if (cut > 8) t = t.slice(0, cut);
  return t.length > 100 ? t.slice(0, 97).replace(/\s+\S*$/, '') + '…' : t;
}
function pickRaw(raw, n, start, len) {
  if (raw.length === n.length) return cleanLine(raw.substr(start, len));
  return cleanLine(n.substr(start, len));
}

export function findOrg(text, srcName) {
  const raw = String(text), n = norm(raw);
  let m = n.match(ORG_LABEL);
  if (m) return pickRaw(raw, n, m.index + m[0].indexOf(m[1]), m[1].length).slice(0, 70);
  m = n.match(ORG_INLINE);
  if (m) {
    const s = pickRaw(raw, n, m.index, m[0].length).split(/\s(?:عن|في|تعلن|يعلن|تبحث|بحاجه|بحاجة|لديها|ترغب|تطلب)\s/)[0];
    if (!/^(منظمه|جمعيه|مؤسسه|شركه|هيئه)\s+(دوليه|محليه|انسانيه|غير حكوميه|رايده|كبري|خاصه)$/.test(norm(s))) return s.slice(0, 60);
  }
  const en = raw.match(/\b(UNICEF|UNHCR|WFP|UNDP|UNFPA|WHO|IOM|OCHA|UNOPS|FAO|UNRWA|IRC|NRC|DRC|Mercy Corps|Save the Children|World Vision|Oxfam|CARE|Medair|MSF|IMC|People in Need|PIN|Blumont|SAMS|Syria Relief|Violet|Shafak|GOAL|ACTED|REACH|Concern|Ghiras|Hurras|IHH|Qatar Charity|SARC|ICRC|Syria Trust|Chemonics|Creative Associates|Proximity|GIZ|Tdh|Handicap International|Humanity & Inclusion|Action Against Hunger|Solidarites International|Premiere Urgence|UOSSM|SEMA|SAMS|Bahar|Ihsan|Takaful Al Sham|Hand in Hand for Aid and Development|HIHFAD|Syrian Forum|Women Now|Sened|Shafak)\b/);
  if (en) return en[1];
  return '';
}

// ===== التصنيف الكامل =====
// ===== 4.1: الاختصاص بالأوزان =====
/** اختصاصات المسمى: كلمة مؤكدة، أو مساندة بلا كلمة نفي */
export function titleSpecs(titleN) {
  return SPECS.filter(s => s.sre.test(titleN) || (s.wre && s.wre.test(titleN) && !(s.neg && s.neg.test(titleN)))).map(s => s.id);
}
/** اختصاصات نص الإعلان: كل كلمة مؤكدة = 2، مساندة = 1 (تُلغى بكلمة نفي)، يلزم 2 على الأقل؛ أعلى اختصاصين */
export function bodySpecs(bodyN) {
  const sc = [];
  for (const s of SPECS) {
    let v = 0;
    for (const r of s.sw) if (r.test(bodyN)) v += 2;
    if (!(s.neg && s.neg.test(bodyN))) for (const r of s.ww) if (r.test(bodyN)) v += 1;
    if (v >= 2) sc.push([s.id, v]);
  }
  return sc.sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]);
}
// فقرة التعريف بالجهة لا تصف الوظيفة: «من نحن» حتى أول قسم يخص الوظيفة، وأسطر «منظمة غير ربحية تعمل في…»
const ABOUT_START = /^(من نحن|نبذه عن|نبذه عنا|نبذه تعريفيه|عن المنظمه|عن الموسسه|عن الشركه|عن الجمعيه|عن الجهه|تعريف بالمنظمه|تعريف بالجهه|about us|who we are|about the organi[sz]ation|about the company|organi[sz]ation background|background)(\s|$)/;
const SECTION_START = /^(المهام|مهام|المسووليات|الوصف الوظيفي|وصف الوظيفه|ملخص الوظيفه|الهدف من الوظيفه|الغرض من الوظيفه|المتطلبات|المؤهلات|الشروط|الخبرات|المهارات|طريقه التقديم|للتقديم|التقديم|المسمي|المنصب|الوظيفه|اسم الوظيفه|الشاغر|مكان العمل|موقع العمل|مده العقد|job description|job summary|job purpose|purpose|responsibilities|duties|tasks|requirements|qualifications|skills|how to apply|position|job title|location)(\s|$)/;
const ORG_DESC = /(غير ربحيه|غير حكوميه|منظمه انسانيه|منظمه محليه|منظمه دوليه|منظمه سوريه|تاسست|تاسس|تعمل في مجال|تعمل علي|تعمل في|تهدف الي|تسعي الي|رسالتنا|رويتنا|مهمتنا|قيمنا|non-profit|nonprofit|non-governmental|founded in|established in|our mission|our vision|is a non|is a humanitarian|is a local|is a national|is an international)/;
export function roleText(raw) {
  const out = []; let skip = false;
  for (const ln of String(raw || '').split('\n')) {
    const n = norm(ln).replace(/[_#*•▪◾·:：\-–—|"'«»()[\]]+/g, ' ').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}️]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (ABOUT_START.test(n)) { skip = true; continue; }
    if (skip && SECTION_START.test(n)) skip = false;
    if (skip || ORG_DESC.test(n)) continue;
    out.push(ln);
  }
  return out.join('\n');
}

export function classify(text, opts = {}) {
  const now = opts.now || new Date();
  const raw = String(text || '').slice(0, 6000).replace(/\s*\/\s*(ة|ه|ت|ين|ات)(?=[\s\-–,،.]|$)/g, '');
  const n = ' ' + norm(raw).replace(/\s+/g, ' ') + ' ';
  const head = ' ' + norm(raw.slice(0, 700)).replace(/\s+/g, ' ') + ' ';

  const isJob = opts.force || (raw.length >= 40 && JOBWORDS.test(n));
  let title = findTitle(raw).slice(0, 140);
  const untitled = badTitle(title);   // 3.9: بلا مسمى واضح ← غير مصنّف ويُعرض في الآخر
  if (untitled) title = '';
  const titleN = ' ' + norm(title) + ' ';

  // الاختصاص: من المسمى أولاً، ثم من نص الإعلان بلا فقرة «من نحن» (4.1)
  let specs = titleSpecs(titleN);
  // 3.9: كلمات تعلّمها المصنِّف من تصحيحات الأدمن (كلمة في المسمى ← اختصاص)
  for (const [w, sp] of opts.learned || []) if (titleN.includes(' ' + w + ' ') && !specs.includes(sp)) specs.push(sp);
  // 4.1: ما تعلّمه من «❌ لا تناسب اختصاصي» (كلمة في المسمى ← ليس هذا الاختصاص)
  const unl = (opts.unlearned || []).filter(([w]) => titleN.includes(' ' + w + ' ')).map(([, sp]) => sp);
  specs = specs.filter(x => !unl.includes(x));
  // 4.0.24: اختصاص مأخوذ من نص الإعلان لا من المسمى = «ضعيف» (لا يكفي وحده للإشعار)
  const weak = !specs.length;
  const body = ' ' + norm(roleText(raw).slice(0, 900)).replace(/\s+/g, ' ') + ' ';
  if (!specs.length) specs = bodySpecs(body).filter(x => !unl.includes(x));
  else if (!specs.includes('oil') && SPECS.find(s => s.id === 'oil').sre.test(body)) specs.push('oil');
  if (TENDER.test(head)) specs = ['tender'];
  if (untitled && specs[0] !== 'tender') specs = ['other'];
  if (!specs.length) specs = ['other'];

  // المحافظات (4.1: من نص الوظيفة بلا فقرة «من نحن»، فإن لم تُذكر فيه فمن النص كله)
  const roleN = ' ' + norm(roleText(raw)).replace(/\s+/g, ' ') + ' ';
  const gHas = s0 => GOVS.some(g => g.re.test(s0)) || DAMASCUS_ONLY.test(s0) || NES.test(s0) || NWS.test(s0) || ALL_SYRIA.test(s0);
  const gN = gHas(roleN) ? roleN : n;
  let govs = GOVS.filter(g => g.id !== 'damascus' && g.re.test(gN)).map(g => g.id);
  if (DAMASCUS_ONLY.test(gN)) govs.unshift('damascus');
  if (NES.test(gN)) for (const g of ['deirezzor', 'raqqa', 'hasakah']) if (!govs.includes(g)) govs.push(g);
  if (NWS.test(gN)) for (const g of ['idlib', 'aleppo']) if (!govs.includes(g)) govs.push(g);
  if (ALL_SYRIA.test(gN)) govs.push('all');
  if (REMOTE.test(gN)) govs.push('remote');
  if (!govs.length && ABROAD.test(gN)) govs.push('abroad');
  govs = [...new Set(govs)];
  if (!govs.length) govs = ['unknown'];

  // نوع الجهة
  const org = findOrg(raw, opts.srcName || '');
  const orgN = ' ' + norm(org) + ' ';
  let sector = 'unknown';
  const probe = orgN + head;
  if (/غير\s*(ال)?حكومي|non-governmental|nongovernmental/.test(probe) && !UN.test(probe)) sector = 'ngo';
  else if (UN.test(probe)) sector = 'un';
  else if (GOV.test(probe)) sector = 'gov';
  else if (NGO.test(probe)) sector = 'ngo';
  else if (PRIVATE.test(probe)) sector = 'private';
  if (opts.sectorHint && sector === 'unknown') sector = opts.sectorHint;

  return {
    isJob: !!isJob,
    untitled,
    title: title || 'فرصة عمل',
    org,
    specs,
    weak: weak && !untitled && specs[0] !== 'tender' && specs[0] !== 'other',
    govs,
    sector,
    deadline: opts.deadline || findDeadline(raw, now),
    apply: findApply(raw, opts.links || []),
  };
}

// مفتاح كشف التكرار
export function dupKeys(c, text) {
  const t = norm(c.title).replace(/[^a-z0-9ء-ي]+/g, '');
  const o = norm(c.org).replace(/[^a-z0-9ء-ي]+/g, '');
  const body = norm(text).replace(/https?:\/\/\S+/g, '').replace(/[^a-z0-9ء-ي]+/g, '').slice(0, 260);
  const k1 = t && o ? 'to:' + t.slice(0, 60) + '|' + o.slice(0, 30) + '|' + (c.deadline || '') : 'b:' + body;
  const k2 = c.apply && !/^mailto:/.test(c.apply) ? 'a:' + c.apply.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase() + '|' + t.slice(0, 30) : '';
  return { k1, k2 };
}

export const LABELS = {
  specs: Object.fromEntries([...SPECS.map(s => [s.id, s.name]), ['tender', 'مناقصات وعروض أسعار'], ['other', 'غير مصنف']]),
  govs: Object.fromEntries([...GOVS.map(g => [g.id, g.name]), ['all', 'كل سوريا'], ['remote', 'عن بعد'], ['abroad', 'خارج سوريا'], ['unknown', 'غير محدد']]),
  sectors: Object.fromEntries(SECTORS),
};

// ===== درجة «هل هذا إعلان وظيفة حقيقي؟» =====
const SCAM = rx(['binance', 'بينانس', 'bitcoin', 'بيتكوين', 'btc', 'eth', 'usdt', 'crypto', 'كريبتو', 'عمله رقميه', 'عملات رقميه', 'العملات الرقميه', 'تداول', 'فوركس', 'forex', 'اربح يوميا', 'ربح يومي', 'ارباح يوميه', 'دخل يومي', 'استثمار مضمون', 'محفظه رقميه', 'airdrop', 'ايردروب', 'فارق السعر', 'binoter', 'pi network', 'tether', 'تيذر', 'casino', 'كازينو', 'مراهنات', 'رهان']);
const PROMO = rx(['تابعونا', 'تابع قناتنا', 'تابع بوابه', 'انضموا', 'انضم الي', 'انضم لقناه', 'اشترك في القناه', 'اشتركوا', 'شاركوا القناه', 'انشر القناه', 'رابط القناه', 'رابط المجموعه', 'قناتنا', 'قناتنا علي', 'كن اول من يعرف', 'join our channel', 'join our group', 'subscribe', 'follow us', 'whatsapp.com/channel', 'دعوه للانضمام', 'ادعم القناه']);
const SALE = rx(['membership', 'pro membership', 'upgrade today', 'pricing', 'get a discount', 'subscription plan', 'خصم', 'سعر الدوره', 'رسوم الدوره', 'دوره مدفوعه', 'بسعر', 'العرض ساري', 'للحجز والاستفسار', 'احجز مقعدك', 'كتابه السيره الذاتيه مقابل', 'نصمم لك', 'خدمات طلابيه', 'حلول واجبات']);
const REQS = rx(['المتطلبات', 'المؤهلات', 'الشروط', 'المهام', 'المسؤوليات', 'الواجبات', 'الخبره المطلوبه', 'requirements', 'qualifications', 'responsibilities', 'duties', 'experience required', 'years of experience', 'سنوات خبره', 'شهاده جامعيه', 'bachelor', 'degree in', 'skills', 'المهارات']);
const PLACE_LBL = rx(['مكان العمل', 'مقر العمل', 'موقع العمل', 'الموقع', 'location', 'duty station', 'based in']);
const TYPE_LBL = rx(['دوام كامل', 'دوام جزئي', 'full time', 'full-time', 'part time', 'part-time', 'عقد', 'contract', 'الراتب', 'salary', 'مده العقد']);

/**
 * يعيد { score, verdict: 'ok' | 'doubt' | 'reject', why }
 * opts.image: المنشور فيه صورة (الإعلان غالباً داخلها)
 */
export function jobScore(text, c, opts = {}) {
  const raw = String(text || '');
  const n = ' ' + norm(raw).replace(/\s+/g, ' ') + ' ';
  const why = [];
  if (SCAM.test(n)) return { score: -10, verdict: 'reject', why: ['احتيال مالي/عملات رقمية'] };
  let s = 0;
  if (TITLE_LABEL.test(norm(raw))) { s += 3; why.push('مسمى'); }
  else if (c.specs[0] !== 'other') { s += 2; why.push('اختصاص'); }
  if (c.deadline) { s += 2; why.push('موعد'); }
  if (c.apply) { s += 1; why.push('رابط تقديم'); }
  if (REQS.test(n)) { s += 2; why.push('متطلبات'); }
  if (PLACE_LBL.test(n) || !c.govs.includes('unknown')) { s += 1; why.push('مكان'); }
  if (c.org) { s += 1; why.push('جهة'); }
  if (TYPE_LBL.test(n)) { s += 1; why.push('نوع العقد'); }
  if (JOBWORDS.test(n)) s += 1;
  const promo = PROMO.test(n), sale = SALE.test(n);
  if (promo) { s -= 4; why.push('ترويج'); }
  if (sale) { s -= 4; why.push('بيع/اشتراك'); }
  const plain = raw.replace(/https?:\/\/\S+/g, '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').replace(/\s+/g, ' ').trim();
  if (plain.length < 60 && !opts.image) { s -= c.specs[0] === 'other' ? 2 : 1; why.push('نص قصير'); }
  const links = (raw.match(/https?:\/\/\S+/g) || []).length;
  if (links >= 2 && plain.length < 120) { s -= 2; why.push('روابط فقط'); }
  if (opts.image) s += 1;
  let verdict = s >= 3 ? 'ok' : s >= 1 ? 'doubt' : 'reject';
  // 4.0.20: ترويج عالق بإعلان مكتمل (موعد + رابط/جهة + مكان/اختصاص) لا يُسقطه
  const strong = (c.deadline ? 1 : 0) + (c.apply ? 1 : 0) + (c.org ? 1 : 0) + (!c.govs.includes('unknown') ? 1 : 0) + (c.specs[0] !== 'other' ? 1 : 0);
  if ((promo || sale) && s < 5 && !(promo && !sale && strong >= 3 && s >= 1)) verdict = 'reject';
  return { score: s, verdict, why };
}

// ===== المناقصات =====
const TENDER_STRONG = rx(['عرض سعر', 'عروض الاسعار', 'طلب عرض', 'دايره المشتريات', 'قسم المشتريات', 'استدراج', 'تنويه بالغاء', 'مناقصه', 'مناقصات', 'استدراج عروض', 'طلب عروض', 'عروض اسعار', 'طلب عرض سعر', 'دعوه لتقديم العروض', 'دعوه للمناقصه', 'tender', 'tenders', 'rfq', 'rfp', 'itb', 'request for quotation', 'request for proposal', 'invitation to bid', 'invitation for bid', 'call for proposals', 'expression of interest', 'eoi', 'bidding', 'procurement notice', 'مزايده', 'تلزيم']);
export const TCATS = [
  ['works', 'أعمال إنشائية وتأهيل', ['اعمال', 'انشاء', 'بناء', 'ترميم', 'تاهيل', 'اعاده تاهيل', 'تعبيد', 'صب', 'حفر', 'تمديد', 'شبكه مياه', 'شبكه صرف', 'construction', 'rehabilitation', 'civil works', 'works', 'building', 'renovation', 'paving', 'drilling', 'installation']],
  ['supply', 'توريد مواد ومعدات', ['توريد', 'تزويد', 'شراء', 'مواد', 'معدات', 'اجهزه', 'قرطاسيه', 'اثاث', 'سلل', 'مولدات', 'الواح', 'supply', 'supplies', 'procurement of', 'purchase', 'equipment', 'materials', 'items', 'furniture', 'stationery', 'kits', 'nfi', 'generators', 'solar panels']],
  ['services', 'خدمات وصيانة', ['خدمات', 'خدمه', 'صيانه', 'تنظيف', 'حراسه', 'تشغيل', 'اطعام', 'طباعه', 'services', 'service', 'maintenance', 'cleaning', 'catering', 'security services', 'printing', 'operation']],
  ['consult', 'استشارات ودراسات', ['استشار', 'دراسه', 'دراسات', 'تقييم', 'تصميم', 'اشراف', 'تدقيق', 'تدريب', 'consult', 'consultancy', 'consultant', 'study', 'assessment', 'evaluation', 'design', 'audit', 'supervision', 'training', 'research']],
  ['transport', 'نقل ولوجستيك', ['نقل', 'شحن', 'تخزين', 'تاجير سيارات', 'تاجير اليات', 'سيارات', 'شاحنات', 'transport', 'transportation', 'logistics', 'freight', 'shipping', 'vehicle rental', 'car rental', 'trucks', 'storage', 'warehousing']],
].map(([id, name, kw]) => ({ id, name, re: rx(kw) }));
LABELS.tcats = Object.fromEntries([...TCATS.map(t => [t.id, t.name]), ['other', 'أخرى']]);

const BOND = /(?:التامين(?:ات)? الاولي(?:ه)?|تامين اولي|كفاله دخول|bid bond|bid security|tender guarantee|tender security)[^\d\n]{0,25}([\d.,٬]+\s*(?:مليون|الف|ل\.?\s?س|ليره(?: سوريه)?|\$|usd|دولار|syp|sp)?[^\n]{0,15})/i;

/** هل المنشور مناقصة؟ وما تصنيفها وقيمة التأمين؟ */
export function tenderInfo(text, c) {
  const raw = String(text || '');
  const head = ' ' + norm(raw.slice(0, 900)).replace(/\s+/g, ' ') + ' ';
  const title = ' ' + norm(c ? c.title : '') + ' ';
  const isTender = TENDER_STRONG.test(title) || TENDER_STRONG.test(head) || (c && c.specs.includes('tender'));
  if (!isTender) return null;
  let best = 'other', bestN = 0;
  for (const t of TCATS) {
    const re = new RegExp(t.re.source, 'gi');
    const n = (title.match(re) || []).length * 3 + (head.match(re) || []).length;
    if (n > bestN) { bestN = n; best = t.id; }
  }
  const m = norm(raw).match(BOND);
  return { tcat: best, bond: m ? m[1].trim().slice(0, 40) : '' };
}

// ---------- التعلّم: دورات، ورشات، ويبينارات، شهادات ----------
const LEARN_STRONG = /(منحه|منح دراسيه|منحه دراسيه|تعليم مجاني|كتاب مجاني|how to\b|\bguide\b|\blearn\b|learning path|handbook|roadmap|free ebook|\bcourse\b|\bcourses\b|webinar|workshop|bootcamp|\bcertificate\b|certification|scholarship|masterclass|training program|free training|online training|e-?learning|\bmooc\b|tutorial|دوره|دورات|كورس|كورسات|ورشه|ورشات|ورشة عمل|ويبينار|محاضره مجانيه|تدريب مجاني|برنامج تدريبي|منصه تعليميه|تعلم|شهاده معتمده|منحه تدريبيه|بوت كامب)/i;
const LEARN_VETO = /(مطلوب|نعلن عن حاجه|تعلن .* عن حاجتها|vacanc|we are hiring|job opening|apply for the position|شاغر|التوظيف)/i;
const FREE_RE = /(مجان|بدون رسوم|free\b|100% ?off|no fees|\bfree of charge)/i;
const PAID_RE = /(رسوم التسجيل|بمبلغ|\$\s?\d{2,}|سعر الدوره|paid course|registration fee)/i;

export function learnInfo(text, links = []) {
  const raw = String(text || '');
  const n = norm(raw);
  if (!LEARN_STRONG.test(n) && !LEARN_STRONG.test(raw)) return null;
  if (LEARN_VETO.test(n) && !/(course|دوره|كورس|webinar|ويبينار|ورشه)/i.test(n.slice(0, 120))) return null;
  const free = FREE_RE.test(n) && !PAID_RE.test(n) ? 1 : 0;
  const ar = (raw.match(/[؀-ۿ]/g) || []).length;
  const la = (raw.match(/[A-Za-z]/g) || []).length;
  const lang = ar >= la ? 'ar' : 'en';
  const cert = /(شهاده|certificate|certified|معتمد)/i.test(n) ? 1 : 0;
  const link = findApply(raw, links) || '';
  return { free, lang, cert, link };
}

// ===== 3.9: فلتر المحتوى (شرعي/أخلاقي) + الإعلانات الموجّهة للإناث + التواصل الهاتفي =====
// مطابقة «كلمة كاملة» للعربية مع السوابق واللواحق الشائعة (حتى لا تطابق «بار» داخل «أخبار»)
function wrx(list) {
  const B = '[\\s.,،!؟?:;()\\[\\]«»"\'\\/\\-_*#|]';
  const parts = list.map(w => norm(w).trim()).filter(Boolean).map(w => {
    const e = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return /^[a-z0-9]/.test(w) ? `\\b${e}\\b` : `(?:^|${B})(?:و|ف|ب|ل|ك)?(?:ال|لل)?${e}(?:ات|ين|ون|ه|ها|يه|يات|ي)?(?=$|${B})`;
  });
  return parts.length ? new RegExp(parts.join('|'), 'i') : /$^/;
}
const MOD_BLOCK = wrx(['خمر', 'خمور', 'مشروبات روحيه', 'مشروبات كحوليه', 'كحوليات', 'نبيذ', 'بيره', 'ملهي', 'ملهي ليلي', 'ملاهي ليليه', 'كباريه', 'ديسكو', 'نايت كلوب', 'night club', 'nightclub', 'bartender', 'بارمان', 'barman', 'liquor', 'wine',
  'قمار', 'كازينو', 'مراهنات', 'رهانات', 'مراهنه', 'betting', 'casino', 'poker', 'بوكر', 'روليت',
  'escort', 'اسكورت', 'webcam', 'ويب كام', 'onlyfans', 'بنات ليل', 'فتيات ليل',
  'تزوير', 'مزوره', 'مزور', 'شهادات مزوره', 'جوازات مزوره', 'وثائق مزوره', 'تهريب', 'مهرب', 'مهربين',
  'تسويق شبكي', 'التسويق الهرمي', 'هرمي', 'qnet', 'كيونت', 'كيو نت']);
const MOD_REVIEW = wrx(['بار', 'ملاهي', 'كحول', 'يانصيب', 'مساج', 'تدليك', 'تعارف', 'دردشه', 'محادثات', 'بث مباشر', 'مضيفه بث', 'عارضه ازياء', 'عارضات ازياء', 'عارضه', 'عارضات', 'fashion model', 'fashion models', 'مضيفات بث', 'مخدرات', 'حشيش', 'كبتاغون', 'كبتاجون', 'مرافقه', 'سهرات', 'حفلات ليليه', 'طايفي', 'طايفيه', 'روافض', 'نصيري', 'نصيريه']);
// 3.9.6: الديني = منشور يتحدث عن الطوائف والأديان والمذاهب، لا كلمة عابرة.
// مسميات وظائف دينية صريحة (عبارات كاملة، لا «إمام» وحدها التي تعني «أمام»، ولا «جامع» التي تطابق «جامعي»)
const RELIGIOUS_JOB = wrx(['امام مسجد', 'امام وخطيب', 'امام جامع', 'خطيب جمعه', 'خطيب مسجد', 'موذن', 'موذن مسجد', 'محفظ قران', 'محفظه قران', 'محفظ للقران', 'تحفيظ القران', 'حلقات تحفيظ', 'معلم قران', 'معلمه قران', 'مدرس قران', 'معلم تربيه اسلاميه', 'معلمه تربيه اسلاميه', 'مدرس تربيه اسلاميه', 'مدرس تربيه دينيه', 'معلم تربيه دينيه', 'مدرس شريعه', 'معلم شريعه', 'داعيه اسلامي', 'الدعوه الاسلاميه', 'خادم كنيسه', 'راعي كنيسه', 'شماس', 'قس', 'كاهن', 'مبشر', 'تبشير', 'مرتل كنيسه', 'خادم مسجد', 'حوزه علميه', 'حسينيه']);
// كلمة واحدة منها تكفي (لا معنى آخر لها)
const RELIGIOUS_STRONG = wrx(['القران الكريم', 'تفسير القران', 'علوم القران', 'تجويد', 'حديث شريف', 'الحديث النبوي', 'السيره النبويه', 'اصول الفقه', 'الفقه الاسلامي', 'العقيده الاسلاميه', 'الانجيل', 'الكتاب المقدس', 'لاهوت', 'تبشير', 'حوزه', 'حسينيه', 'المذهب الشيعي', 'الشيعه الاثني عشريه', 'الطايفه العلويه', 'العلويين', 'النصيريه', 'الدروز', 'الموحدين الدروز', 'المذهب الاسماعيلي', 'الاسماعيليه', 'اليزيديه', 'الايزيديه', 'المرشديه', 'الكنيسه الارثوذكسيه', 'الكنيسه الكاثوليكيه', 'الكنيسه الانجيليه', 'شهود يهوه', 'المذاهب الاسلاميه', 'الطرق الصوفيه', 'quran', 'hadith', 'fiqh', 'bible study', 'theology', 'sharia']);
// كلمات تحتاج تكراراً: كلمتان مختلفتان على الأقل (أو كلمة مكررة مرتين) حتى يُعتبر المنشور دينياً
const RELIGIOUS_WEAK = wrx(['اسلام', 'الاسلام', 'يهودي', 'يهوديه', 'ديانه', 'اديان', 'شيعي', 'شيعه', 'علوي', 'درزي', 'مسيحي', 'مسيحيه', 'اسماعيلي', 'سني', 'صوفي', 'سلفي', 'وهابي', 'كنيسه', 'كنايس', 'مسجد', 'مساجد', 'قران', 'فقه', 'شريعه', 'فتوي', 'فتاوي', 'اسلامي', 'اسلاميه', 'ديني', 'دينيه', 'مذهب', 'مذهبي', 'طايفه', 'طايفي', 'عقيده', 'مطران', 'ابرشيه', 'بطريركيه', 'خطبه', 'تزكيه', 'اذكار', 'ادعيه', 'رقيه', 'صلاه', 'صيام', 'عباده', 'church', 'mosque', 'islamic', 'christian']);
function religiousHits(n) {
  if (RELIGIOUS_STRONG.test(n)) return { yes: true, why: n.match(RELIGIOUS_STRONG)[0] };
  const re = new RegExp(RELIGIOUS_WEAK.source, 'gi'), seen = new Map(); let m;
  while ((m = re.exec(n))) { const w = m[0].replace(/^[^\p{L}\p{N}]+/u, '').trim(); seen.set(w, (seen.get(w) || 0) + 1); re.lastIndex = m.index + 1; }
  const distinct = seen.size, total = [...seen.values()].reduce((a, b) => a + b, 0);
  return distinct >= 2 || total >= 3 ? { yes: true, why: [...seen.keys()].slice(0, 3).join('، ') } : { yes: false };
}
const FEMALE = wrx(['شابه', 'شابات', 'بنت', 'سيده للعمل', 'ارسلي', 'ابعتي', 'تكوني', 'تقدمي', 'تواصلي', 'راسلينا', 'شاطره', 'موظفه', 'منسقه', 'صبايا', 'صبيه', 'بنات', 'فتيات', 'فتاه', 'انسه', 'انسات', 'سيدات', 'سيده', 'نساء', 'اناث', 'انثي', 'خادمه', 'عامله منزليه', 'عاملات منزليات', 'مربيه', 'مربيه اطفال', 'جليسه', 'جليسه اطفال', 'سكرتيره', 'موظفه استقبال', 'مضيفه', 'عارضه', 'female', 'females', 'girls', 'women only', 'nanny', 'babysitter', 'housemaid', 'maid']);
const MALE = wrx(['شباب', 'شاب', 'ذكور', 'رجال', 'رجل', 'male', 'males', 'men only']);
const FEMALE_RISK = wrx(['صوره شخصيه', 'ارسال صوره', 'ارسال صورتك', 'مع صوره', 'حسنه المظهر', 'حسن المظهر', 'مظهر لايق', 'مظهر جيد', 'جميله', 'انيقه', 'عزباء', 'غير متزوجه', 'لا يتجاوز عمرها', 'عمر لا يتجاوز', 'سن لا يتجاوز', 'العمر من', 'دوام ليلي', 'دوام مسايي', 'مبيت', 'سكن مومن', 'السكن مومن', 'السكن مع', 'راتب مغري', 'رواتب مغريه', 'بدون خبره', 'لا يشترط الخبره', 'خاص', 'خاصه']);
const PHONE_RX = /(?:\+|00)?963[\s-]?9\d(?:[\s-]?\d){7}|\b09\d(?:[\s-]?\d){7}\b|wa\.me\/\d+/;
const FREE_MAIL = /@(gmail|hotmail|yahoo|outlook|live|icloud|yandex|mail)\./i;

/** هل الجهة «رسمية موثوقة»: أممية/حكومية، أو منظمة معروفة، أو بريد/موقع رسمي */
export function formalOrg(text, c = {}) {
  const raw = String(text || '');
  const mails = raw.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || [];
  const officialMail = mails.some(m => !FREE_MAIL.test(m));
  const site = /https?:\/\/(?!(?:t\.me|wa\.me|chat\.whatsapp|(?:www\.)?(?:facebook|fb|instagram|twitter|x|tiktok|youtube)\.com|forms\.gle|docs\.google))[\w.-]+\.[a-z]{2,}/i.test(raw);
  if (c.sector === 'un' || c.sector === 'gov') return true;
  if (c.sector === 'ngo' && (officialMail || site || (c.org && NGO.test(' ' + norm(c.org) + ' ')))) return true;
  return officialMail;
}

/**
 * moderate(text, c, opts) → { level: 0 ok | 1 review | 2 block, why: [..], female, phoneOnly, religious }
 * opts.kw = { block: [], review: [] } كلمات الأدمن الإضافية؛ opts.learn ملف/منشور تعلّم؛ opts.relok مصدر ديني موثوق.
 */
export function moderate(text, c = {}, opts = {}) {
  const raw = String(text || '');
  // 4.2.6: «10 بار» وحدة ضغط، و«مدينة ملاهي/ألعاب أطفال» ليست ملهى ← لا تُحتسب
  const n = (' ' + norm(raw).replace(/\s+/g, ' ') + ' ').replace(/([\d٠-٩]|ضغط|ضغوط)\s*بار(?=[\s.,،)])/g, '$1 ').replace(/(مدينه|مدن|العاب)\s+(ال)?ملاهي(?=[\s.,،)])/g, '$1 ');
  const head = ' ' + norm(String(c.title || '') + ' ' + raw.slice(0, 400)).replace(/\s+/g, ' ') + ' ';
  const why = [];
  const kw = opts.kw || {};
  const kb = (kw.block || []).length ? wrx(kw.block) : null, kr = (kw.review || []).length ? wrx(kw.review) : null;
  // 4.2.5: kw.allow = كلمات مدمجة أوقفها الأدمن (استثناءات) ← لا تُحتسب
  // 4.2.6: مطابقة الكلمة كاملة (مع «ال» واللواحق) لا جزءاً منها: استثناء «بار» لا يمرّر «بارمان»
  const allowRx = (kw.allow || []).map(w => norm(String(w)).trim()).filter(Boolean).map(w => new RegExp('^(?:' + wrx([w]).source + ')$', 'i'));
  const hit = (re, s) => {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    for (const m of s.matchAll(g)) { const w = m[0].replace(/^[^\p{L}\p{N}]+/u, '').trim(); if (!allowRx.some(a => a.test(w))) return w; }
    return '';
  };
  let level = 0, h;
  // سياق التوعية/المكافحة لا يُحجب (مكافحة المخدرات، مكافحة التهريب…) ← مراجعة فقط
  const awareness = /(مكافحه|التوعيه|توعيه|الوقايه|اعاده تاهيل|علاج الادمان|ضحايا|counter|prevention|awareness)/.test(n);
  if ((h = hit(MOD_BLOCK, n)) || (kb && (h = hit(kb, n)))) { level = awareness ? 1 : 2; why.push((awareness ? 'سياق توعية: ' : 'محجوب: ') + h); }
  else if (!awareness && ((h = hit(MOD_REVIEW, n)) || (kr && (h = hit(kr, n))))) { level = 1; why.push('كلمة تحتاج مراجعة: ' + h); }
  // الديني: مسمى وظيفة دينية صريح، أو منشور يتحدث عن الأديان والطوائف (كلمة قوية، أو كلمتان مختلفتان، أو تكرار)
  let religious = false;
  if ((h = hit(RELIGIOUS_JOB, head))) religious = true;
  else {
    const body = opts.learn ? ' ' + norm(String(c.title || '') + ' ' + raw.slice(0, 800)) + ' ' : n;
    const rh = religiousHits(body);
    // المنظمات الرسمية الموثوقة (ولو ذات خلفية دينية) لا تُراجع وظائفها العادية
    if (rh.yes && (opts.learn || !formalOrg(raw, c))) { religious = true; h = rh.why; }
  }
  if (religious && !opts.relok) { level = Math.max(level, 1); why.push('محتوى ديني: ' + h); }
  let female = false, phoneOnly = false;
  if (!opts.learn) {
    const formal = formalOrg(raw, c);
    const fh = hit(FEMALE, head) || (/(مطلوب|نحتاج|بحاجه)/.test(head) && hit(FEMALE, n));
    const mh = hit(MALE, head);
    female = !!fh && !(mh && !fh);
    const phone = PHONE_RX.test(raw), mail = /[\w.+-]+@[\w-]+\.[\w.]+/.test(raw);
    const link = /https?:\/\/(?!(?:t\.me|wa\.me|chat\.whatsapp))/i.test(raw);
    phoneOnly = phone && !mail && !link && !formal;
    if (female && !formal) {
      level = Math.max(level, 1);
      const risk = []; let rm; const re = new RegExp(FEMALE_RISK.source, 'gi');
      while ((rm = re.exec(n)) && risk.length < 4) risk.push(rm[0].replace(/^[^\p{L}\p{N}]+/u, '').trim());
      why.push('موجّه للإناث (' + fh + ')' + (risk.length ? ' + ' + risk.join('، ') : '') + (phoneOnly ? ' + تواصل هاتفي فقط' : ''));
    }
  }
  return { level, why, female, phoneOnly, religious, male: !opts.learn && !!hit(MALE, head) };
}

// عنوان «غير واضح»: مدينة فقط، عنوان فقرة، أو كلمة عامة ← غير مصنّف
const SECTION_TITLE = new RegExp('^(ال)?(' + ['مهام', 'المهام والمسؤوليات', 'مهام والمسؤوليات', 'المهام والمسؤوليات الرئيسية', 'المسؤوليات', 'المتطلبات', 'الشروط', 'المؤهلات', 'الخبرات', 'الوصف الوظيفي', 'وصف الوظيفة', 'المزايا', 'طريقة التقديم', 'للتقديم', 'ملاحظة', 'ملاحظات', 'التفاصيل', 'تفاصيل', 'مطلوب', 'مطلوبين', 'مطلوب للعمل', 'وظائف', 'وظيفة', 'وظائف شاغرة', 'المسمى الوظيفي', 'الشاغر الوظيفي', 'المسمى', 'اسم الوظيفة', 'فرصة عمل', 'فرص عمل', 'وظيفة شاغرة', 'شاغر', 'إعلان', 'إعلان توظيف', 'عاجل', 'responsibilities', 'requirements', 'qualifications', 'duties', 'job description', 'how to apply', 'vacancy', 'job', 'jobs', 'hiring', 'من نحن', 'نبذة عنا', 'نبذة عن المنظمة', 'نبذة تعريفية', 'عن المنظمة', 'عن المؤسسة', 'عن الشركة', 'عن الجمعية', 'about us', 'who we are', 'about the organization', 'المهارات', 'مكان العمل', 'موقع العمل', 'الراتب', 'مدة العقد'].map(w => norm(w).replace(/^ال/, '')).join('|') + ')\\s*[:：\\-–—.]?$', 'i');
export function badTitle(t) {
  const n = norm(String(t || '')).replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (n.length < 3) return true;
  if (/^[\d\s]+$/.test(n)) return true;
  if (SECTION_TITLE.test(n)) return true;
  // 4.2.6: بند من الشروط أو سطر موعد ليس مسمى وظيفياً («6. على السائق أن يلتزم…»، «Registration deadline: …»)
  if (/^(\d+ )?(يشترط|يجب|يتوجب|يلتزم|ينبغي|علي (ال)?\S+ (ان|الالتزام|تقديم)|(registration|application|submission|closing) (deadline|date)|deadline|last date|اخر موعد|الموعد النهايي|تاريخ الاغلاق)(\s|$)/.test(n)) return true;
  if (GOVS.some(g => n === norm(g.name) || n === norm(g.name).replace(/^ال/, ''))) return true;
  if (/^(سوريا|سوريه|syria|ريف|مدينه|محافظه)\s*\S{0,12}$/.test(n) && n.split(' ').length <= 2) return true;
  return false;
}

// ===== 3.9.7: حذف ترويج القنوات الأخرى من نص الإعلان (روابط t.me، المعرّفات، «تابعونا»، «شارك المنشور»…) =====
const PROMO_LINE = /(رابط مجموعه|رابط المجموعه|رابط صفحه|رابط الصفحه|رابط قناه|مجموعه الوتس|مجموعه الواتس|قروب|كروب|الفيسبوك|فيسبوك|فيس بوك|انستغرام|انستقرام|تويتر|تيك توك|يوتيوب|نشر فرص|ننشر|ينشر|منصه لنشر|صفحتنا|قناه|قنوات|القناه|channel|تابعونا|تابعوا|انضموا|انضم|اشتركوا|اشترك|شاركوا|شارك المنشور|مشاركه المنشور|انشروا|ليعم النفع|للاعلانات|للاعلان|اعلانك|اعلاناتكم|اعلانات|للنشر|رابط الدعوه|جروب|غروب|مجموعتنا|صفحتنا|حسابنا|بوت|bot|نحاول دايما|مصداقيه الفرص|للتواصل فيما يخص|فيما يخص القناه|join|follow|subscribe)/i;
const APPLY_LINE = /(تقديم|التقديم|للتقديم|قدم|سيره|السيره|cv|apply|ارسل|ارسلي|ارسال|راسل|راسلنا|للتواصل مع|التواصل عبر|واتس|whatsapp|ايميل|email|بريد)/i;
// 3.9.10: روابط الترويج: تيليغرام، مجموعات وقنوات واتساب، صفحات التواصل (فيسبوك، إنستغرام، تويتر/X، تيك توك، يوتيوب)
// (رابط wa.me/رقم يبقى لأنه وسيلة تقديم)
const TG_LINK = /(?:https?:\/\/)?(?:www\.|m\.)?(?:t\.me|telegram\.me|telegram\.dog|chat\.whatsapp\.com|whatsapp\.com\/channel|facebook\.com|fb\.com|fb\.me|fb\.watch|instagram\.com|instagr\.am|twitter\.com|x\.com|tiktok\.com|youtube\.com|youtu\.be|threads\.net|snapchat\.com)(?:\/[^\s]*)?|(?<![\w.\/])@[A-Za-z][\w]{3,}(?![\w.]*@)(?!\.\w)/gi;
// 4.0.22: قاموس عبارات الترويج (مطبَّع: ة←ه، أ/إ/آ←ا، ى←ي، ئ←ي)
const PROMO_PHRASES = [
  'كن اول من يعرف', 'كوني اول من يعرف', 'كونوا اول من يعرف', 'ليصلك كل جديد', 'ليصلكم كل جديد', 'لتصلك الفرص', 'لتصلكم الفرص', 'لمتابعه كل جديد', 'لمتابعه جديد الوظايف',
  'لمزيد من الفرص', 'للمزيد من الفرص', 'لمزيد من الوظايف', 'للمزيد من الوظايف', 'لمزيد من الاعلانات', 'للمزيد من الاعلانات', 'المزيد من فرص العمل', 'فرص يوميه علي', 'وظايف يوميه علي',
  'اشترك بالقناه', 'اشتركوا بالقناه', 'اشترك في قناتنا', 'اشتركي في', 'ادخل القناه', 'ادخلوا القناه', 'انضم الينا', 'انضموا الينا', 'انضمي الينا', 'انضم لمجموعتنا', 'انضم لقناتنا',
  'رابط الانضمام', 'للانضمام الي', 'للانضمام اضغط', 'اضغط هنا للانضمام', 'اضغط للانضمام', 'لا تنسي متابعتنا', 'لا تنسوا متابعتنا', 'لا تنسي الاشتراك', 'لا تنسوا الاشتراك', 'فعل الجرس', 'فعلوا الجرس',
  'شارك المنشور', 'شاركي المنشور', 'انشر تؤجر', 'انشروا تؤجروا', 'الدال علي الخير كفاعله', 'ساهم بنشر', 'ساهموا بنشر', 'شارك الاعلان', 'شاركوا الاعلان', 'لعل احدا يستفيد', 'ربما تكون سببا',
  'قناتنا علي', 'متابعه قناتنا', 'متابعه صفحتنا', 'متابعه مجموعتنا', 'متابعه قنواتنا', 'بامكانكم متابعه', 'يمكنكم متابعه', 'بامكانكم الانضمام', 'يمكنكم الانضمام', 'قناتنا في', 'صفحتنا علي', 'مجموعتنا علي', 'حسابنا علي', 'تابعونا عبر', 'تابعونا علي', 'تابعنا علي', 'تابعنا عبر', 'تابع صفحتنا', 'تابع قناتنا', 'تابعوا قناتنا', 'تابعي قناتنا',
  'منصه الوظايف', 'بوابه الوظايف', 'شبكه الوظايف', 'دليل الوظايف', 'عالم الوظايف', 'سوق الوظايف', 'وظايف سوريا علي', 'فرص عمل سوريا علي', 'قناه الوظايف', 'مجموعه الوظايف', 'قروب الوظايف', 'كروب الوظايف',
  'لنشر اعلانك', 'لنشر اعلاناتكم', 'لنشر اعلانكم', 'للاعلان لدينا', 'للاعلان عندنا', 'للاعلان معنا', 'لاعلاناتكم', 'لنشر فرص العمل', 'لنشر وظيفتك', 'ننشر اعلانك', 'ننشر اعلاناتكم', 'اعلن معنا', 'اعلن لدينا',
  'مع تمنياتنا للجميع', 'مع تمنياتنا لكم', 'بالتوفيق للجميع', 'دعواتكم', 'لا تنسونا من صالح دعايكم', 'نتمني لكم التوفيق',
  'join us', 'join our', 'follow us', 'follow our', 'subscribe to', 'stay tuned', 'stay updated', 'share this post', 'turn on notifications', 'for more jobs', 'more jobs on', 'daily jobs on', 'join the channel', 'join channel',
].map(x => normP(x));
function normP(x) { return String(x).toLowerCase().replace(/[ًٌٍَُِّْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ئ/g, 'ي').replace(/ؤ/g, 'و'); }
export function promoPhrase(line) { const n = normP(line); return PROMO_PHRASES.find(p => n.includes(p)) || ''; }

const FOLLOW_LINE = /(^|[^\p{L}])[وف]?(تابع|تابعي|تابعنا|تابعونا|تابعوا|follow)(\s|$)[^\n]{0,60}(تلغرام|تليغرام|تيليغرام|تيليجرام|تلجرام|telegram|واتساب|واتس|وتساب|whatsapp|فيسبوك|فيس|facebook|انستغرام|انستا|instagram|تويتر|يوتيوب|تيك توك|لينكد|linkedin|قناه|منصه|صفحه|مجموعه|حساب)/iu;
const SITE_LINE = /(منصه|صفحه|قناه|مجموعه|شبكه|موقع)\s+[^\n]{1,30}\s+(للوظايف|للتوظيف|لفرص العمل|للفرص)[^\n]{0,40}(تلغرام|تليغرام|تيليجرام|telegram|واتساب|واتس|whatsapp|فيسبوك|facebook|👇|$)/iu;
export function cleanPromo(text, opts = {}) {
  const drop = opts.drop || null;   // 4.0.22: تواقيع تعلّمها الخادم بالتكرار (أسطر مطبَّعة)
  const lines = String(text || '').split('\n').filter(l => !(drop && drop.size && l.trim() && drop.has(sigNorm(l))));
  const out = [];
  let tail = false;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i], n = norm(ln);
    // فاصل (===== أو ____ أو ـــــ) يليه ترويج ← يُحذف الذيل كله
    if (/^[\s=_\-ـ*~•.]{6,}$/.test(ln)) {
      const rest = lines.slice(i + 1).join('\n');
      if (TG_LINK.test(rest) || PROMO_LINE.test(norm(rest))) { TG_LINK.lastIndex = 0; tail = true; break; }
      TG_LINK.lastIndex = 0;
      continue;
    }
    const hasTg = TG_LINK.test(ln); TG_LINK.lastIndex = 0;
    if (hasTg) {
      const stripped = ln.replace(TG_LINK, '').replace(/[\s:：\-–—|•،,👇👈⬅️➡️🔗📌]+/gu, ' ').trim();
      // سطر رابط قناة/بوت فقط، أو سطر ترويجي فيه رابط ← يُحذف (ومعه اسم القناة/البوت المكسور في السطر التالي)؛ سطر تقديم فيه معرّف ← يبقى كما هو
      const onlyTgHandle = !/(whatsapp|facebook|fb\.|instagram|twitter|x\.com|tiktok|youtu|threads|snapchat|t\.me|telegram)/i.test(ln);
      if (!stripped || PROMO_LINE.test(n) || !APPLY_LINE.test(n) || !onlyTgHandle) {
        // بقية رابط مكسور على السطر التالي (مثل «4ThfzOB» أو «Exjobs_Bot»)
        while (/^[A-Za-z0-9_\-\/?=&.]{4,}$/.test((lines[i + 1] || '').trim()) && !/^(https?:|www\.)/i.test((lines[i + 1] || '').trim())) i++;
        continue;
      }
      out.push(ln);
      continue;
    }
    // سطر ترويجي بلا رابط لكنه يسبق رابطاً في السطر التالي (مثل «قناة فرصة على التلغرام:»)
    const next = lines[i + 1] || '';
    const nextTg = TG_LINK.test(next); TG_LINK.lastIndex = 0;
    if (PROMO_LINE.test(n) && (nextTg || /[:：]\s*$/.test(ln.trim())) && !APPLY_LINE.test(n)) continue;
    if (/(كن اول من يعرف|كونوا اول من يعرف|ليصلك كل جديد|لتصلك الفرص|يرجي مشاركه|شاركوا المنشور|ليعم النفع|نحاول دايما التحقق|نشر فرص عمل|ننشر فرص|لنشر اعلاناتكم|لنشر اعلانك)/.test(n)) continue;
    // 4.0.18: «تابع منصة آدم للوظائف على تيليجرام 👇» وأمثالها (المفرد والمؤنث، ومنصة/صفحة/قناة … للوظائف)
    if (!/\d{6,}|https?:|wa\.me|@\S+\.\w/.test(ln.replace(/\s+/g, '')) && !APPLY_LINE.test(n.replace(/واتس(اب)?|whatsapp/gi, '')) && (FOLLOW_LINE.test(n) || SITE_LINE.test(n))) continue;
    // سطر دعوة ينتهي بـ👇 وكان بعده رابط قناة حُذف أو لا شيء بعده
    if (/[👇👈⬇️]\s*$/u.test(ln.trim()) && !APPLY_LINE.test(n) && (nextTg || !lines.slice(i + 1).some(x => x.trim()))) continue;
    // 4.0.22: قاموس عبارات الترويج (إلا إن كان السطر وسيلة تقديم حقيقية)
    if (promoPhrase(ln) && !APPLY_LINE.test(n.replace(/واتس(اب)?|whatsapp/gi, '')) && !/\d{6,}|@\S+\.\w|wa\.me/.test(ln.replace(/\s+/g, ''))) continue;
    // سطر هاشتاغات فقط
    if (/^\s*(#[^\s#]+\s*){2,}$/u.test(ln)) continue;
    out.push(ln);
  }
  return dropSocialTail(out).join('\n').replace(/\n{3,}/g, '\n\n').trim() + (tail ? '' : '');
}

// 4.0.4: عناوين شبكات التواصل التي بقيت فارغة بعد حذف روابطها («📲 تلغرام:» «💬 واتساب:»)، وسطر توقيع القناة قبلها
const SOCIAL_LABEL = /^[^\p{L}\p{N}]*(تلغرام|تليغرام|تيليغرام|تيليجرام|تلجرام|telegram|واتساب|واتس اب|واتس|وتساب|whatsapp|فيسبوك|فيس بوك|فيس|facebook|انستغرام|انستقرام|انستا|instagram|تويتر|twitter|يوتيوب|youtube|تيك توك|tiktok|لينكد ان|لينكدان|linkedin|موقعنا|قناتنا|قناه التلغرام|مجموعتنا|صفحتنا|تابعونا|تابعونا على|للانضمام|رابط القناه|رابط المجموعه|رابط الواتساب)[^\p{L}\p{N}]*$/iu;
function dropSocialTail(lines) {
  const out = [];
  let removed = 0;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (ln.trim() && SOCIAL_LABEL.test(norm(ln).trim())) {
      const nx = (lines.slice(i + 1).find(x => x.trim()) || '');
      if (/\d{6,}|\+\d|https?:|wa\.me/.test(nx.replace(/\s+/g, ''))) { out.push(ln); continue; }   // «واتساب:» ثم رقم في السطر التالي ← وسيلة تواصل حقيقية
      removed++; continue;
    }
    out.push(ln);
  }
  if (!removed) return lines;
  // سطر التوقيع: آخر سطر غير فارغ قبل ذيل العناوين المحذوفة، قصير، بلا أرقام ولا روابط، وليس سطر تقديم
  let j = out.length - 1;
  while (j >= 0 && !out[j].trim()) j--;
  if (j > 0) {
    const ln = out[j].trim(), n = norm(ln);
    const lastOrig = lines.map(x => x.trim()).filter(Boolean);
    const endsWithLabels = lastOrig.length && SOCIAL_LABEL.test(norm(lastOrig[lastOrig.length - 1]));
    if (endsWithLabels && ln.length <= 70 && !/\d{4,}|https?:|www\.|@|[:：]\s*$/.test(ln) && !APPLY_LINE.test(n) &&
      /^[^\p{L}\p{N}]+/u.test(ln)) out.splice(j, 1);   // يبدأ برمز تعبيري (🚀 تكاتف للوظائف…) كعادة التواقيع
  }
  return out;
}

// ===== 4.0.22: تعلّم التواقيع بالتكرار =====
/** سطر مطبَّع للمقارنة: بلا رموز وأرقام ومسافات زائدة */
export function sigNorm(l) { return normP(String(l || '')).replace(/https?:\/\/\S+/g, ' ').replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim(); }
const SIG_VETO = /(تقديم|التقديم|للتقديم|قدم|سيره|cv|apply|ارسال|ارسل|راتب|الراتب|دوام|الدوام|خبره|الخبره|شروط|الشروط|مؤهل|المؤهل|العمر|الجنس|موعد|deadline|salary|experience|requirement|qualification|مطلوب|المهام|مسؤوليات)/i;
/** أسطر الذيل المرشّحة لأن تكون توقيع قناة (آخر 5 أسطر غير فارغة) */
export function sigCands(text) {
  const L = String(text || '').split('\n').map(x => x.trim()).filter(Boolean);
  const out = [];
  for (const l of L.slice(-5)) {
    if (/\d{5,}|@\S+\.\w|wa\.me/.test(l.replace(/\s+/g, ''))) continue;   // رقم/إيميل = وسيلة تواصل
    const s = sigNorm(l);
    if (s.length < 12 || s.length > 150 || SIG_VETO.test(s) || s.split(' ').length < 3) continue;
    out.push(s);
  }
  return out;
}

/** عدد العلامات القوية لإعلان حقيقي */
export function strongSignals(c) {
  return (c.deadline ? 1 : 0) + (c.apply ? 1 : 0) + (c.org ? 1 : 0) + (c.govs && !c.govs.includes('unknown') ? 1 : 0) + (c.specs && c.specs[0] !== 'other' ? 1 : 0);
}

// ===== 3.9.9: كشف التكرار بين اللغتين (رابط التقديم، الرقم المرجعي، الجهة+الموعد+المحافظة) =====
const ORG_DICT = [
  ['mercycorps', 'mercy corps', 'ميرسي كور', 'ميرسي كورب', 'ميرسيكور'], ['unicef', 'يونيسف', 'اليونيسف', 'اليونيسيف', 'يونيسيف'], ['unhcr', 'مفوضيه الامم المتحده لشوون اللاجيين', 'مفوضيه اللاجيين'],
  ['wfp', 'world food programme', 'برنامج الاغذيه العالمي'], ['irc', 'international rescue committee', 'لجنه الانقاذ الدوليه'], ['nrc', 'norwegian refugee council', 'المجلس النرويجي للاجيين', 'المجلس النرويجي'],
  ['drc', 'danish refugee council', 'المجلس الدنماركي للاجيين', 'المجلس الدنماركي'], ['savethechildren', 'save the children', 'انقذوا الاطفال', 'منظمه انقاذ الطفل'], ['worldvision', 'world vision', 'الرويه العالميه'],
  ['care', 'care international', 'كير الدوليه', 'منظمه كير'], ['oxfam', 'اوكسفام'], ['medair', 'ميدير'], ['goal', 'غول', 'منظمه غول'], ['peopleinneed', 'people in need', 'الناس في حاجه', 'بيبول ان نيد'],
  ['acted', 'اكتد'], ['concern', 'concern worldwide', 'كونسيرن'], ['iom', 'international organization for migration', 'المنظمه الدوليه للهجره'], ['undp', 'برنامج الامم المتحده الانمايي'],
  ['unfpa', 'صندوق الامم المتحده للسكان'], ['who', 'world health organization', 'منظمه الصحه العالميه'], ['sams', 'syrian american medical society', 'الجمعيه الطبيه السوريه الامريكيه', 'الجمعيه الطبيه السوريه الاميركيه'],
  ['violet', 'violet organization', 'منظمه بنفسج', 'بنفسج', 'فيوليت'], ['shafak', 'شفق', 'منظمه شفق'], ['ihsan', 'احسان', 'منظمه احسان'], ['malteser', 'مالطيزر', 'مالتيزر'], ['caritas', 'كاريتاس'],
  ['islamicrelief', 'islamic relief', 'الاغاثه الاسلاميه'], ['qatarcharity', 'qatar charity', 'قطر الخيريه'], ['handinhand', 'hand in hand', 'اليد باليد', 'يدا بيد'], ['msf', 'doctors without borders', 'اطباء بلا حدود'],
  ['icrc', 'red cross', 'الصليب الاحمر', 'اللجنه الدوليه للصليب الاحمر'], ['sarc', 'syrian arab red crescent', 'الهلال الاحمر العربي السوري', 'الهلال الاحمر'], ['ataa', 'عطاء'], ['syriarelief', 'syria relief', 'سوريا للاغاثه'],
  ['unops', 'يونوبس'], ['unrwa', 'الاونروا', 'اونروا'], ['fao', 'منظمه الاغذيه والزراعه'], ['ocha', 'اوتشا', 'مكتب تنسيق الشوون الانسانيه'], ['solidarites', 'solidarites international', 'سوليداريتي'],
  ['tearfund', 'تيرفند'], ['mercywithoutlimits', 'mercy without limits', 'رحمه بلا حدود'], ['relief international', 'ريليف انترناشونال', 'الاغاثه الدوليه'],
].map(a => a.map(x => norm(x).replace(/\s+/g, ' ').trim()));
export function orgCanon(org) {
  const n = ' ' + norm(String(org || '')).replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim() + ' ';
  if (n.trim().length < 3) return '';
  for (const a of ORG_DICT) if (a.some(x => n.includes(' ' + x + ' '))) return a[0];
  return n.replace(/ (منظمه|جمعيه|شركه|موسسه|organization|organisation|org|the|international|الدوليه|syria|سوريا|سوريه|دمشق|damascus) /g, ' ').replace(/\s+/g, '').slice(0, 40);
}
/** مفاتيح تكرار عابرة للغة */
export function crossKeys(c, text) {
  const raw = String(text || ''), keys = new Set();
  for (const u of raw.match(/https?:\/\/[^\s)>\]"']+/g) || []) {
    if (/(t\.me|telegram|wa\.me|whatsapp|facebook|instagram|twitter|x\.com|tiktok|youtube|linkedin\.com\/company|worklink\.sy\/?$)/i.test(u)) continue;
    // الرابط كاملاً مع معرّف الشاغر (opportunityId…)، بلا معاملات التتبّع
    const k = u.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/#.*$/, '').replace(/([?&])(utm_[a-z]+|fbclid|gclid|s|ref|source)=[^&]*/g, '$1').replace(/[?&]+$/, '').replace(/\/+$/, '');
    if (k.length >= 12 && k.split('/').length >= 2) keys.add('L:' + k.slice(0, 160));
  }
  for (const m of raw.matchAll(/(?:job\s*reference|reference\s*(?:no|number|#)?|ref\s*(?:no|number|#)|vacancy\s*(?:no|number|#)|job\s*(?:id|code)|الرقم المرجعي|رقم مرجعي|رقم الشاغر|رمز الوظيفه|رمز الوظيفة)\s*[:#.\-]?\s*([A-Za-z0-9][A-Za-z0-9\-/]{4,30})/gi)) if (/\d/.test(m[1])) keys.add('R:' + m[1].toUpperCase());
  const o = orgCanon(c.org);
  const g = (c.govs || []).filter(x => x && x !== 'unknown' && x !== 'all').sort().join(',');
  if (o && c.deadline && g) keys.add(`O:${o}|${c.deadline}|${g}`);
  return [...keys];
}
