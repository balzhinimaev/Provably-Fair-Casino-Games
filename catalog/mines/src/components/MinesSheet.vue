<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { multiplierAt } from '../multiplier'

const props = defineProps<{ value: number }>()
const emit = defineEmits<{ select: [n: number]; close: [] }>()

const local = ref(props.value)
const presets = [3, 5, 10, 15, 20]
const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => dialog.value?.showModal())

function confirm() {
  dialog.value?.close()
  emit('select', local.value)
}

// The whole point of this sheet is the trade-off, so show it as the slider
// moves: more mines means a bigger step per pick and a worse chance of getting
// one. Without these two numbers the slider is an unlabelled risk dial.
const perPick = computed(() => multiplierAt(local.value, 1))
const safeChance = computed(() => ((25 - local.value) / 25) * 100)
</script>

<template>
  <dialog ref="dialog" class="root" aria-labelledby="mines-sheet-title" @click.self="dialog?.close()" @close="emit('close')">
    <div class="sheet">
      <div class="head">
        <span id="mines-sheet-title" class="title">Количество мин</span>
        <span class="val tnum">{{ local }}</span>
      </div>

      <div class="stats">
        <div class="stat">
          <span class="stat__l">Первый кристалл</span>
          <span class="stat__v tnum">×{{ perPick.toFixed(2) }}</span>
        </div>
        <div class="stat">
          <span class="stat__l">Шанс найти кристалл</span>
          <span class="stat__v tnum">{{ safeChance.toFixed(0) }}%</span>
        </div>
      </div>

      <div class="mine-presets" role="group" aria-label="Быстрый выбор числа мин">
        <button
          v-for="count in presets"
          :key="count"
          class="mine-preset press"
          type="button"
          :aria-pressed="local === count"
          @click="local = count"
        >{{ count }}</button>
      </div>
      <input
        class="slider"
        type="range"
        min="3"
        max="24"
        step="1"
        aria-label="Количество мин"
        autofocus
        :value="local"
        @input="local = Number(($event.target as HTMLInputElement).value)"
      />
      <div class="scale">
        <span>3</span>
        <span>24</span>
      </div>

      <div class="sheet-actions">
        <button class="cancel press" type="button" @click="dialog?.close()">Отмена</button>
        <button class="apply press" type="button" @click="confirm">Подтвердить</button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.root {
  width: min(100%, 30rem);
  padding: 0;
  border: 0;
  border-radius: var(--r-sheet);
  background: var(--mines-panel);
  color: var(--c-text);
  animation: rise var(--d-sheet) var(--e-sheet) both;
}
.root::backdrop { background: #0b0714b8; animation: veil 0.22s var(--e-out) both; }

@media (max-width: 749px) {
  .root { inset: auto 0 0; margin: auto auto 0; border-radius: var(--r-sheet) var(--r-sheet) 0 0; }
}

@keyframes veil {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.sheet {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 10px var(--pad-x) calc(var(--safe-bottom) + 18px);
  background: var(--mines-panel);
  border-top: 1px solid var(--mines-line);
  box-shadow: var(--sh-2);
}

@keyframes rise {
  from {
    transform: translateY(100%);
  }
  to {
    transform: translateY(0);
  }
}

.head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.title {
  font-size: 17px;
  font-weight: 700;
  color: var(--c-text);
}

.val {
  font-size: 26px;
  font-weight: 700;
  line-height: 1;
  color: var(--c-lose);
}

.stats {
  display: flex;
  gap: 9px;
}

.stat {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 11px 13px;
  border-radius: var(--r-ctl);
  background: var(--mines-control);
  border: 1px solid var(--c-line);
}

.stat__l {
  font-size: .77rem;
  font-weight: 600;
  color: var(--mines-muted);
}

.stat__v {
  font-size: 19px;
  font-weight: 700;
  line-height: 1;
  color: var(--c-text);
}

.mine-presets { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
.mine-preset {
  min-height: 40px;
  padding: 0;
  border: 1px solid var(--mines-line);
  border-radius: 9px;
  background: var(--mines-control);
  color: var(--c-text);
  font-size: .9rem;
  font-weight: 700;
  cursor: pointer;
}
.mine-preset:hover { background: var(--mines-hover); }
.mine-preset[aria-pressed="true"] { background: var(--mines-accent); color: #190c2b; }

.slider {
  width: 100%;
  height: 28px;
  margin: 0;
  appearance: none;
  -webkit-appearance: none;
  background: transparent;
}

.slider::-webkit-slider-runnable-track {
  height: 5px;
  border-radius: var(--r-chip);
  background: var(--c-surface-2);
}

.slider::-moz-range-track {
  height: 5px;
  border-radius: var(--r-chip);
  background: var(--c-surface-2);
}

/* A 26px thumb is the smallest that stays comfortable to drag with a thumb on
   a phone; the track stays thin so the value is still readable underneath. */
.slider::-webkit-slider-thumb {
  appearance: none;
  -webkit-appearance: none;
  width: 26px;
  height: 26px;
  margin-top: -10.5px;
  border-radius: 50%;
  border: 3px solid var(--c-surface);
  background: var(--c-lose);
  box-shadow: var(--sh-1);
}

.slider::-moz-range-thumb {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 3px solid var(--c-surface);
  background: var(--c-lose);
  box-shadow: var(--sh-1);
}

.scale {
  display: flex;
  justify-content: space-between;
  margin-top: -10px;
  font-size: 11px;
  font-weight: 600;
  color: var(--c-text-3);
}

.sheet-actions { display: grid; grid-template-columns: 1fr 1.5fr; gap: 8px; }

.apply, .cancel {
  height: 52px;
  border: 1px solid transparent;
  border-radius: var(--r-ctl);
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
}
.apply { background: var(--mines-accent); color: #190c2b; }
.apply:hover { background: #f2d9a6; }
.cancel { background: var(--mines-control); color: var(--c-text); border-color: var(--mines-line); }
.cancel:hover { background: var(--mines-hover); }

@media (prefers-reduced-motion: reduce) {
  .root,
  .root::backdrop {
    animation: none;
  }
}
</style>
