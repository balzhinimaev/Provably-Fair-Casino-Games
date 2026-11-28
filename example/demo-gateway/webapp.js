const sdk = document.createElement('script')
sdk.src = 'https://telegram.org/js/telegram-web-app.js'
const loaded = new Promise((resolve, reject) => {
  sdk.addEventListener('load', () => resolve(window.Telegram?.WebApp), { once: true })
  sdk.addEventListener('error', reject, { once: true })
})
document.head.append(sdk)

if (location.pathname === '/telegram/') {
  const status = document.querySelector('#telegram-status')
  try {
    const app = await loaded
    app?.ready()
    app?.expand()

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
      if (app?.initData && !(await fetch(sessionUrl, { cache: 'no-store' })).ok) {
        status.textContent = 'Не удалось сохранить сессию. Откройте приложение в Telegram.'
      } else {
        document.querySelectorAll('a[href^="/play/"]').forEach(link => { link.inert = false })
        status.hidden = true
      }
    }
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
