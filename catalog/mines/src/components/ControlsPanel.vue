<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { PhArrowCounterClockwise, PhBomb, PhCaretDown, PhMinus, PhPlus } from '@phosphor-icons/vue'
import PrimaryButton from './PrimaryButton.vue'
import TonIcon from './TonIcon.vue'
import { roundToStep, toMinor, type CurrencyRule } from '../currency'

const props = defineProps<{
  bet: string
  betRule: CurrencyRule
  currency: string
  presets: number[]
  mineCount: number | string
  primaryLabel: string
  primaryVariant: 'bet' | 'cashout'
  /** Render the TON icon after the primary label (cash-out payout). */
  primaryShowCurrency: boolean
  /** Bet / mines locked (during an active round). */
  inputsDisabled: boolean
  primaryDisabled: boolean
  /** Show the "repeat last bet" button (idle state only). */
  showRepeat: boolean
}>()

const emit = defineEmits<{
  betChange: [delta: number]
  betSet: [value: number]
  openMines: []
  primary: []
  repeat: []
}>()

const betDraft = ref<string | null>(null)
const typedBet = computed(() => {
  const text = betDraft.value?.trim() ?? ''
  if (!/^(?:[0-9]+(?:[.,][0-9]*)?|[.,][0-9]+)$/.test(text)) return null

  const value = Number(text.replace(',', '.'))
  if (!Number.isFinite(value) || value < props.betRule.min ||
      roundToStep(value, props.betRule) !== value ||
      !Number.isSafeInteger(toMinor(value, props.betRule))) return null
  return value
})
const invalidBet = computed(() => betDraft.value !== null && typedBet.value === null)

function commitBet() {
  if (props.inputsDisabled || betDraft.value === null) return true
  const value = typedBet.value
  if (value === null) return false
  betDraft.value = null
  emit('betSet', value)
  return true
}

watch(() => props.inputsDisabled, (disabled) => {
  if (disabled) betDraft.value = null
})

// Press-and-hold the bet steppers to keep changing the amount; a single tap
// still fires once. Repeats accelerate slightly after the initial hold delay.
let holdDelay = 0
let holdRepeat = 0

function changeBet(delta: number) {
  commitBet()
  betDraft.value = null
  emit('betChange', delta)
}

function startHold(delta: number) {
  stopHold()
  changeBet(delta)
  holdDelay = window.setTimeout(() => {
    holdRepeat = window.setInterval(() => emit('betChange', delta), 70)
  }, 360)
}

function stopHold() {
  window.clearTimeout(holdDelay)
  window.clearInterval(holdRepeat)
  holdDelay = 0
  holdRepeat = 0
}

onBeforeUnmount(stopHold)
</script>

<template>
  <section class="panel" aria-labelledby="controls-title">
    <h2 id="controls-title">{{ inputsDisabled ? 'Ход раунда' : 'Настройки раунда' }}</h2>
    <!-- Setup row: everything that defines the next round. Locked, and visibly
         so, while a round is running — the stake can no longer be changed. -->
    <div class="setup" :class="{ locked: inputsDisabled }">
      <div class="stake">
        <button
          class="step press"
          type="button"
          aria-label="Уменьшить ставку"
          :disabled="inputsDisabled"
          @pointerdown.prevent="startHold(-1)"
          @click="($event.detail === 0) && changeBet(-1)"
          @pointerup="stopHold"
          @pointerleave="stopHold"
          @pointercancel="stopHold"
        >
          <PhMinus :size="20" weight="bold" />
        </button>

        <div class="amount">
          <span class="amount__l">Ставка</span>
          <span class="amount__row">
            <input
              class="amount__v amount__input tnum"
              type="text"
              :inputmode="betRule.decimals ? 'decimal' : 'numeric'"
              aria-label="Сумма ставки"
              :aria-invalid="invalidBet"
              :title="`Минимум: ${betRule.min.toLocaleString('ru-RU')}. Знаков после запятой: ${betRule.decimals}.`"
              :style="{ width: `${Math.max(3, (betDraft ?? bet).length)}ch` }"
              :value="betDraft ?? bet"
              :disabled="inputsDisabled"
              @input="betDraft = ($event.target as HTMLInputElement).value"
              @blur="commitBet"
              @keydown.enter.prevent="commitBet() && ($event.target as HTMLInputElement).blur()"
              @keydown.esc.prevent="betDraft = null; ($event.target as HTMLInputElement).blur()"
            />
            <TonIcon :size="13" :currency="currency" />
          </span>
        </div>

        <button
          class="step press"
          type="button"
          aria-label="Увеличить ставку"
          :disabled="inputsDisabled"
          @pointerdown.prevent="startHold(1)"
          @click="($event.detail === 0) && changeBet(1)"
          @pointerup="stopHold"
          @pointerleave="stopHold"
          @pointercancel="stopHold"
        >
          <PhPlus :size="20" weight="bold" />
        </button>
      </div>

      <button
        class="mines press"
        type="button"
        :disabled="inputsDisabled"
        :aria-label="`Мины: ${mineCount}`"
        aria-haspopup="dialog"
        @click="emit('openMines')"
      >
        <PhBomb :size="17" weight="fill" />
        <span class="amount">
          <span class="amount__l">Мины</span>
          <span class="mines__n tnum">{{ mineCount }}</span>
        </span>
        <PhCaretDown :size="13" weight="bold" aria-hidden="true" />
      </button>
    </div>

    <div v-if="!inputsDisabled" class="presets" role="group" aria-label="Быстрый выбор ставки">
      <button
        v-for="p in presets"
        :key="p"
        class="preset press tnum"
        type="button"
        :disabled="inputsDisabled"
        @click="betDraft = null; emit('betSet', p)"
      >
        {{ p }}
      </button>
      <button
        v-if="showRepeat"
        class="preset press repeat"
        type="button"
        :disabled="primaryDisabled"
        aria-label="Повторить ставку"
        @click="betDraft = null; emit('repeat')"
      >
        <PhArrowCounterClockwise :size="17" weight="bold" />
      </button>
    </div>

    <PrimaryButton
      :label="primaryLabel"
      :currency="currency"
      :show-currency="primaryShowCurrency"
      :variant="primaryVariant"
      :disabled="primaryDisabled || invalidBet"
      @click="commitBet() && emit('primary')"
    />
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  width: 100%;
  min-width: 0;
  background: var(--mines-surface);
  border: 1px solid var(--mines-line);
  border-radius: var(--r-ctl);
  box-shadow: inset 0 1px #ffffff0b, 0 16px 42px #0004;
}

.panel h2 { margin: 0 0 3px; color: var(--c-text); font-size: 1rem; letter-spacing: -.02em; }

/* ── setup row ────────────────────────────────────────────────────────────── */
.setup {
  display: flex;
  align-items: stretch;
  gap: 9px;
  transition: opacity var(--d-pop) var(--e-out);
}

.setup.locked {
  opacity: 0.68;
}

.stake {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px;
  border-radius: var(--r-ctl);
  background: var(--mines-control);
  border: 1px solid var(--mines-line);
}

.step {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--c-text);
  cursor: pointer;
  touch-action: manipulation;
}

.step:disabled {
  cursor: default;
}

.amount {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.amount__l {
  font-size: .73rem;
  font-weight: 600;
  color: var(--mines-muted);
  line-height: 1;
}

.amount__row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
}

.amount__v {
  font-size: 1.18rem;
  font-weight: 700;
  color: var(--c-text);
  line-height: 1;
  letter-spacing: -0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.amount__input {
  min-width: 0;
  max-width: 100%;
  padding: 0 0 2px;
  border: 0;
  border-bottom: 1px solid currentColor;
  background: transparent;
  font-family: inherit;
  text-align: center;
  text-overflow: clip;
  cursor: text;
}

.amount__input:focus-visible {
  outline: 1px solid currentColor;
  outline-offset: 2px;
}

.amount__input[aria-invalid="true"] {
  border-bottom: 2px solid #ff7777;
}

.amount__input:disabled {
  border-color: transparent;
  opacity: 1;
  -webkit-text-fill-color: currentColor;
  cursor: default;
}


.mines {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 90px;
  padding: 0 8px;
  border: 1px solid var(--mines-line);
  border-radius: var(--r-ctl);
  background: var(--mines-control);
  color: var(--mines-muted);
  cursor: pointer;
  touch-action: manipulation;
}

.mines__n {
  font-size: 17px;
  font-weight: 700;
  color: var(--c-text);
  line-height: 1;
}

.mines:disabled {
  cursor: default;
}

/* ── quick amounts ────────────────────────────────────────────────────────── */
.presets {
  display: flex;
  gap: 6px;
}

.preset {
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 38px;
  padding: 0 4px;
  border: 1px solid var(--mines-line);
  border-radius: 8px;
  background: transparent;
  color: var(--c-text);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
}

.preset:not(:disabled):active {
  background: var(--c-surface-2);
}

.preset:disabled {
  opacity: 0.45;
  cursor: default;
}

.repeat {
  flex: 0 0 auto;
  width: 44px;
  color: var(--mines-muted);
}

.step:not(:disabled):hover, .preset:not(:disabled):hover, .mines:not(:disabled):hover { background: var(--mines-hover); }

@media (min-width: 750px) {
  .panel { padding: 16px; gap: 12px; }
  .panel h2 { font-size: 1.15rem; }
}
</style>
