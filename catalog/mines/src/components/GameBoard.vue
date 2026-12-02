<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Application,
  Assets,
  Container,
  FillGradient,
  Graphics,
  Sprite,
  Text,
  Texture,
  Ticker,
} from 'pixi.js'
import { playDiamond } from '../sound'
import { CELL_ALIASES, registerGameAssets } from '../preload'
import { token } from '../theme'

const props = defineProps<{
  /** Revealed diamonds, each with its cumulative multiplier. */
  cells: { index: number; multiplier: number }[]
  /** Index of the mine that was hit (FAIL), or null. */
  mineIndex: number | null
  /** Live mine indices shown as an overlay (administrator sessions only). */
  hiddenMines?: number[]
  /** Cells are clickable only while a round is active. */
  interactive: boolean
  /** Bumped by the parent to fire the cash-out accent burst. */
  celebrate: number
}>()

const emit = defineEmits<{ open: [index: number] }>()

const GRID = 5
const COUNT = GRID * GRID
const GAP = 7
const PAD = 9
const RADIUS_RATIO = 0.14
const tiles = Array.from({ length: COUNT }, (_, index) => index)
const boardControls = ref<HTMLElement | null>(null)
const focusedTile = ref(0)
const revealed = computed(() => new Set(props.cells.map(({ index }) => index)))
const hidden = computed(() => new Set(props.hiddenMines ?? []))
const idleFinish = tileFinish(0x30383d, 0x1a2025)
const liveFinish = tileFinish(0x42423e, 0x22292e)
const ghostFinish = tileFinish(0x7a2430, 0x2c1016)
const safeFinish = tileFinish(0x2d554c, 0x1a302c)

/** Idle cells sit back so "round not started" is visible at a glance rather
 *  than inferred from the button label. Deep enough to read as inactive, not so
 *  deep that the board stops looking like a board. */
const IDLE_ALPHA = 0.87

interface CellNode {
  container: Container
  tile: Graphics
  sprite: Sprite
}

const host = ref<HTMLDivElement | null>(null)
let app: Application | null = null
let resize: ResizeObserver | null = null
let tex: { gem: Texture; mine: Texture } | null = null
const cellNodes: CellNode[] = []

let viewW = 0
let viewH = 0
let cellSize = 0

let prevRevealed = new Set<number>()
let prevMine: number | null = null

// ── tiny ticker-based tween ──────────────────────────────────────────────────
function tween(durationMs: number, onUpdate: (t: number) => void, onDone?: () => void) {
  if (!app) return
  let elapsed = 0
  const step = (ticker: Ticker) => {
    elapsed += ticker.deltaMS
    const t = Math.min(1, elapsed / durationMs)
    onUpdate(t)
    if (t >= 1) {
      app?.ticker.remove(step)
      onDone?.()
    }
  }
  app.ticker.add(step)
}

function backOut(t: number): number {
  const s = 1.3
  const u = t - 1
  return u * u * ((s + 1) * u + s) + 1
}

type CellLook = 'closed' | 'gem' | 'mine' | 'ghost' | 'safe'

function tileFinish(highlight: number, base: number) {
  return new FillGradient({
    start: { x: 0, y: 0 },
    end: { x: 0.5, y: 1 },
    colorStops: [{ offset: 0, color: highlight }, { offset: 1, color: base }],
  })
}

/** Paints a recessed cell with an engraved diamond while it is covered. */
function paintTile(g: Graphics, look: CellLook, size: number, live: boolean) {
  const r = size * RADIUS_RATIO
  const fill =
    look === 'gem'
      ? 0x143738
      : look === 'mine' || look === 'ghost'
        ? look === 'ghost'
          ? ghostFinish
          : 0x3a1c22
        : look === 'safe'
          ? safeFinish
          : live
            ? liveFinish
            : idleFinish
  const edge =
    look === 'gem' || look === 'safe'
      ? token('--gem', 0x35d0e8)
      : look === 'mine' || look === 'ghost'
        ? token('--c-lose', 0xff5a65)
        : live
          ? token('--mines-accent', 0xe8ca91)
          : 0x99a7ac

  g.clear()
    .roundRect(0, 0, size, size, r)
    .fill(fill)
    .stroke({
      color: edge,
      width: look === 'ghost' || look === 'safe' ? 1.6 : 1,
      alpha: look === 'closed' ? (live ? 0.32 : 0.2) : 0.9,
    })

  if (look === 'closed' || look === 'safe') {
    const center = size / 2
    const mark = size * (look === 'safe' ? 0.14 : 0.105)
    g.poly([center, center - mark, center + mark, center, center, center + mark, center - mark, center])
      .stroke({ color: edge, width: 1.15, alpha: look === 'safe' ? 0.95 : live ? 0.7 : 0.4 })
  }
}

/** Gem: grows in with a soft overshoot. Never from scale 0 — nothing in the
 *  physical world appears out of literally nothing. */
function animateReveal(sprite: Sprite) {
  sprite.scale.set(sprite.width === 0 ? 0.6 : sprite.scale.x * 0.6)
  const target = sprite.scale.x / 0.6
  sprite.alpha = 0
  tween(
    320,
    (t) => {
      sprite.scale.set(target * (0.6 + 0.4 * backOut(t)))
      sprite.alpha = Math.min(1, t * 2.5)
    },
    () => {
      sprite.scale.set(target)
      sprite.alpha = 1
    },
  )
}

/** Mine: an impact — a damped horizontal shake plus a scale punch. */
function animateMine(cell: Container) {
  const baseX = cell.x
  tween(
    520,
    (t) => {
      const damp = 1 - t
      cell.x = baseX + Math.sin(t * Math.PI * 9) * damp * (cellSize * 0.09)
      cell.scale.set(1 + Math.sin(t * Math.PI) * 0.12)
    },
    () => {
      cell.x = baseX
      cell.scale.set(1)
    },
  )
}

/** The running multiplier pops over the tile that earned it, then floats away.
 *  This is the only place the player sees what a single safe pick was worth. */
function spawnMultiplier(cx: number, cy: number, multiplier: number) {
  if (!app) return
  const label = new Text({
    text: `×${multiplier.toFixed(2)}`,
    style: {
      fontFamily: 'Geist, sans-serif',
      fontSize: Math.max(13, cellSize * 0.38),
      fontWeight: '700',
      fill: token('--gem', 0x35d0e8),
      stroke: { color: token('--c-bg', 0x0b1017), width: Math.max(3, cellSize * 0.08) },
      align: 'center',
    },
  })
  label.anchor.set(0.5)
  label.x = cx
  label.y = cy
  app.stage.addChild(label)

  tween(
    880,
    (t) => {
      if (t < 0.24) {
        label.scale.set(backOut(t / 0.24))
        label.alpha = 1
      } else {
        const p = (t - 0.24) / 0.76
        label.y = cy - p * cellSize * 0.9
        label.alpha = 1 - p * p
      }
    },
    () => label.destroy(),
  )
}

/** Cash-out celebration: a fountain of gem-coloured sparks from the board centre. */
function spawnBurst() {
  if (!app) return
  const cx = viewW / 2
  const cy = viewH / 2
  const reach = Math.min(viewW, viewH)
  const gem = token('--gem', 0x35d0e8)
  const win = token('--c-win', 0x2ed47a)

  for (let i = 0; i < 20; i++) {
    const dot = new Graphics()
      .circle(0, 0, Math.max(3, cellSize * 0.07))
      .fill({ color: i % 3 === 0 ? win : gem })
    dot.x = cx
    dot.y = cy
    dot.blendMode = 'add'
    app.stage.addChild(dot)

    const ang = Math.random() * Math.PI * 2
    const speed = (0.45 + Math.random() * 0.55) * reach * 0.55
    const up = -reach * 0.22
    const gravity = reach * 0.7
    tween(
      720 + Math.random() * 320,
      (t) => {
        dot.x = cx + Math.cos(ang) * speed * t
        dot.y = cy + Math.sin(ang) * speed * t + up * t + gravity * t * t
        dot.alpha = 1 - t
        dot.scale.set(1 - t * 0.5)
      },
      () => dot.destroy(),
    )
  }
}

function buildCells() {
  if (!app || !tex) return
  for (let i = 0; i < COUNT; i++) {
    const container = new Container()
    const tile = new Graphics()
    const sprite = new Sprite(tex.gem)
    sprite.anchor.set(0.5)
    sprite.alpha = 0
    container.addChild(tile, sprite)

    app.stage.addChild(container)
    cellNodes[i] = { container, tile, sprite }
  }
}

function layout() {
  if (viewW === 0 || viewH === 0 || cellNodes.length === 0) return
  const wBased = (viewW - 2 * PAD - GAP * (GRID - 1)) / GRID
  const hBased = (viewH - 2 * PAD - GAP * (GRID - 1)) / GRID
  cellSize = Math.max(1, Math.min(wBased, hBased))
  const gridSize = cellSize * GRID + GAP * (GRID - 1)
  const originX = (viewW - gridSize) / 2
  const originY = (viewH - gridSize) / 2

  for (let i = 0; i < COUNT; i++) {
    const { container, sprite } = cellNodes[i]
    const col = i % GRID
    const row = Math.floor(i / GRID)
    container.pivot.set(cellSize / 2, cellSize / 2)
    container.x = originX + col * (cellSize + GAP) + cellSize / 2
    container.y = originY + row * (cellSize + GAP) + cellSize / 2
    // The sprite sits at the tile's centre; the tile itself is drawn from 0,0.
    sprite.position.set(cellSize / 2, cellSize / 2)
    sprite.width = cellSize * 0.62
    sprite.height = cellSize * 0.62
  }
}

function render() {
  if (!tex) return
  const multiplierByIndex = new Map(props.cells.map((c) => [c.index, c.multiplier]))
  const revealedSet = revealed.value
  const newDiamonds = [...revealedSet].filter((i) => !prevRevealed.has(i))

  for (let i = 0; i < COUNT; i++) {
    const { container, tile, sprite } = cellNodes[i]
    const isMine = props.mineIndex === i
    const isGem = revealedSet.has(i)
    const overlay = hidden.value.size > 0
    const isGhost = !isMine && !isGem && hidden.value.has(i)
    const isSafe = !isMine && !isGem && overlay && !hidden.value.has(i)
    const look: CellLook = isMine ? 'mine' : isGem ? 'gem' : isGhost ? 'ghost' : isSafe ? 'safe' : 'closed'

    paintTile(tile, look, cellSize, props.interactive)
    container.alpha = props.interactive || isGem || isMine || overlay ? 1 : IDLE_ALPHA

    if (isMine) {
      sprite.texture = tex.mine
      sprite.alpha = 1
      sprite.scale.set(1)
      sprite.width = cellSize * 0.7
      sprite.height = cellSize * 0.7
      if (prevMine !== i) animateMine(container)
    } else if (isGem) {
      sprite.texture = tex.gem
      sprite.width = cellSize * 0.62
      sprite.height = cellSize * 0.62
      if (!prevRevealed.has(i)) {
        animateReveal(sprite)
        spawnMultiplier(container.x, container.y, multiplierByIndex.get(i) ?? 1)
      } else {
        sprite.alpha = 1
      }
    } else if (isGhost) {
      sprite.texture = tex.mine
      sprite.alpha = 0.92
      sprite.scale.set(1)
      sprite.width = cellSize * 0.64
      sprite.height = cellSize * 0.64
    } else {
      sprite.alpha = 0
      container.scale.set(1)
    }
  }

  // Sound only for a live, incremental reveal — skip the bulk reveal on reconnect.
  if (newDiamonds.length === 1) playDiamond(revealedSet.size)

  prevRevealed = revealedSet
  prevMine = props.mineIndex
}

function tileLabel(index: number) {
  const state = props.mineIndex === index
    ? 'мина'
    : revealed.value.has(index)
      ? 'кристалл'
      : hidden.value.has(index)
        ? 'мина'
        : hidden.value.size
          ? 'безопасно'
          : 'закрыта'
  return `Ряд ${Math.floor(index / GRID) + 1}, столбец ${index % GRID + 1}: ${state}`
}

function canOpen(index: number) {
  return (
    props.interactive &&
    !revealed.value.has(index) &&
    props.mineIndex !== index &&
    !hidden.value.has(index)
  )
}

function moveFocus(event: KeyboardEvent, index: number) {
  const row = Math.floor(index / GRID)
  const col = index % GRID
  const offsets: Record<string, number> = {
    ArrowUp: row > 0 ? -GRID : 0,
    ArrowDown: row < GRID - 1 ? GRID : 0,
    ArrowLeft: col > 0 ? -1 : 0,
    ArrowRight: col < GRID - 1 ? 1 : 0,
  }
  const offset = offsets[event.key]
  if (offset == null) return
  event.preventDefault()
  boardControls.value?.querySelectorAll('button')[index + offset]?.focus()
}

function fit() {
  if (!app || !host.value) return
  const w = host.value.clientWidth
  const h = host.value.clientHeight
  if (w === 0 || h === 0) return
  viewW = w
  viewH = h
  app.renderer.resize(w, h)
  layout()
  render()
}

onMounted(async () => {
  registerGameAssets()
  const loaded = await Assets.load([...CELL_ALIASES])
  tex = { gem: loaded['gem'], mine: loaded['mine'] }

  const pixi = new Application()
  await pixi.init({
    backgroundAlpha: 0,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
    width: host.value?.clientWidth || 320,
    height: host.value?.clientHeight || 320,
  })
  app = pixi
  host.value?.appendChild(pixi.canvas)

  buildCells()
  fit()
  resize = new ResizeObserver(() => fit())
  if (host.value) resize.observe(host.value)
})

watch(
  () => [props.cells, props.mineIndex, props.hiddenMines, props.interactive],
  () => render(),
  { deep: true },
)

watch(
  () => props.celebrate,
  (n, prev) => {
    if (n > (prev ?? 0)) spawnBurst()
  },
)

onBeforeUnmount(() => {
  resize?.disconnect()
  app?.destroy(true, { children: true })
  idleFinish.destroy()
  liveFinish.destroy()
  ghostFinish.destroy()
  safeFinish.destroy()
  app = null
})
</script>

<template>
  <div class="board" :style="{ '--board-padding': PAD + 'px', '--board-gap': GAP + 'px' }">
    <div ref="host" class="canvas" aria-hidden="true" />
    <div v-if="interactive" ref="boardControls" class="tiles" role="group" aria-label="Минное поле. Перемещайтесь между клетками клавишами со стрелками.">
      <button
        v-for="index in tiles"
        :key="index"
        type="button"
        class="tile"
        :tabindex="focusedTile === index ? 0 : -1"
        :aria-label="tileLabel(index)"
        :aria-disabled="!canOpen(index)"
        @focus="focusedTile = index"
        @keydown="moveFocus($event, index)"
        @click="canOpen(index) && emit('open', index)"
      />
    </div>
  </div>
</template>

<style scoped>
.board {
  position: absolute;
  inset: 0;
  line-height: 0;
}

.board :deep(canvas) {
  display: block;
}
.canvas, .tiles { position: absolute; inset: 0; }
.canvas { pointer-events: none; }
.tiles {
  inset: var(--board-padding);
  display: grid;
  grid-template: repeat(5, minmax(0, 1fr)) / repeat(5, minmax(0, 1fr));
  gap: var(--board-gap);
}
.tile {
  padding: 0;
  border: 1px solid transparent;
  border-radius: 20%;
  background: transparent;
  touch-action: manipulation;
}
.tile[aria-disabled="false"] { cursor: pointer; }
.tile[aria-disabled="false"]:active { background: #e8ca9130; }
@media (hover: hover) {
  .tile[aria-disabled="false"]:hover { border-color: var(--mines-accent); background: #e8ca9120; }
}
.tile:focus-visible { outline: 2px solid var(--mines-accent); outline-offset: 1px; }
</style>
