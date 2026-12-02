const messages: Readonly<Record<string, string>> = {
  'session not found': 'Сеанс не найден. Откройте игру заново.',
  'session expired': 'Сеанс истёк. Откройте игру заново.',
  'not authenticated': 'Войдите в игру заново.',
  'active round not found': 'Активный раунд не найден.',
  'round already closed': 'Раунд уже завершён.',
  'connection error': 'Ошибка подключения. Проверьте интернет.',
  'malformed server frame': 'Сервер прислал некорректный ответ.',
  'internal error': 'Ошибка сервера. Повторите попытку.',
  'invalid payload': 'Некорректные данные.',
  'amount must be positive': 'Ставка должна быть больше нуля.',
  'index out of range': 'Выберите клетку на поле.',
  'cell already opened': 'Клетка уже открыта.',
  'minecount must be 3..24': 'Выберите от 3 до 24 мин.',
}

export function russianError(message: string): string {
  const normalized = message.trim().toLowerCase()
  if (normalized.startsWith('operator rejected')) return 'Операция отклонена платёжной системой.'
  return messages[normalized] ?? (/^[А-Яа-яЁё]/u.test(message.trim()) ? message : 'Не удалось выполнить запрос. Повторите попытку.')
}
