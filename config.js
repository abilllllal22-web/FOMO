// Конфиг FOMO. Только публичные данные.
// supabaseKey — publishable-ключ: он предназначен для браузера и виден любому.
// Данные защищают правила RLS в базе (supabase/schema.sql), а не секретность ключа.
// Секретный service_role key здесь НЕ хранится и в репозиторий не попадает.

export const CONFIG = {
  supabaseUrl: 'https://tthkbnijfivtzicupqmm.supabase.co',
  supabaseKey: 'sb_publishable_nsx3ONPk0fjAynzzCakj2Q_JfoHqYxM',

  // Сейчас работаем только в Актобе: там есть реальное предложение. Новый город = новая строка здесь
  // (тогда снова появятся экран выбора города и фильтр по городам).
  defaultCity: 'aktobe',
  cities: [
    { id: 'aktobe', kk: 'Ақтөбе', ru: 'Актобе', region_kk: 'Ақтөбе облысының орталығы', region_ru: 'центр Актюбинской области' }
  ],

  coordinator: {
    name_kk: 'Жастар орталығының үйлестірушісі',
    name_ru: 'Координатор молодёжного центра',
    whatsapp: '',   // впишите общий рабочий номер центра, когда он будет
    hours_kk: 'Дүйсенбі–жұма, 10:00–18:00',
    hours_ru: 'Пн–пт, 10:00–18:00'
  },

  teamContact: '',

  // Цифры из открытых источников. ПРОВЕРЬТЕ перед сдачей: число, дату и источник.
  // cities — для каких городов показывать факт (без поля — для всех).
  facts: [
    {
      id: 'aktobe_salary',
      cities: ['aktobe'],
      source: 'Бюро нацстатистики (через Nur.kz)',
      date: 'Q3 2026',
      geography: 'Актюбинская область',
      text_kk: 'Ақтөбе облысындағы орташа жалақы — 442 мың ₸ (2026 ж. III тоқсан, жылына +10,2%; мұнай-газ саласын қосады, бұл сенің болашақ жалақың емес).',
      text_ru: 'Средняя зарплата по Актюбинской области — 442 тыс. ₸ (Q3 2026, +10,2% за год; включает нефтегаз, это не ваша будущая зарплата).'
    },
    {
      id: 'aktobe_rent',
      cities: ['aktobe'],
      source: 'Krisha.kz (через Finratings.kz)',
      date: 'ноябрь 2026',
      geography: 'Актобе, Астана',
      text_kk: '1 бөлмелі пәтер жалдау: Ақтөбе ~135 мың ₸, Астана ~230 мың ₸ (2026 ж. қараша).',
      text_ru: 'Аренда 1-комнатной: Актобе ~135 тыс. ₸, Астана ~230 тыс. ₸ (ноябрь 2026).'
    }
  ],

  costs: {
    stay: {
      rent: { value: 135000, source: 'Krisha.kz', date: 'ноябрь 2026', geography: 'Актобе' },
      transport: { value: 0, source: '', date: '', geography: '' }
    },
    // Своя аренда для города; если города здесь нет — берётся stay.
    stayByCity: {
      aktobe: { rent: { value: 135000, source: 'Krisha.kz', date: 'ноябрь 2026', geography: 'Актобе' } }
    },
    leave: {
      rent: { value: 230000, source: 'Finratings.kz', date: 'ноябрь 2026', geography: 'Астана' },
      transport: { value: 0, source: '', date: '', geography: '' },
      // Пример заполнения: medicine: { min: 250000, max: 350000, source: '...', date: '...', geography: 'Астана' }
      salary: {}
    }
  },

  team: [
    { name: 'Билал Абильмансур', role_kk: '', role_ru: '' },
    { name: 'Сагат Темирлан', role_kk: '', role_ru: '' },
    { name: 'Кабиев Ансар', role_kk: '', role_ru: '' },
    { name: 'Наурзбаев Тамирлан', role_kk: '', role_ru: '' },
    { name: 'Тлеоф Шахназар', role_kk: '', role_ru: '' }
  ]
};
