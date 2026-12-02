<script setup lang="ts">
import { computed } from 'vue'
import { PhDiamond } from '@phosphor-icons/vue'

const props = defineProps<{
  active: boolean
  current: number | null
  next: number | null
  gemsFound: number
  gemsTotal: number
  first: number | null
}>()
const projection = computed(() => props.active ? props.next : props.first)

function fmt(multiplier: number): string {
  return `×${multiplier.toFixed(2)}`
}
</script>

<template>
  <div class="strip" aria-live="polite">
    <div class="metric">
      <span class="metric__label">Кристаллы</span>
      <span class="metric__value tnum">
        <PhDiamond :size="16" weight="fill" aria-hidden="true" />
        {{ gemsFound }}<span class="metric__total">/ {{ gemsTotal }}</span>
      </span>
      <progress :value="gemsFound" :max="gemsTotal" aria-label="Кристаллы" />
    </div>
    <div class="metric">
      <span class="metric__label">Текущий</span>
      <span class="metric__value tnum" :class="{ highlight: active }">{{ active ? fmt(current ?? 1) : '—' }}</span>
    </div>
    <div class="metric">
      <span class="metric__label">{{ active ? 'Следующая клетка' : 'Первый кристалл' }}</span>
      <span class="metric__value tnum">{{ projection == null ? '—' : fmt(projection) }}</span>
    </div>
  </div>
</template>

<style scoped>
.strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-bottom: 1px solid var(--mines-line);
}

.metric {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  min-height: 64px;
  min-width: 0;
  padding: 7px clamp(6px, 2vw, 16px);
}
.metric__label { color: var(--mines-muted); font-size: clamp(.73rem, 2.4vw, .84rem); font-weight: 600; }
.metric__value {
  display: flex;
  align-items: baseline;
  gap: 4px;
  color: var(--c-text);
  font-size: clamp(.92rem, 3.5vw, 1.32rem);
  font-weight: 750;
  line-height: 1.12;
  overflow-wrap: anywhere;
}
.metric__value svg { align-self: center; flex-shrink: 0; color: var(--gem); }
.metric__total { color: var(--mines-muted); font-size: .8em; }
.highlight { color: var(--gem); }

progress {
  width: min(100%, 5.5rem);
  height: 4px;
  accent-color: var(--gem);
  appearance: none;
  border: 0;
  border-radius: 10px;
  background: var(--mines-line);
  overflow: hidden;
}
progress::-webkit-progress-bar { background: var(--mines-line); }
progress::-webkit-progress-value { background: var(--gem); }
progress::-moz-progress-bar { background: var(--gem); }
</style>
