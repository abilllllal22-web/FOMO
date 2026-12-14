// Пример конфига FOMO. Скопируйте в config.js и заполните.
// ВАЖНО: сюда кладём только ПУБЛИЧНЫЙ ключ (publishable / anon). Он и так виден
// в браузере любому посетителю — данные защищают правила RLS в базе.
// Секретный service_role key НИКОГДА не кладём ни сюда, ни в репозиторий.

export const CONFIG = {
  supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
  supabaseKey: 'sb_publishable_...',

  // Города и районы области Ұлытау (3 города + 2 района, данные акимата области).
  // id используется в базе (orgs.city). Новый город = новая строка здесь.
  defaultCity: 'satpayev',
  cities: [
    { id: 'satpayev', kk: 'Сәтбаев', ru: 'Сатпаев', region_kk: 'Ұлытау облысы', region_ru: 'область Ұлытау' },
    { id: 'jezkazgan', kk: 'Жезқазған', ru: 'Жезказган', region_kk: 'облыс орталығы', region_ru: 'центр области' },
    { id: 'karazhal', kk: 'Қаражал', ru: 'Каражал', region_kk: 'Ұлытау облысы', region_ru: 'область Ұлытау' },
    { id: 'ulytau', kk: 'Ұлытау ауданы', ru: 'Улытауский район', region_kk: 'Ұлытау ауылы', region_ru: 'село Улытау' },
    { id: 'zhanaarka', kk: 'Жаңаарқа ауданы', ru: 'Жанааркинский район', region_kk: 'Атасу кенті', region_ru: 'посёлок Атасу' },
    { id: 'aktobe', kk: 'Ақтөбе', ru: 'Актобе', region_kk: 'Ақтөбе облысының орталығы', region_ru: 'центр Актюбинской области' }
  ],

  // Контакт координатора для группового визита (молодёжный центр / учитель).
  coordinator: {
    name_kk: 'Жастар орталығының үйлестірушісі',
    name_ru: 'Координатор молодёжного центра',
    whatsapp: '',        // например '+7 700 000 00 00' — общий рабочий номер центра
    hours_kk: '',
    hours_ru: ''
  },

  // Общий контакт команды (без личных контактов участников).
  teamContact: '',

  // Цифры для строки-контекста. Каждая цифра — с источником, датой и географией.
  // Если source или date пустые — строка не показывается.
  facts: [
    { id: 'region_salary', source: '', date: '', geography: '', text_kk: '', text_ru: '' }
  ],

  // Для «Честного расчёта». value — тенге в месяц.
  costs: {
    stay: {
      rent: { value: 0, source: '', date: '', geography: '' },
      transport: { value: 0, source: '', date: '', geography: '' }
    },
    leave: {
      rent: { value: 0, source: '', date: '', geography: '' },
      transport: { value: 0, source: '', date: '', geography: '' },
      // Зарплата по профессии в Астане, если есть источник. Пусто — «нет данных».
      salary: {}
    }
  },

  team: [
    { name: 'Имя Фамилия', role_kk: '', role_ru: '' }
  ]
};
