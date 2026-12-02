<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { PhX } from '@phosphor-icons/vue'
import type { CurrencyRule } from '../currency'
import type { HistoryRound } from '../net/protocol'

const props = defineProps<{
  rounds?: HistoryRound[]
  failed: boolean
  currency: string
  rule: CurrencyRule
}>()
const emit = defineEmits<{ close: []; retry: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => dialog.value?.showModal())

const money = computed(() => new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: Math.log10(props.rule.scale),
}))
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
const currencyName = computed(() => props.currency === 'XTR' ? 'звёзды' : props.currency)
const net = computed(() => props.rounds?.reduce((sum, round) => sum + (round.payout - round.stake), 0) ?? 0)

function amount(value: number, signed = false) {
  const prefix = value < 0 ? '−' : signed && value > 0 ? '+' : ''
  return `${prefix}${money.value.format(Math.abs(value) / props.rule.scale)}`
}
</script>

<template>
  <dialog
    ref="dialog"
    class="history"
    aria-labelledby="history-title"
    @click.self="dialog?.close()"
    @close="emit('close')"
  >
    <div class="history-panel">
      <header class="history-header">
        <div><h2 id="history-title">История раундов</h2><p>Последние 30 раундов · {{ currencyName }}</p></div>
        <button class="close" type="button" aria-label="Закрыть историю" autofocus @click="dialog?.close()"><PhX :size="20" aria-hidden="true" /></button>
      </header>

      <div v-if="rounds?.length" class="history-summary">
        <span>Общий итог · раундов: {{ rounds.length }}</span>
        <strong class="tnum" :class="{ positive: net > 0, negative: net < 0 }">{{ amount(net, true) }} {{ currencyName }}</strong>
      </div>

      <div class="history-body">
        <table v-if="rounds?.length" class="rounds tnum" aria-label="Завершённые раунды">
          <colgroup><col class="round-column" /><col /><col /><col class="net-column" /></colgroup>
          <thead>
            <tr><th scope="col">Раунд</th><th scope="col">Ставка</th><th scope="col">Выплата</th><th scope="col">Итог</th></tr>
          </thead>
          <tbody>
            <tr v-for="(round, index) in rounds" :key="index">
              <th scope="row">
                <span class="result">{{ round.cashedOut ? 'Выплата получена' : 'Попадание на мину' }}</span>
                <time :datetime="round.closedAt">{{ date.format(new Date(round.closedAt)) }}</time>
                <span class="round-detail">Мины: {{ round.mines }} · кристаллы: {{ round.gems }}</span>
              </th>
              <td>{{ amount(round.stake) }}</td>
              <td>{{ amount(round.payout) }}</td>
              <td class="round-net" :class="{ positive: round.payout > round.stake, negative: round.payout < round.stake }">
                {{ amount(round.payout - round.stake, true) }}
              </td>
            </tr>
          </tbody>
        </table>
        <div v-else class="history-state" role="status">
          <template v-if="failed">
            <p>Не удалось загрузить историю раундов.</p>
            <button type="button" class="retry" @click="emit('retry')">Повторить</button>
          </template>
          <p v-else-if="rounds">На этом счёте пока нет завершённых раундов.</p>
          <p v-else>Загрузка раундов…</p>
        </div>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.history {
  width: min(40rem, calc(100% - 24px));
  max-height: min(84dvh, 48rem);
  padding: 0;
  border: 1px solid var(--mines-line);
  border-radius: var(--r-ctl);
  overflow: hidden;
  background: var(--mines-panel);
  color: var(--c-text);
  box-shadow: 0 18px 70px #050509a8;
}
.history::backdrop { background: #09090dbc; }
.history-panel {
  max-height: min(84dvh, 48rem);
  display: flex;
  flex-direction: column;
}
.history-header, .history-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--mines-line);
}
.history-header { padding-block: 16px; }
.close {
  display: grid;
  place-items: center;
  flex: none;
  width: 42px;
  height: 42px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mines-muted);
  cursor: pointer;
}
.close:hover, .retry:hover { background: var(--mines-hover); color: var(--c-text); }
h2, p { margin: 0; }
h2 { font-family: Georgia, 'Times New Roman', serif; font-size: 1.58rem; font-weight: 600; letter-spacing: -.03em; }
p, time, .round-detail { color: var(--mines-muted); font-size: .82rem; }
.history-summary { background: var(--mines-surface); color: var(--mines-muted); font-size: .91rem; }
.history-summary strong { color: var(--c-text); text-align: right; overflow-wrap: anywhere; }

.history-body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.rounds { width: 100%; table-layout: fixed; border-spacing: 0; }
.round-column { width: 42%; }
.net-column { width: 22%; }
.rounds th, .rounds td {
  padding: 10px 6px;
  text-align: right;
  vertical-align: middle;
  overflow-wrap: anywhere;
}
.rounds :is(th, td):first-child { padding-inline-start: 18px; text-align: left; }
.rounds :is(th, td):last-child { padding-inline-end: 18px; }
thead th {
  position: sticky;
  top: 0;
  background: var(--mines-control);
  color: var(--mines-muted);
  font-size: .79rem;
  font-weight: 650;
}
tbody th, tbody td { border-bottom: 1px solid var(--mines-line); font-size: .88rem; }
tbody tr:last-child > * { border-bottom: 0; }
.result { display: block; font-weight: 680; }
time, .round-detail { display: block; font-weight: 450; }
time { margin-top: 2px; }
.round-net { font-weight: 700; }
.positive, .history-summary strong.positive { color: #9eecc2; }
.negative, .history-summary strong.negative { color: #ffc4d2; }
.history-state { display: grid; gap: 10px; place-items: center; text-align: center; padding: 30px 12px; }
.retry { padding: 8px 12px; border: 1px solid var(--mines-line); border-radius: 8px; color: var(--c-text); background: var(--mines-control); cursor: pointer; }

@media (max-width: 749px) {
  .history { inset: auto 0 0; width: 100%; max-width: 100%; margin: auto auto 0; border-radius: 14px 14px 0 0; }
  .history-body { padding-bottom: var(--safe-bottom); }
}
@media (max-width: 380px) {
  .history-header, .history-summary, .rounds :is(th, td):first-child { padding-inline-start: 10px; }
  .history-header, .history-summary, .rounds :is(th, td):last-child { padding-inline-end: 10px; }
  .rounds th, .rounds td { padding-inline: 4px; }
  tbody th, tbody td { font-size: .82rem; }
  time, .round-detail { font-size: .74rem; }
}
</style>
