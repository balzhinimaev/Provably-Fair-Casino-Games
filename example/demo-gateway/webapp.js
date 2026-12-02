// Presentation switch: preserve the provider integration while hiding its catalogue.
const SHOW_CODEJACKPOT = false

const walletErrors = {
  'custody unavailable': 'Кошелёк временно недоступен.',
  'invalid json': 'Некорректные данные запроса.',
  'invalid amount': 'Проверьте сумму.',
  'invalid destination': 'Проверьте адрес TON-кошелька.',
  'amount below minimum': 'Сумма ниже минимальной для вывода.',
  'insufficient funds': 'Недостаточно средств.',
  'bot unavailable': 'Бот временно недоступен.',
}

const withdrawalStatuses = {
  sent: 'Вывод отправлен в сеть TON.',
  pending: 'Заявка на вывод обрабатывается.',
  failed: 'Вывод не выполнен.',
}

function translateWalletError(message, fallback) {
  return typeof message === 'string' && Object.hasOwn(walletErrors, message) ? walletErrors[message] : fallback
}

const sdk = document.createElement('script')
sdk.src = 'https://telegram.org/js/telegram-web-app.js'
const loaded = new Promise((resolve, reject) => {
  sdk.addEventListener('load', () => resolve(window.Telegram?.WebApp), { once: true })
  sdk.addEventListener('error', reject, { once: true })
})
document.head.append(sdk)

const CURRENCY_KEY = 'fairCasinoCurrency'
let playCurrency = localStorage.getItem(CURRENCY_KEY) === 'XTR' ? 'XTR' : 'TON'
let walletState = { balance: '0', stars: '0', address: '', rubPerTon: null }

function toNano(value) {
  try {
    if (value == null || value === '') return 0n
    return BigInt(value)
  } catch {
    return 0n
  }
}

function formatTon(nanoton) {
  const value = toNano(nanoton)
  const whole = value / 1000000000n
  const frac = (value % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '')
  return frac ? `${whole}.${frac}` : whole.toString()
}

function formatTonChip(nanoton) {
  const value = toNano(nanoton)
  const whole = value / 1000000000n
  const frac = (value % 1000000000n).toString().padStart(9, '0').slice(0, 4).replace(/0+$/, '')
  return frac ? `${whole}.${frac}` : whole.toString()
}

function formatRub(nanoton, rubPerTon) {
  if (typeof rubPerTon !== 'number' || !Number.isFinite(rubPerTon) || rubPerTon <= 0) return '≈ — ₽'
  const rub = Number(nanoton) / 1e9 * rubPerTon
  return `≈ ${new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2 }).format(rub)}`
}

function parseTonInput(text) {
  const raw = String(text ?? '').trim().replace(',', '.')
  if (!/^\d+(\.\d{1,9})?$/.test(raw)) return null
  const [whole, frac = ''] = raw.split('.')
  return BigInt(whole) * 1000000000n + BigInt(frac.padEnd(9, '0'))
}

function lobbyHash() {
  const hash = location.hash
  if (hash === '#deposit' || hash === '#withdraw' || hash === '#referral') return hash.slice(1)
  return ''
}

let referralState = null
let referralRequest = 0
let telegramApp = null

function formatTonRu(value) {
  return formatTon(value).replace('.', ',')
}

function referralMessage(text) {
  const msg = document.querySelector('#referral-msg')
  if (msg) msg.textContent = text
}

function renderReferral() {
  const data = referralState
  if (!data) return
  const code = document.querySelector('#referral-code')
  if (code) code.textContent = data.code || '········'
  const rate = `${data.ratePercent}%`
  const min = `${formatTonRu(data.minDeposit)} TON`
  const welcome = `${formatTonRu(data.welcome)} TON`
  const cap = `${formatTonRu(data.maxReward)} TON`
  const set = (selector, text) => {
    const node = document.querySelector(selector)
    if (node) node.textContent = text
  }
  set('#referral-rate', rate)
  set('#referral-rate-text', rate)
  set('#referral-min', min)
  set('#referral-min-friend', min)
  set('#referral-welcome', welcome)
  set('#referral-cap', cap)
  set('#referral-invited', String(data.invited ?? 0))
  set('#referral-qualified', String(data.qualified ?? 0))
  set('#referral-earned', `${formatTonRu(data.earned)} TON`)
  const bannerCopy = document.querySelector('.referral-banner-copy')
  if (bannerCopy) bannerCopy.textContent = `${rate} с его депозита и ${welcome} ему`
  const list = document.querySelector('#referral-list')
  const empty = document.querySelector('#referral-empty')
  if (!list || !empty) return
  list.replaceChildren()
  const friends = Array.isArray(data.friends) ? data.friends : []
  empty.hidden = friends.length > 0
  const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })
  for (const friend of friends) {
    const item = document.createElement('li')
    item.className = 'referral-friend'
    const copy = document.createElement('span')
    const name = document.createElement('b')
    name.textContent = typeof friend.name === 'string' && friend.name ? friend.name : 'Друг'
    const meta = document.createElement('small')
    const when = Number.isFinite(friend.createdAt) ? dateFormat.format(friend.createdAt) : ''
    meta.textContent = friend.status === 'rewarded'
      ? `${when} · +${formatTonRu(friend.reward)} TON`
      : `${when} · депозит ${formatTonRu(friend.deposit)} / ${min}`
    copy.append(name, meta)
    const pill = document.createElement('span')
    pill.className = 'referral-pill'
    pill.dataset.status = friend.status === 'rewarded' ? 'rewarded' : 'waiting'
    pill.textContent = friend.status === 'rewarded' ? 'Начислено' : 'Ждёт депозит'
    item.append(copy, pill)
    list.append(item)
  }
}

async function loadReferral() {
  const requestId = ++referralRequest
  const response = await fetch('/telegram/referral', { cache: 'no-store' })
  if (requestId !== referralRequest) return
  if (!response.ok) throw new Error('referral unavailable')
  referralState = await response.json()
  if (requestId !== referralRequest) return
  renderReferral()
}

async function copyReferral() {
  const value = referralState?.link || referralState?.code
  if (!value) {
    referralMessage('Ссылка ещё готовится. Откройте страницу ещё раз.')
    return
  }
  await navigator.clipboard.writeText(value)
  referralMessage(referralState.link ? 'Ссылка скопирована.' : 'Код скопирован.')
  telegramApp?.HapticFeedback?.notificationOccurred('success')
}

function shareReferral() {
  const link = referralState?.link
  if (!link) {
    copyReferral().catch(() => referralMessage('Скопируйте код вручную.'))
    return
  }
  const text = 'Fair Casino — честные игры в Telegram. Зайди по моей ссылке: после депозита тебе начислят бонус.'
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`
  telegramApp?.HapticFeedback?.impactOccurred('light')
  if (telegramApp?.openTelegramLink) telegramApp.openTelegramLink(share)
  else window.open(share, '_blank', 'noopener')
}

function setMenuOpen(open) {
  const chip = document.querySelector('#wallet-chip')
  const menu = document.querySelector('#wallet-menu')
  if (!chip || !menu) return
  chip.setAttribute('aria-expanded', String(open))
  menu.hidden = !open
}

function setPlayCurrency(currency) {
  playCurrency = currency === 'XTR' ? 'XTR' : 'TON'
  localStorage.setItem(CURRENCY_KEY, playCurrency)
  document.cookie = `fair_casino_currency=${playCurrency}; Path=/; Max-Age=31536000; Secure; SameSite=None`
  renderCurrency()
}

function renderCurrency() {
  const chipTon = document.querySelector('#wallet-chip-ton')
  const balance = document.querySelector('#wallet-balance')
  const rub = document.querySelector('#wallet-balance-rub')
  const stars = toNano(walletState.stars).toString()
  if (playCurrency === 'XTR') {
    if (chipTon) chipTon.textContent = `${stars} ⭐`
    if (balance) balance.textContent = `${stars} ⭐`
    if (rub) rub.textContent = 'Звёзды Telegram'
  } else {
    if (chipTon) chipTon.textContent = `${formatTonChip(walletState.balance)} TON`
    if (balance) balance.textContent = `${formatTon(walletState.balance)} TON`
    if (rub) rub.textContent = formatRub(walletState.balance, walletState.rubPerTon)
  }
  for (const node of document.querySelectorAll('[data-balance-mirror]')) {
    node.textContent = balance?.textContent || chipTon?.textContent || '—'
  }
  for (const button of document.querySelectorAll('.account-switch [data-currency]')) {
    button.setAttribute('aria-pressed', String(button.dataset.currency === playCurrency))
  }
  applyPlayLinks()
  syncWalletView()
}

function applyPlayLinks() {
  const currency = playCurrency
  document.querySelectorAll('a[href^="/play/"]').forEach(link => {
    const url = new URL(link.getAttribute('href'), location.origin)
    const starsOk = 'starsOk' in link.dataset || url.pathname.includes('/mines/')
      || url.pathname.includes('/lucky/') || url.pathname.includes('/telefly/')
      || url.pathname.includes('/plinko/')
    if (currency === 'XTR' && !starsOk) {
      link.hidden = true
      return
    }
    link.hidden = false
    url.searchParams.set('currency', starsOk ? currency : 'TON')
    link.setAttribute('href', `${url.pathname}${url.search}`)
  })
}

function syncWalletView() {
  const tab = lobbyHash()
  const page = document.querySelector('#wallet-page')
  const referral = document.querySelector('#referral')
  const lobby = document.querySelector('#lobby-view')
  const depositTab = document.querySelector('#deposit-tab')
  const withdrawForm = document.querySelector('#withdraw-form')
  const title = document.querySelector('#wallet-page-title')
  const tonDeposit = document.querySelector('#ton-deposit')
  const starsDeposit = document.querySelector('#stars-deposit')
  const starsWithdraw = document.querySelector('#stars-withdraw-note')
  const walletTab = tab === 'deposit' || tab === 'withdraw'
  if (!page || !lobby) return
  page.hidden = !walletTab
  if (referral) referral.hidden = tab !== 'referral'
  lobby.hidden = Boolean(tab)
  if (!walletTab) return
  const isDeposit = tab === 'deposit'
  const stars = playCurrency === 'XTR'
  depositTab.hidden = !isDeposit
  if (tonDeposit) tonDeposit.hidden = stars
  if (starsDeposit) starsDeposit.hidden = !stars
  if (withdrawForm) withdrawForm.hidden = isDeposit || stars
  if (starsWithdraw) starsWithdraw.hidden = isDeposit || !stars
  title.textContent = isDeposit ? 'Пополнение' : 'Вывод'
  for (const link of document.querySelectorAll('[data-wallet-tab]')) {
    if (link.dataset.walletTab === tab) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
}

async function loadWallet() {
  const widget = document.querySelector('#wallet-widget') || document.querySelector('#wallet-panel')
  const address = document.querySelector('#wallet-address')
  if (widget) widget.hidden = false
  const response = await fetch('/telegram/wallet', { cache: 'no-store' })
  if (!response.ok) throw new Error('wallet unavailable')
  const data = await response.json()
  walletState = {
    balance: data.balance ?? '0',
    stars: data.stars ?? '0',
    address: data.address ?? '',
    rubPerTon: data.rubPerTon,
  }
  if (address) {
    if ('value' in address) address.value = walletState.address
    else address.textContent = walletState.address
  }
  if (widget) {
    widget.hidden = false
    widget.dataset.address = walletState.address
  }
  renderCurrency()
  const msg = document.querySelector('#wallet-msg')
  const depositMsg = document.querySelector('#deposit-msg')
  if (msg && !msg.dataset.sticky) msg.textContent = ''
  if (depositMsg && !depositMsg.dataset.sticky) depositMsg.textContent = ''
}

async function buyStars(amount, app) {
  const msg = document.querySelector('#deposit-msg')
  if (msg) {
    msg.dataset.sticky = '1'
    msg.textContent = 'Открываем оплату звёздами…'
  }
  const response = await fetch('/telegram/stars-invoice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !data.invoiceUrl) {
    if (msg) msg.textContent = translateWalletError(data.error, 'Не удалось создать счёт для оплаты звёздами.')
    return
  }
  if (!app?.openInvoice) {
    if (msg) msg.textContent = 'Оплата звёздами доступна только в Telegram.'
    return
  }
  app.openInvoice(data.invoiceUrl, async status => {
    if (status === 'paid') {
      if (msg) msg.textContent = 'Звёзды оплачены. Обновляем баланс…'
      await loadWallet().catch(() => {})
      if (msg) msg.textContent = 'Звёзды зачислены на игровой счёт.'
    } else if (status === 'cancelled') {
      if (msg) msg.textContent = 'Оплата отменена.'
    } else if (msg) {
      msg.textContent = 'Оплата не завершена.'
    }
  })
}

async function loadCodeJackpot(app, catalogueRequest) {
  const section = document.querySelector('#codejackpot')
  if (!section) return
  const response = await catalogueRequest
  if (!response?.ok) return
  const { games } = await response.json()
  const search = section.querySelector('#codejackpot-search')
  const grid = section.querySelector('#codejackpot-grid')
  const cardTemplate = section.querySelector('#codejackpot-card')
  const more = section.querySelector('#codejackpot-more')
  const results = section.querySelector('#codejackpot-results')
  const status = section.querySelector('#codejackpot-status')
  const player = document.querySelector('#codejackpot-player')
  const frame = player.querySelector('#codejackpot-frame')
  const external = player.querySelector('#codejackpot-external')
  const open = player.querySelector('#codejackpot-open')
  const externalStatus = player.querySelector('#codejackpot-external-status')
  const backButton = app?.isVersionAtLeast('6.1') ? app.BackButton : null
  const pageSize = 12
  let matching = games
  let launchCard
  let externalRequest

  function createCard(game) {
    const card = cardTemplate.content.firstElementChild.cloneNode(true)
    card.dataset.gameId = game.id
    card.querySelector('.provider-card-name').textContent = game.name
    const studio = card.querySelector('.provider-card-studio')
    studio.textContent = game.provider
    studio.hidden = !game.provider
    if (game.image) {
      const img = card.querySelector('img')
      img.addEventListener('error', () => { img.hidden = true }, { once: true })
      img.hidden = false
      img.src = game.image
    }
    return card
  }

  function renderNextPage() {
    const cards = matching.slice(grid.childElementCount, grid.childElementCount + pageSize).map(createCard)
    grid.append(...cards)
    more.hidden = grid.childElementCount >= matching.length
    results.textContent = matching.length
      ? `Показано ${grid.childElementCount} из ${matching.length}`
      : 'Игры не найдены.'
    return cards[0]
  }

  function filterGames() {
    const term = search.value.trim().toLowerCase()
    matching = term ? games.filter(game => `${game.name} ${game.provider}`.toLowerCase().includes(term)) : games
    grid.replaceChildren()
    renderNextPage()
  }

  function showCardFeedback(card, text) {
    const feedback = card.querySelector('.provider-card-feedback')
    feedback.textContent = text
    feedback.hidden = !text
  }

  function resetExternal() {
    external.hidden = false
    external.disabled = false
    external.textContent = 'Открыть в браузере'
    open.hidden = true
    open.removeAttribute('href')
    externalStatus.textContent = ''
  }

  async function requestLaunch(gameId, signal) {
    const result = await fetch('/telegram/codejackpot/launch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        gameId,
        platform: matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop',
      }),
    })
    if (!result.ok) throw new Error('CodeJackpot launch failed')
    const { url } = await result.json()
    const gameUrl = new URL(url)
    if (gameUrl.protocol !== 'https:' || gameUrl.origin === location.origin) {
      throw new Error('Invalid CodeJackpot launch URL')
    }
    return gameUrl.href
  }

  function closePlayer() {
    player.close()
  }

  search.addEventListener('input', filterGames)
  more.addEventListener('click', () => { renderNextPage()?.focus() })
  grid.addEventListener('click', async event => {
    const card = event.target.closest('.provider-card')
    if (!card || launchCard) return
    launchCard = card
    card.setAttribute('aria-disabled', 'true')
    showCardFeedback(card, 'Запуск…')
    status.textContent = 'Готовим игру…'
    try {
      const url = await requestLaunch(card.dataset.gameId)
      frame.title = card.querySelector('.provider-card-name').textContent
      player.showModal()
      frame.src = url
      showCardFeedback(card, '')
      status.textContent = ''
      backButton?.onClick(closePlayer)
      backButton?.show()
    } catch {
      launchCard = undefined
      showCardFeedback(card, 'Повторить запуск')
      status.textContent = 'Не удалось подготовить игру. Попробуйте ещё раз.'
    } finally {
      card.removeAttribute('aria-disabled')
    }
  })

  external.addEventListener('click', async () => {
    const request = new AbortController()
    externalRequest = request
    external.disabled = true
    externalStatus.textContent = ''
    try {
      const url = await requestLaunch(launchCard.dataset.gameId, request.signal)
      if (request.signal.aborted) return
      open.href = url
      open.hidden = false
      external.hidden = true
      open.focus()
    } catch {
      if (request.signal.aborted) return
      external.textContent = 'Повторить открытие в браузере'
      externalStatus.textContent = 'Не удалось подготовить ссылку для браузера.'
    } finally {
      if (!request.signal.aborted) {
        externalRequest = undefined
        external.disabled = false
      }
    }
  })
  open.addEventListener('click', event => {
    if (typeof app?.openLink === 'function') {
      event.preventDefault()
      app.openLink(open.href)
    }
    setTimeout(resetExternal, 0)
  })
  player.addEventListener('close', () => {
    frame.removeAttribute('src')
    externalRequest?.abort()
    externalRequest = undefined
    resetExternal()
    backButton?.offClick(closePlayer)
    backButton?.hide()
    const returnFocus = launchCard?.isConnected ? launchCard : search
    launchCard = undefined
    returnFocus.focus()
  })
  filterGames()
  section.hidden = false
}

if (location.pathname === '/telegram/') {
  const status = document.querySelector('#telegram-status')
  setPlayCurrency(playCurrency)
  addEventListener('hashchange', () => {
    setMenuOpen(false)
    syncWalletView()
    if (location.hash === '#referral') {
      document.querySelector('#referral')?.scrollIntoView({ block: 'start' })
      document.querySelector('#referral-title')?.focus({ preventScroll: true })
      loadReferral().catch(() => referralMessage('Не удалось обновить реферальную программу.'))
    }
  })
  try {
    const app = await loaded
    telegramApp = app
    app?.ready()
    app?.expand()
    if (app?.isVersionAtLeast?.('6.1')) {
      app.setHeaderColor?.('#10121e')
      app.setBackgroundColor?.('#10121e')
    }
    const displayName = app?.initDataUnsafe?.user?.first_name
    if (typeof displayName === 'string' && displayName.trim()) {
      document.querySelectorAll('[data-profile-name]').forEach(node => { node.textContent = displayName })
      document.querySelectorAll('[data-profile-initial]').forEach(node => { node.textContent = Array.from(displayName.trim())[0].toUpperCase() })
    }

    const options = app?.initData ? {
      method: 'POST',
      body: app.initData,
    } : {}
    const sessionUrl = '/telegram/session'
    const login = await fetch(sessionUrl, { ...options, cache: 'no-store' })
    if (login.status === 401) {
      status.textContent = 'Откройте лобби кнопкой «Играть» в чате с ботом.'
    } else {
      if (!login.ok) throw new Error('Telegram login unavailable')
      const catalogueRequest = SHOW_CODEJACKPOT
        ? fetch('/telegram/codejackpot/games').catch(() => null)
        : Promise.resolve(null)
      if (app?.initData && !(await fetch(sessionUrl, { cache: 'no-store' })).ok) {
        status.textContent = 'Не удалось сохранить сессию. Откройте приложение в Telegram.'
      } else {
        document.querySelectorAll('a[href^="/play/"]').forEach(link => { link.inert = false })
        status.hidden = true
        loadCodeJackpot(app, catalogueRequest).catch(() => {})
        try {
          await loadWallet()
        } catch {
          status.hidden = false
          status.textContent = 'Сессия есть, но кошелёк пока недоступен. Обновите позже.'
        }
        loadReferral().catch(() => {})
      }
    }

    document.querySelector('#wallet-chip')?.addEventListener('click', event => {
      event.stopPropagation()
      const chip = document.querySelector('#wallet-chip')
      setMenuOpen(chip?.getAttribute('aria-expanded') !== 'true')
    })
    document.querySelectorAll('.account-switch [data-currency]').forEach(button => {
      button.addEventListener('click', event => {
        event.stopPropagation()
        setPlayCurrency(button.dataset.currency)
      })
    })
    document.querySelector('#wallet-deposit')?.addEventListener('click', () => {
      setMenuOpen(false)
      location.hash = 'deposit'
    })
    document.querySelector('#wallet-withdraw')?.addEventListener('click', () => {
      setMenuOpen(false)
      location.hash = 'withdraw'
    })
    document.querySelector('#wallet-invite')?.addEventListener('click', () => {
      setMenuOpen(false)
      location.hash = 'referral'
    })
    document.querySelector('#referral-share')?.addEventListener('click', () => shareReferral())
    document.querySelector('#referral-copy')?.addEventListener('click', () => {
      copyReferral().catch(() => referralMessage('Скопируйте ссылку вручную.'))
    })
    document.addEventListener('click', event => {
      if (!event.target.closest('#wallet-widget')) setMenuOpen(false)
    })
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') setMenuOpen(false)
    })
    document.querySelector('#wallet-copy')?.addEventListener('click', async () => {
      const address = document.querySelector('#wallet-widget')?.dataset.address
        || document.querySelector('#wallet-address')?.textContent
      const msg = document.querySelector('#deposit-msg')
      if (!address || address === '—' || !msg) return
      try {
        await navigator.clipboard.writeText(address)
        msg.dataset.sticky = '1'
        msg.textContent = 'Адрес скопирован.'
      } catch {
        msg.textContent = 'Скопируйте адрес вручную.'
      }
    })
    document.querySelectorAll('[data-stars]').forEach(button => {
      button.addEventListener('click', () => {
        buyStars(Number(button.dataset.stars), app).catch(() => {
          const msg = document.querySelector('#deposit-msg')
          if (msg) msg.textContent = 'Не удалось открыть оплату звёздами.'
        })
      })
    })
    document.querySelector('#withdraw-form')?.addEventListener('submit', async event => {
      event.preventDefault()
      const msg = document.querySelector('#wallet-msg')
      const destination = document.querySelector('#withdraw-destination')?.value?.trim()
      const amount = parseTonInput(document.querySelector('#withdraw-amount')?.value)
      if (!destination || amount == null || amount <= 0n) {
        msg.textContent = 'Проверьте адрес и сумму.'
        return
      }
      msg.dataset.sticky = '1'
      msg.textContent = 'Отправляем вывод…'
      const response = await fetch('/telegram/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination, amount: amount.toString() }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        msg.textContent = translateWalletError(data.error, 'Вывод не выполнен.')
        return
      }
      msg.textContent = Object.hasOwn(withdrawalStatuses, data.status)
        ? withdrawalStatuses[data.status]
        : 'Не удалось получить статус вывода.'
      await loadWallet().catch(() => {})
    })

    addEventListener('message', event => {
      if (event.origin === location.origin && event.data?.type === 'openDeposit') {
        if (event.data.currency === 'XTR' || event.data.currency === 'TON') {
          setPlayCurrency(event.data.currency)
        }
        location.hash = 'deposit'
      }
    })
  } catch {
    status.textContent = 'Вход временно недоступен. Откройте приложение заново.'
  }
} else {
  const app = await loaded.catch(() => null)
  app?.ready()
  if (app?.isVersionAtLeast('6.1')) {
    app.BackButton.onClick(() => {
      const lobby = `${location.origin}/telegram/`
      if (document.referrer === lobby) history.back()
      else location.replace(lobby)
    })
    app.BackButton.show()
  }
}
