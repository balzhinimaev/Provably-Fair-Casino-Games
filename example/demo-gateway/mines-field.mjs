export function parseIdList(value) {
  return new Set(String(value ?? '').split(',').map(item => item.trim()).filter(Boolean))
}

export function normalizeUsername(value) {
  if (typeof value !== 'string') return null
  const username = value.trim().replace(/^@/, '').toLowerCase()
  return /^[a-z][a-z0-9_]{4,31}$/.test(username) ? username : null
}

export function parseUsernameList(value) {
  return new Set(String(value ?? '').split(',').map(normalizeUsername).filter(Boolean))
}

export function parseMinesFieldNotice(body) {
  if (!body || typeof body !== 'object') return null
  const { playerId, username, currency, mineCount, stake, mines } = body
  if (typeof playerId !== 'string' || playerId.length < 1 || playerId.length > 128) return null
  if (typeof username !== 'string' || username.length > 255) return null
  if (currency !== 'TON' && currency !== 'XTR') return null
  if (!Number.isInteger(mineCount) || mineCount < 3 || mineCount > 24) return null
  if (!Number.isInteger(stake) || stake < 0) return null
  if (!Array.isArray(mines) || mines.length !== mineCount) return null
  if (mines.some(index => !Number.isInteger(index) || index < 0 || index > 24)) return null
  if (new Set(mines).size !== mines.length) return null
  const event = typeof body.event === 'string' && body.event ? body.event : 'start'
  if (!['start', 'gem', 'boom', 'cashout'].includes(event)) return null
  const opened = Array.isArray(body.opened) ? body.opened : []
  if (opened.some(index => !Number.isInteger(index) || index < 0 || index > 24)) return null
  const payout = Number.isInteger(body.payout) && body.payout >= 0 ? body.payout : 0
  const hit = Number.isInteger(body.hit) && body.hit >= 0 && body.hit <= 24 ? body.hit : null
  const displayName = typeof body.displayName === 'string' && body.displayName.length <= 64
    ? body.displayName
    : undefined
  return { event, playerId, username, displayName, currency, mineCount, stake, payout, mines, opened, hit }
}

export function playerLabel(notice) {
  if (typeof notice.displayName === 'string' && notice.displayName.trim()) return notice.displayName.trim()
  const nick = normalizeUsername(notice.username)
  if (nick) return `@${nick}`
  if (notice.username && !notice.username.startsWith('player-')) return notice.username
  return notice.playerId
}

export function formatMinesField(notice) {
  const cells = new Set(notice.mines)
  const opened = new Set(notice.opened ?? [])
  const rows = []
  for (let first = 0; first < 25; first += 5) {
    rows.push(Array.from({ length: 5 }, (_, column) => {
      const index = first + column
      if (notice.hit === index) return '#'
      if (opened.has(index)) return 'o'
      if (cells.has(index)) return '*'
      return '.'
    }).join(' '))
  }
  return [
    formatHeader(notice),
    `Игрок: ${playerLabel(notice)}`,
    '* мина  . безопасно  o кристалл  # удар',
    '',
    rows.join('\n'),
  ].join('\n')
}

export function formatMinesFieldHtml(notice) {
  return `<pre>${escapeHtml(formatMinesField(notice))}</pre>`
}

export function formatStake(stake, currency) {
  if (currency === 'XTR') return `${stake} XTR`
  return `${String(stake / 1_000_000_000).replace('.', ',')} TON`
}

function formatHeader(notice) {
  const stake = formatStake(notice.stake, notice.currency)
  const gems = notice.opened?.length ?? 0
  switch (notice.event) {
    case 'gem':
      return `Кристалл · ${notice.mineCount} мин · открыто ${gems} · ${stake}`
    case 'boom':
      return `Подрыв · ${notice.mineCount} мин · ${stake}`
    case 'cashout':
      return `Забрал · ${notice.mineCount} мин · ${stake} → ${formatStake(notice.payout || 0, notice.currency)}`
    default:
      return `Старт · ${notice.mineCount} мин · ${stake}`
  }
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
