<script setup lang="ts">
import { russianError } from '../russianError'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PhClockCounterClockwise, PhQuestion, PhShieldCheck } from '@phosphor-icons/vue'
import GameHud from './GameHud.vue'
import HistoryDialog from './HistoryDialog.vue'
import RoundStrip from './RoundStrip.vue'
import GameBoard from './GameBoard.vue'
import ControlsPanel from './ControlsPanel.vue'
import ErrorScreen from './ErrorScreen.vue'
import FailOverlay from './FailOverlay.vue'
import CashoutOverlay from './CashoutOverlay.vue'
import TutorialOverlay from './TutorialOverlay.vue'
import FairnessModal from './FairnessModal.vue'
import MinesSheet from './MinesSheet.vue'
import MuteButton from './MuteButton.vue'
import { currencyRule, formatAmount, formatPayout, fromMinor, roundToStep, toMinor } from '../currency'
import { requestDeposit } from '../config'
import { useMines } from '../composables/useMines'
import { isMuted, playCashout, playExplosion, playStart, setMuted, stopAmbient, unlockAudio } from '../sound'
import { multiplierAt, nextMultiplier } from '../multiplier'
import { hasSeenTutorial, markTutorialSeen } from '../onboarding'
import { forceHideSplash, markAuthReady } from '../preload'
import { loadBet, loadMineCount, saveBet, saveMineCount } from '../prefs'

const { state, connected, error, fatalError, currency, clientSeed, setClientSeed, start, open, cashout, history, requestHistory } =
  useMines()

// App.vue only mounts this for a supported currency, so the rule is always present.
const rule = computed(() => currencyRule(currency.value)!)
const presets = computed(() => rule.value.presets)
const historyOpen = ref(false)
const historyFailed = ref(false)
const historyReady = computed(() => connected.value && state.value != null)
let historyTimer = 0

function loadHistory() {
  window.clearTimeout(historyTimer)
  historyFailed.value = !historyReady.value
  if (!historyReady.value) return
  requestHistory()
  historyTimer = window.setTimeout(() => (historyFailed.value = true), 8000)
}

watch([historyOpen, historyReady], ([open]) => {
  if (open) loadHistory()
  else window.clearTimeout(historyTimer)
})
watch(history, (rounds) => {
  if (rounds) {
    window.clearTimeout(historyTimer)
    historyFailed.value = false
  }
})

// Editable inputs for the NEXT round (used while there is no active round).
// Hydrated from the player's last session so they aren't re-asked.
const bet = ref(loadBet(currency.value, rule.value.min))
const mineCount = ref(loadMineCount(3))

const isActive = computed(() => state.value?.state === 'ACTIVE')
const showRepeat = computed(() => !isActive.value)

const betDisplay = computed(() =>
  isActive.value && state.value
    ? formatAmount(fromMinor(state.value.placeAmount, rule.value), rule.value)
    : formatAmount(bet.value, rule.value),
)
const minesDisplay = computed(() =>
  isActive.value && state.value ? state.value.mineCount : mineCount.value,
)
// For the verifier: the actual round's mine count (set on ACTIVE/FAIL/revealed WAIT),
// not the editable draft, so a finished round reproduces its real layout.
const fairnessMineCount = computed(() =>
  state.value?.fairness?.nonce != null ? state.value.mineCount : mineCount.value,
)

const balanceDisplay = computed(() => {
  const b = state.value?.player.balance
  return b == null ? '—' : formatAmount(fromMinor(b, rule.value), rule.value)
})

// ── Round multipliers (display only; the engine settles every amount) ────────
// `current` is whatever the engine reported for the last revealed cell, so it is
// never derived. `next` is a projection and hides itself if it cannot reproduce
// `current` — see multiplier.ts.
const openedCount = computed(() => state.value?.cells.length ?? 0)
const safeCount = computed(() => 25 - minesDisplay.value)
const boardHint = computed(() => {
  if (!state.value) return 'Подключение…'
  if (!connected.value) return 'Переподключение…'
  if (!isActive.value) return 'Выберите ставку и начните раунд.'
  return openedCount.value ? 'Откройте ещё клетку или заберите выигрыш.' : 'Выберите клетку.'
})

const currentMultiplier = computed(() => {
  const cells = state.value?.cells
  return cells && cells.length > 0 ? cells[cells.length - 1].multiplier : null
})

const nextProjection = computed(() =>
  isActive.value
    ? nextMultiplier(state.value?.mineCount ?? mineCount.value, openedCount.value, currentMultiplier.value)
    : null,
)

/** What one safe pick pays at the drafted mine count — the number that actually
 *  moves when the player changes the mine count. */
const firstMultiplier = computed(() => multiplierAt(mineCount.value, 1))

const primaryVariant = computed<'bet' | 'cashout'>(() => (isActive.value ? 'cashout' : 'bet'))

const primaryLabel = computed(() => {
  const s = state.value
  if (s && s.state === 'ACTIVE') {
    return `Забрать ${formatPayout(s.settleAmount, rule.value)}`
  }
  return 'Начать раунд'
})

// The cash-out label ends in a payout amount, so append the TON icon after it.
const primaryShowCurrency = computed(() => isActive.value)

function onBetChange(delta: number) {
  if (isActive.value) return
  bet.value = Math.max(rule.value.min, roundToStep(bet.value + delta * rule.value.step, rule.value))
}

function onBetSet(value: number) {
  if (isActive.value) return
  bet.value = Math.max(rule.value.min, roundToStep(value, rule.value))
}

// ── Mines bottom sheet ──────────────────────────────────────────────────────
const minesSheetOpen = ref(false)

function onMinesSelect(n: number) {
  mineCount.value = Math.min(24, Math.max(3, n))
  saveMineCount(mineCount.value)
  minesSheetOpen.value = false
}

// ── Insufficient-balance toast ──────────────────────────────────────────────
const toastMsg = ref<string | null>(null)
let toastTimer = 0

function showToast(msg: string) {
  toastMsg.value = msg
  window.clearTimeout(toastTimer)
  window.clearTimeout(historyTimer)
  toastTimer = window.setTimeout(() => (toastMsg.value = null), 2600)
}

watch(error, (message) => {
  if (message && !fatalError.value) showToast(russianError(message))
})

/** Starts a round, guarding against an over-balance stake. Persists the choice. */
function tryStart(amount: number, mines: number) {
  const minor = toMinor(amount, rule.value)
  const balance = state.value?.player.balance
  if (balance != null && minor > balance) {
    showToast('Недостаточно средств. Пополните баланс.')
    requestDeposit()
    return
  }
  playStart()
  start(minor, mines)
  saveBet(currency.value, amount)
  saveMineCount(mines)
}

function onRepeat() {
  const amount = loadBet(currency.value, rule.value.min)
  const mines = loadMineCount(mineCount.value)
  bet.value = amount
  mineCount.value = mines
  tryStart(amount, mines)
}

// ── Board / overlay state ─────────────────────────────────────────────────────
const mineIndex = ref<number | null>(null)
const failVisible = ref(false)
const shaking = ref(false)
// After dismissing the blast, the board is wiped until the next round starts.
const cleared = ref(false)
let lastOpened: number | null = null

// Cash-out win: the WAIT frame is zeroed, so capture the payout at tap time and
// reveal the celebration only once the server confirms with the WAIT transition.
const winVisible = ref(false)
const winAmount = ref('')
const cashoutPending = ref(false)
const celebrate = ref(0)
let capturedSettle = 0
let capturedPlace = 0

const boardCells = computed(() => (cleared.value ? [] : (state.value?.cells ?? [])))
const boardMine = computed(() => (cleared.value ? null : mineIndex.value))
const hiddenMines = computed(() => (cleared.value ? [] : (state.value?.mines ?? [])))

watch(
  () => state.value?.state,
  (s) => {
    cleared.value = false
    if (s === 'FAIL') {
      // The engine doesn't echo the fatal cell, so use the one we just opened.
      mineIndex.value = lastOpened
      failVisible.value = true
      cashoutPending.value = false
      playExplosion()
      shaking.value = true
      window.setTimeout(() => (shaking.value = false), 450)
      return
    }
    mineIndex.value = null
    failVisible.value = false
    if (s === 'WAIT' && cashoutPending.value) {
      cashoutPending.value = false
      if (capturedSettle > capturedPlace) {
        winAmount.value = formatPayout(capturedSettle, rule.value)
        winVisible.value = true
        celebrate.value++
      }
    }
  },
)

// ── Splash coordination (lives here, but force-hides on fatalError so it can't hang) ──
let authMarked = false
watch(
  () => state.value,
  (s) => {
    if (s && !authMarked) {
      authMarked = true
      markAuthReady()
    }
  },
)
watch(fatalError, (e) => {
  if (e) forceHideSplash()
})

// ── Audio ─────────────────────────────────────────────────────────────────────
const muted = ref(isMuted())

function onToggleMute() {
  muted.value = !muted.value
  setMuted(muted.value)
}

// Browser autoplay rules block audio until a user gesture; the first tap anywhere
// unlocks the context and starts the ambient bed.
function unlockOnce() {
  unlockAudio()
  window.removeEventListener('pointerdown', unlockOnce)
}

// ── Tutorial ───────────────────────────────────────────────────────────────────
const tutorialOpen = ref(false)

function onHelp() {
  unlockAudio()
  tutorialOpen.value = true
}

// ── Provably-fair modal ─────────────────────────────────────────────────────────
const fairnessOpen = ref(false)

function onApplySeed(seed: string) {
  setClientSeed(seed)
  fairnessOpen.value = false
}

function onTutorialDismiss() {
  markTutorialSeen()
  tutorialOpen.value = false
}

onMounted(() => {
  window.addEventListener('pointerdown', unlockOnce)
  tutorialOpen.value = !hasSeenTutorial()
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', unlockOnce)
  window.clearTimeout(toastTimer)
  stopAmbient()
})

// ── Actions ─────────────────────────────────────────────────────────────────────
function onPrimary() {
  if (isActive.value && state.value) {
    capturedSettle = state.value.settleAmount
    capturedPlace = state.value.placeAmount
    cashoutPending.value = true
    playCashout()
    cashout()
  } else {
    tryStart(bet.value, mineCount.value)
  }
}

function onCellOpen(index: number) {
  unlockAudio()
  lastOpened = index
  open(index)
}

function onFailDismiss() {
  failVisible.value = false
  cleared.value = true
}

function onWinDismiss() {
  winVisible.value = false
}
</script>

<template>
  <ErrorScreen v-if="fatalError" title="Ошибка сеанса" :detail="russianError(fatalError)" />
  <div v-else class="screen" :class="{ shake: shaking }">
    <GameHud :balance="balanceDisplay" :currency="currency">
      <template #actions>
        <button class="help press" type="button" aria-label="Как играть" @click="onHelp">
          <PhQuestion :size="20" weight="bold" />
        </button>
        <button
          class="help press"
          type="button"
          aria-label="Проверка честности"
          @click="fairnessOpen = true"
        >
          <PhShieldCheck :size="20" weight="bold" />
        </button>
        <MuteButton :muted="muted" @toggle="onToggleMute" />
      </template>
    </GameHud>

    <main class="game-layout" aria-label="Мины">
      <section class="arena" aria-label="Минное поле">
        <RoundStrip
          :active="isActive"
          :current="currentMultiplier"
          :next="nextProjection"
          :gems-found="isActive ? openedCount : 0"
          :gems-total="safeCount"
          :first="firstMultiplier"
        />
        <div class="board-wrap">
          <GameBoard
            :cells="boardCells"
            :mine-index="boardMine"
            :hidden-mines="hiddenMines"
            :interactive="isActive && connected"
            :celebrate="celebrate"
            @open="onCellOpen"
          />
        </div>
        <div class="board-caption">
          <span>{{ boardHint }}</span>
          <button class="history-button press" type="button" aria-haspopup="dialog" @click="historyOpen = true">
            <PhClockCounterClockwise :size="17" weight="bold" aria-hidden="true" /> История
          </button>
        </div>
      </section>
      <ControlsPanel
        :bet="betDisplay"
        :bet-rule="rule"
        :currency="currency"
        :presets="presets"
        :mine-count="minesDisplay"
        :primary-label="primaryLabel"
        :primary-show-currency="primaryShowCurrency"
        :primary-variant="primaryVariant"
        :inputs-disabled="isActive"
        :primary-disabled="!connected || !state"
        :show-repeat="showRepeat"
        @bet-change="onBetChange"
        @bet-set="onBetSet"
        @open-mines="minesSheetOpen = true"
        @primary="onPrimary"
        @repeat="onRepeat"
      />
      <Transition name="toast">
        <div v-if="toastMsg" class="toast" role="status">{{ toastMsg }}</div>
      </Transition>
    </main>

    <FailOverlay v-if="failVisible" @dismiss="onFailDismiss" />
    <CashoutOverlay v-if="winVisible" :amount="winAmount" :currency="currency" @dismiss="onWinDismiss" />
    <HistoryDialog
      v-if="historyOpen"
      :rounds="history"
      :failed="historyFailed"
      :currency="currency"
      :rule="rule"
      @close="historyOpen = false"
      @retry="loadHistory"
    />
    <TutorialOverlay v-if="tutorialOpen" @dismiss="onTutorialDismiss" />
    <FairnessModal
      v-if="fairnessOpen"
      :fairness="state?.fairness ?? null"
      :mine-count="fairnessMineCount"
      :client-seed="clientSeed"
      :locked="isActive"
      @close="fairnessOpen = false"
      @apply-seed="onApplySeed"
    />
    <MinesSheet
      v-if="minesSheetOpen"
      :value="mineCount"
      @select="onMinesSelect"
      @close="minesSheetOpen = false"
    />
  </div>
</template>

<style scoped>
.screen {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 100dvh;
  padding: var(--safe-top) clamp(10px, 3vw, 32px) max(12px, var(--safe-bottom));
  isolation: isolate;
  background: radial-gradient(ellipse at 30% 0%, #28251d 0%, transparent 48%), var(--mines-bg);
}

.game-layout {
  position: relative;
  width: min(100%, 66rem);
  margin: 10px auto 0;
  display: grid;
  align-items: start;
  gap: 10px;
}

.arena {
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--mines-line);
  border-radius: var(--r-ctl);
  background: var(--mines-surface);
  box-shadow: inset 0 1px #ffffff0b, 0 16px 42px #0004;
}

.board-wrap {
  position: relative;
  width: min(100%, 24rem, max(14rem, calc(100dvh - 348px)));
  aspect-ratio: 1;
  margin: 5px auto;
  border-radius: 12px;
  background: radial-gradient(ellipse at center, #1b2429, #101419 78%);
  box-shadow: inset 0 1px 5px #06090b99, 0 0 0 1px #6a777833;
}
.board-caption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 7px 1px;
  color: var(--mines-muted);
  font-size: .8rem;
}
.history-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  min-height: 40px;
  padding: 3px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mines-accent);
  font-size: .82rem;
  font-weight: 700;
  cursor: pointer;
}
.history-button:hover { background: var(--mines-hover); }

@media (min-width: 750px) {
  .game-layout {
    grid-template-columns: minmax(0, 1fr) minmax(265px, 32%);
    gap: 18px;
    margin-block: clamp(14px, 2.75vh, 28px) auto;
  }

  .arena { padding: 14px; }
  .board-wrap { width: min(100%, 33rem, max(17rem, calc(100dvh - 246px))); }
}

.help {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--tap);
  height: var(--tap);
  padding: 0;
  border-radius: 8px;
  border: 0;
  background: transparent;
  color: var(--mines-muted);
  cursor: pointer;
}

.help:hover { background: var(--mines-hover); color: var(--c-text); }

.toast {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translate(-50%, 0);
  z-index: 8;
  max-width: 88%;
  padding: 11px 18px;
  border-radius: var(--r-chip);
  background: var(--c-surface-2);
  border: 1px solid var(--c-line-2);
  box-shadow: var(--sh-2);
  color: var(--c-text);
  font-size: 13px;
  font-weight: 600;
  text-align: center;
  width: max-content;
  overflow-wrap: anywhere;
}

/* Enters and leaves in the same direction it lives, so a dismissal reads as the
   toast going back where it came from rather than blinking out. */
.toast-enter-active,
.toast-leave-active {
  transition:
    opacity var(--d-pop) var(--e-out),
    transform var(--d-pop) var(--e-out);
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px) scale(0.96);
}

.toast-enter-to,
.toast-leave-from {
  transform: translate(-50%, 0) scale(1);
}

.screen.shake {
  animation: screen-shake 0.45s ease-in-out;
}

/* Slight scale keeps the edges covered while the screen jolts. */
@keyframes screen-shake {
  0%,
  100% {
    transform: scale(1) translate(0, 0);
  }
  15% {
    transform: scale(1.03) translate(-7px, 4px);
  }
  35% {
    transform: scale(1.03) translate(7px, -4px);
  }
  55% {
    transform: scale(1.03) translate(-5px, -3px);
  }
  75% {
    transform: scale(1.03) translate(5px, 3px);
  }
  90% {
    transform: scale(1.02) translate(-2px, 1px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .screen.shake {
    animation: none;
  }
  .toast-enter-active,
  .toast-leave-active {
    transition: none;
  }
}
</style>
