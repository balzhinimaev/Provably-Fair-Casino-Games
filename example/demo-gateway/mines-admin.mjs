import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { computeHash, minePositions } from '../../catalog/mines/src/fairness.ts'

const mode = process.argv[2] === '--prepare' ? 'prepare' : 'active'
const [argument = '42', ...composeArgs] = process.argv.slice(mode === 'prepare' ? 3 : 2)

const activeQuery = `
SELECT json_build_object(
  'roundId', r.id::text, 'currency', r.currency, 'mineCount', m.mine_count,
  'serverSeed', m.server_seed, 'clientSeed', m.client_seed, 'tonSeed', m.ton_seed,
  'nonce', COALESCE(m.preview_nonce, r.id)::text
)
FROM mines_games m
JOIN rounds r ON r.id = m.round_id
JOIN players p ON p.id = r.player_id
JOIN brands b ON b.id = p.brand_id
WHERE b.identity = 'demo-operator' AND p.external_id = :'player_id'
  AND r.game = 'mines' AND r.closed_at IS NULL AND m.opened = ''
ORDER BY r.id;
`

const prepareQuery = `
INSERT INTO mines_demo_previews (player_id, mine_count, nonce, server_seed, client_seed, ton_seed, expires_at)
VALUES (:'player_id', (:'mine_count')::integer, (:'nonce')::bigint, :'server_seed', :'client_seed', :'ton_seed',
        now() + interval '10 minutes')
ON CONFLICT (player_id) DO UPDATE
SET mine_count = EXCLUDED.mine_count, nonce = EXCLUDED.nonce, server_seed = EXCLUDED.server_seed,
    client_seed = EXCLUDED.client_seed, ton_seed = EXCLUDED.ton_seed, expires_at = EXCLUDED.expires_at;
`

function compose(command, input) {
  return spawnSync('docker', ['compose', ...composeArgs, 'exec', '-T', ...command], {
    input, encoding: 'utf8', timeout: 10000,
  })
}

function query(sql, variables, readOnly) {
  const psql = 'exec psql -X -qAt -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1'
  const shell = readOnly ? 'export PGOPTIONS="-c default_transaction_read_only=on"\n' + psql : psql
  // Pass values through stdin as hex so seeds stay out of the Docker command line.
  const input = sql.replace(/:'([a-z_]+)'/g, (_, name) => {
    const hex = Buffer.from(String(variables[name]), 'utf8').toString('hex')
    return `convert_from(decode('${hex}', 'hex'), 'UTF8')`
  })
  const result = compose(['postgres', 'sh', '-c', shell], input)
  if (result.status !== 0) {
    throw new Error('Запрос к PostgreSQL не выполнен. Проверьте доступ к Docker и версию игрового сервера.')
  }
  return result.stdout.trim()
}

async function printField({ mineCount, serverSeed, clientSeed, tonSeed, nonce }) {
  const hash = await computeHash(serverSeed, clientSeed, tonSeed, nonce)
  const mines = new Set(await minePositions(hash, mineCount))
  for (let firstCell = 0; firstCell < 25; firstCell += 5) {
    const cells = Array.from({ length: 5 }, (_, column) => mines.has(firstCell + column) ? '*' : '.')
    console.log(cells.join(' '))
  }
  console.log('* — мина, . — безопасная клетка')
}

try {
  if (mode === 'prepare') {
    if (!/^(?:[3-9]|1[0-9]|2[0-4])$/.test(argument)) throw new Error('Укажите число мин от 3 до 24.')
    const configured = compose(['engine', 'printenv', 'MINES_DEMO_PREVIEW_PLAYER_ID'])
    const playerId = configured.stdout?.trim()
    if (configured.status !== 0 || !playerId) throw new Error('Подготовка Mines для демо-игрока не включена.')
    const settings = compose(['engine', 'printenv', 'TON_API_URL'])
    const tonApi = settings.stdout?.trim() || 'https://toncenter.com/api/v2'
    const response = await fetch(`${tonApi.replace(/\/$/, '')}/getMasterchainInfo`, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error(`Сервис TON вернул HTTP ${response.status}.`)
    const tonSeed = (await response.json()).result?.last?.root_hash
    if (typeof tonSeed !== 'string' || !/^[A-Za-z0-9+/_=-]{32,64}$/.test(tonSeed)) {
      throw new Error('Сервис TON не вернул хеш блока.')
    }
    const field = {
      mineCount: Number(argument),
      nonce: -(randomBytes(6).readUIntBE(0, 6) + 1),
      serverSeed: randomBytes(32).toString('hex'),
      clientSeed: randomBytes(16).toString('hex'),
      tonSeed,
    }
    query(prepareQuery, {
      player_id: playerId, mine_count: field.mineCount, nonce: field.nonce,
      server_seed: field.serverSeed, client_seed: field.clientSeed, ton_seed: field.tonSeed,
    }, false)
    console.log(`Подготовлено поле для демо-игрока ${playerId}, мин: ${field.mineCount}. Действует 10 минут.`)
    await printField(field)
  } else {
    if (!argument.trim() || argument.length > 128) throw new Error('Укажите идентификатор демо-игрока.')
    const rows = query(activeQuery, { player_id: argument }, true)
    if (!rows) console.log('У демо-игрока нет активных раундов без открытых клеток.')
    for (const row of rows ? rows.split('\n') : []) {
      const field = JSON.parse(row)
      console.log(`Раунд ${field.roundId} (${field.currency}), мин: ${field.mineCount}`)
      await printField(field)
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
