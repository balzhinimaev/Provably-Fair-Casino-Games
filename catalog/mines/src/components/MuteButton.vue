<script setup lang="ts">
import { PhSpeakerHigh, PhSpeakerSlash } from '@phosphor-icons/vue'

defineProps<{ muted: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    class="mute press"
    type="button"
    :aria-pressed="muted"
    :aria-label="muted ? 'Включить звук' : 'Выключить звук'"
    @click="emit('toggle')"
  >
    <component :is="muted ? PhSpeakerSlash : PhSpeakerHigh" :size="20" weight="bold" />
  </button>
</template>

<style scoped>
.mute {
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

.mute:hover { background: var(--mines-hover); color: var(--c-text); }
</style>
