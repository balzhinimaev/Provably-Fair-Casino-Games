import { createShotAnimation } from './shot-animation.js'

const bootstrap = document.documentElement.dataset
const options = new URLSearchParams(location.search)
const session = options.get('sessionToken') ?? bootstrap.demoSessionToken
const operator = options.get('operator') ?? bootstrap.demoOperator
const currency = options.get('currency') ?? bootstrap.demoCurrency ?? 'TON'
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 9 })
const decimal = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const sideName = { LEFT: 'влево', RIGHT: 'вправо' }
const balance = document.querySelector('#balance')
const currencyLabel = document.querySelector('#currency')
const stakeCurrency = document.querySelector('#stake-currency')
const streak = document.querySelector('#streak')
const multiplier = document.querySelector('#multiplier')
const next = document.querySelector('#next')
const payout = document.querySelector('#payout')
const collect = document.querySelector('#collect')
const deposit = document.querySelector('#deposit')
const retry = document.querySelector('#retry')
const feedback = document.querySelector('#feedback')
const stakes = [...document.querySelectorAll('[data-stake]')]
const shots = [...document.querySelectorAll('[data-side]')]
const proof = document.querySelector('#proof')
const proofResult = document.querySelector('#proof-result')
const verify = document.querySelector('#verify')
const shotAnimation = createShotAnimation(document.querySelector('#pitch'))
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
const encoder = new TextEncoder()

let socket
let current
let stake
let pending
let playing = false
let animationId = 0
let reconnects = 0
let watchdog = 0

function clientSeed() {
  const key = 'fair-casino.pepe.seed'
  const seed = hex(crypto.getRandomValues(new Uint8Array(16)))
  try {
    const previous = localStorage.getItem(key)
    if (previous && /^[a-f0-9]{32}$/.test(previous)) return previous
    localStorage.setItem(key, seed)
  } catch {
    // An isolated Telegram webview can block storage.
  }
  return seed
}

const seed = clientSeed()

function money(amount) {
  return number.format(currency === 'XTR' ? amount : amount / 1e9)
}

const unit = currency === 'XTR' ? '⭐' : 'TON'

function show(message, tone = '') {
  feedback.textContent = message
  feedback.dataset.tone = tone
}

const active = round => round?.status === 'ACTIVE'
const settling = round => round?.status === 'PAYOUT' || round?.status === 'FUNDING'

function render() {
  const round = current?.round
  const busy = playing || !!pending || settling(round) || socket?.readyState !== WebSocket.OPEN
  const permitted = current?.stakes ?? []
  if (!permitted.includes(stake) || (!active(round) && stake > current.balance)) {
    stake = permitted.find(value => value <= current.balance) ?? permitted[0]
  }

  balance.textContent = current ? money(current.balance) : '—'
  currencyLabel.textContent = unit
  stakeCurrency.textContent = unit
  streak.textContent = round?.goals ?? 0
  multiplier.textContent = `×${decimal.format((round?.multiplier ?? 100) / 100)}`
  const openingMultiplier = current ? (current.firstMultiplier ?? 185) : null
  const nextMultiplier = active(round) ? round.nextMultiplier : openingMultiplier
  next.textContent = nextMultiplier == null ? '—' : `×${decimal.format(nextMultiplier / 100)}`
  payout.textContent = current ? `${money(active(round) ? round.payout : 0)} ${unit}` : '—'
  collect.disabled = busy || !active(round) || round.goals === 0
  deposit.hidden = !current || active(round) || permitted.some(value => value <= current.balance)

  for (const [index, button] of stakes.entries()) {
    const amount = permitted[index]
    button.textContent = amount == null ? '—' : money(amount)
    button.disabled = busy || !current || active(round) || amount == null || amount > current.balance
    button.setAttribute('aria-pressed', String(amount != null && amount === (active(round) ? round.stake : stake)))
  }
  const canShoot = !busy && !!current && stake != null && (active(round) || stake <= current.balance)
  for (const button of shots) button.disabled = !canShoot

  proof.hidden = !round
  verify.disabled = !round?.serverSeed
  if (round) {
    for (const key of ['reference', 'commitment', 'clientSeed', 'tonSeed', 'serverSeed']) {
      document.querySelector('#proof-' + key).textContent = round[key] ?? 'Раскроется после раунда'
    }
  }
}

function send(type, fields = {}, action = { type, ...fields }) {
  if (socket?.readyState !== WebSocket.OPEN) return false
  window.clearTimeout(watchdog)
  pending = action
  socket.send(JSON.stringify({ type, ...fields }))
  watchdog = window.setTimeout(() => {
    if (!pending || !socket) return
    socket.close()
  }, 12000)
  render()
  return true
}

function shoot(side) {
  if (playing || pending || !current || settling(current.round)) return
  const round = current.round
  if (active(round)) {
    if (send('shot', { reference: round.reference, index: round.shots.length, side })) show('Удар…')
  } else if (stake <= current.balance) {
    if (send('start', { amount: stake }, { type: 'start', side })) show('Принимаем ставку…')
  }
}

function describe(round) {
  if (round?.status === 'PAID') show(`Зачислено ${money(round.payout)} ${unit}. Выберите угол для новой серии.`, 'goal')
  else if (round?.status === 'LOST') show('Сейв! Пепе поймал мяч. Ставка проиграна.', 'save')
  else if (settling(round)) show('Проверяем состояние расчёта…')
  else if (active(round) && round.goals > 0) show('Заберите выигрыш или бейте ещё.')
  else show('Выберите левый или правый угол.')
}

function received(state) {
  window.clearTimeout(watchdog)
  const action = pending
  pending = null
  reconnects = 0
  retry.hidden = true
  proofResult.textContent = ''

  const round = state.round
  if (action?.type === 'shot' && round?.reference === action.reference
    && round.shots.length === action.index + 1) {
    const last = round.shots[action.index]
    playing = true
    const id = ++animationId
    const duration = shotAnimation.play(last.side.toLowerCase(), last.keeper.toLowerCase())
    render()
    window.setTimeout(() => {
      if (id !== animationId) return
      current = state
      playing = false
      if (round.status === 'ACTIVE') show(`Гол! Пепе прыгнул ${sideName[last.keeper]}. Бейте ещё или заберите выигрыш.`, 'goal')
      else describe(round)
      render()
    }, duration)
    return
  }

  current = state
  if (action?.type === 'start' && active(round) && round.shots.length === 0 && action.side) {
    render()
    shoot(action.side)
    return
  }
  if (action?.type === 'cashout' && round?.status === 'PAID') shotAnimation.reset()
  describe(round)
  render()
}

const errorLabels = {
  'Session not found': 'Сеанс истёк. Откройте игру из лобби заново.',
  'Session expired': 'Сеанс истёк. Откройте игру из лобби заново.',
  'Not authenticated': 'Откройте игру из лобби заново.',
}

function receivedError(frame) {
  window.clearTimeout(watchdog)
  const action = pending
  pending = null
  const known = Object.hasOwn(errorLabels, frame.error) ? errorLabels[frame.error] : null
  const localized = /^[А-ЯЁ]/u.test(frame.error ?? '')
  show(known ?? (localized ? frame.error : 'Операция не завершилась. Проверяем состояние раунда.'), 'save')

  if (action && ['start', 'shot', 'cashout'].includes(action.type) && !known && !localized) {
    send('status')
    return
  }
  if (action?.type === 'status' || action?.type === 'auth') {
    current = undefined
    retry.hidden = false
  }
  render()
}

function connect() {
  if (!session || !operator) {
    show('Откройте игру из лобби Telegram.', 'save')
    render()
    return
  }

  const endpoint = new URL('/ws/pepe', location.href)
  endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const connection = new WebSocket(endpoint)
  socket = connection
  connection.addEventListener('open', () => send('auth', { token: session, operator, currency, clientSeed: seed }))
  connection.addEventListener('message', event => {
    let frame
    try { frame = JSON.parse(event.data) } catch { return }
    if (frame.type === 'error') receivedError(frame)
    if (frame.type === 'state') received(frame)
  })
  connection.addEventListener('close', () => {
    window.clearTimeout(watchdog)
    pending = null
    if (playing) {
      animationId++
      playing = false
      shotAnimation.reset()
    }
    show('Соединение прервано. Восстанавливаем сеанс…', 'save')
    render()
    if (++reconnects > 5) {
      retry.hidden = false
      show('Не удалось подключиться. Откройте игру заново.', 'save')
    } else {
      window.setTimeout(connect, Math.min(6000, 450 * 2 ** reconnects))
    }
  })
}

for (const button of stakes) button.addEventListener('click', () => {
  stake = current.stakes[stakes.indexOf(button)]
  render()
})
for (const button of shots) button.addEventListener('click', () => shoot(button.dataset.side.toUpperCase()))
collect.addEventListener('click', () => {
  const round = current?.round
  if (!playing && !pending && active(round) && round.goals > 0) {
    if (send('cashout', { reference: round.reference, index: round.shots.length })) show('Зачисляем выигрыш…')
  }
})
retry.addEventListener('click', () => location.reload())

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  shoot(event.key === 'ArrowLeft' ? 'LEFT' : 'RIGHT')
})

verify.addEventListener('click', async () => {
  const round = current?.round
  if (!round?.serverSeed) return
  verify.disabled = true
  try {
    const raw = encoder.encode(round.serverSeed)
    const commitment = hex(await crypto.subtle.digest('SHA-256', raw))
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const keepers = await Promise.all(round.shots.map(async (_, index) => {
      const message = `${round.clientSeed}:${round.tonSeed}:${round.reference}:${index + 1}`
      const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)))
      return (bytes[0] >> 4) % 2 === 0 ? 'LEFT' : 'RIGHT'
    }))
    if (current?.round === round) {
      proofResult.textContent = commitment === round.commitment && round.shots.every((shot, i) => shot.keeper === keepers[i])
        ? 'Хеш и результаты всех ударов совпадают.' : 'Результаты не совпали.'
    }
  } catch {
    proofResult.textContent = 'Не удалось проверить результаты в этом браузере.'
  } finally {
    render()
  }
})

connect()
render()
