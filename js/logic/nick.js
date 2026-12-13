// Генератор ника вида «Көк-Түлкі-42»: прилагательное + животное + число.
// Ник заменяет имя: мы не знаем, кто школьник, и не хотим знать.

const WORDS = {
  kk: {
    adjectives: ['Көк', 'Ақ', 'Жылдам', 'Батыл', 'Ақылды', 'Шапшаң', 'Сабырлы', 'Жарқын', 'Мейірімді', 'Өжет'],
    animals: ['Түлкі', 'Бүркіт', 'Барыс', 'Қасқыр', 'Құлан', 'Арқар', 'Сұңқар', 'Тиін', 'Жайран', 'Қарлығаш']
  },
  ru: {
    adjectives: ['Синий', 'Быстрый', 'Смелый', 'Умный', 'Тихий', 'Ясный', 'Добрый', 'Ловкий', 'Мудрый', 'Яркий'],
    animals: ['Лис', 'Беркут', 'Барс', 'Волк', 'Кулан', 'Архар', 'Сокол', 'Ёж', 'Филин', 'Кот']
  }
};

// Случайное целое от 0 до max-1 через криптографический генератор.
export function randomInt(max) {
  const numbers = new Uint32Array(1);
  crypto.getRandomValues(numbers);
  return numbers[0] % max;
}

// Создаёт ник. randomFn можно подменить в тестах, чтобы результат был предсказуемым.
export function generateNick(lang, randomFn = randomInt) {
  const words = WORDS[lang] || WORDS.ru;
  const adjective = words.adjectives[randomFn(words.adjectives.length)];
  const animal = words.animals[randomFn(words.animals.length)];
  const number = 10 + randomFn(90); // от 10 до 99
  return adjective + '-' + animal + '-' + number;
}

// Проверка формата ника (та же, что в базе): «Слово-Слово-число».
export function isValidNick(nick) {
  return /^[^0-9@\s]{2,30}-[0-9]{1,3}$/u.test(nick);
}
