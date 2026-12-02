<script setup lang="ts">
import { PhDiamond } from '@phosphor-icons/vue'
import TonIcon from './TonIcon.vue'

defineProps<{ balance: string; currency: string }>()
</script>

<template>
  <header class="hud">
    <h1 class="title">
      <span class="title-mark"><PhDiamond :size="22" weight="duotone" aria-hidden="true" /></span>
      Мины
    </h1>
    <div class="hud-end">
      <div class="balance">
        <span class="balance__label">Баланс</span>
        <span class="balance__value tnum">
          <span class="balance__amount" :title="balance">{{ balance }}</span>
          <TonIcon :size="15" :currency="currency" />
        </span>
      </div>
      <div class="actions">
        <slot name="actions" />
      </div>
    </div>
  </header>
</template>

<style scoped>
.hud {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: min(100%, 66rem);
  margin: 0 auto;
  padding: 10px 0 12px;
  border-bottom: 1px solid var(--mines-line);
}
.title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  color: var(--c-text);
  font-family: Georgia, 'Times New Roman', serif;
  font-weight: 600;
  font-size: clamp(1.5rem, 3vw, 2.2rem);
  letter-spacing: -.035em;
  line-height: 1;
}
.title-mark {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex: none;
  border: 1px solid #dbb77955;
  border-radius: 10px;
  background: linear-gradient(155deg, #3c3427, #211f1c);
  color: var(--mines-accent);
}
.hud-end, .actions { display: flex; align-items: center; gap: 6px; }
.hud-end { min-width: 0; }
.balance {
  display: grid;
  gap: 2px;
  min-width: 0;
  min-height: var(--tap);
  padding: 4px 10px;
  align-content: center;
  border-radius: 12px;
  background: var(--mines-surface);
  border: 1px solid var(--mines-line);
}
.balance__label { color: var(--mines-muted); font-size: .72rem; line-height: 1; }
.balance__value {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--c-text);
  font-size: .96rem;
  font-weight: 750;
  line-height: 1.12;
}
.balance__amount { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 380px) {
  .title, .hud-end, .actions { gap: 4px; }
  .title { font-size: 1.4rem; }
  .title-mark { width: 26px; height: 26px; border-radius: 7px; }
  .title-mark svg { width: 16px; }
  .balance { padding-inline: 6px; }
  .balance__value { font-size: .9rem; }
  .actions :deep(button) { width: 40px; height: 40px; }
}
</style>
