// Пример конфига Bir Kun. Скопируйте в config.js и заполните.
// ВАЖНО: сюда кладём только ПУБЛИЧНЫЙ ключ (publishable / anon). Он и так виден
// в браузере любому посетителю — данные защищают правила RLS в базе.
// Секретный service_role key НИКОГДА не кладём ни сюда, ни в репозиторий.

export const CONFIG = {
  supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
  supabaseKey: 'sb_publishable_...',

  city: { kk: 'Сәтбаев', ru: 'Сатпаев' },
  region: { kk: 'Ұлытау облысы', ru: 'область Ұлытау' },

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
