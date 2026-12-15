<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Volume1, Volume2, VolumeX } from 'lucide-vue-next'
import {
  DEFAULT_VOICE_VOLUME,
  getVoiceVolume,
  isVoiceMuted,
  setVoiceMuted,
  setVoiceVolume,
} from '../../stage/voice.js'

/**
 * 语音音量条（右下工具排内展开）：默认只有喇叭按钮，悬停/聚焦/点击时在上方弹出
 * 竖向浮层滑杆（上大下小）与百分比；点喇叭静音/恢复，双击复位 100%，拖动或滚轮
 * 实时改写当前与后续语音音量。状态与 localStorage 持久化都在 stage/voice.js，跨皮肤/刷新保持。
 */
const root = ref(null)
const volume = ref(getVoiceVolume())
const muted = ref(isVoiceMuted())
const open = ref(false)
let lastAudible = volume.value > 0 ? volume.value : DEFAULT_VOICE_VOLUME
let wheelAccum = 0
let wheelTimer = 0

const percent = computed(() => Math.round(volume.value * 100))
const silent = computed(() => muted.value || volume.value === 0)
const Icon = computed(() => (silent.value ? VolumeX : volume.value < 0.5 ? Volume1 : Volume2))
const buttonTitle = computed(() =>
  silent.value ? '取消静音（双击恢复 100%）' : '静音（双击恢复 100%）',
)

watch(volume, (v) => {
  if (v > 0) lastAudible = v
  setVoiceVolume(v)
})
watch(muted, (v) => setVoiceMuted(v))

function applyVolume(next) {
  volume.value = Math.min(1, Math.max(0, next))
  muted.value = false
}

function onVolumeInput(e) {
  const n = Number(e.target.value) / 100
  if (!Number.isFinite(n)) return
  applyVolume(n)
}

/* 滚轮每 100px（或一格）调 5%：鼠标一格即一次，触控板连续小 delta 累加；停顿后清零余量 */
function onWheel(e) {
  const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 100 : 1
  wheelAccum += e.deltaY * unit
  clearTimeout(wheelTimer)
  wheelTimer = setTimeout(() => {
    wheelAccum = 0
  }, 180)
  const steps = Math.trunc(wheelAccum / 100)
  if (!steps) return
  wheelAccum -= steps * 100
  applyVolume(volume.value - steps * 0.05)
}

function toggleMute() {
  if (muted.value || volume.value === 0) {
    muted.value = false
    if (volume.value === 0) volume.value = lastAudible
  } else {
    muted.value = true
  }
}

function resetVolume() {
  volume.value = 1
  muted.value = false
}

function onLeave() {
  if (!root.value?.contains(document.activeElement)) open.value = false
}

function onFocusout(e) {
  if (!root.value?.contains(e.relatedTarget)) open.value = false
}

function onKeydown(e) {
  if (e.key !== 'Escape') return
  open.value = false
  if (root.value?.contains(document.activeElement)) document.activeElement.blur()
}

function onDocPointerDown(e) {
  if (open.value && root.value && !root.value.contains(e.target)) open.value = false
}

onMounted(() => document.addEventListener('pointerdown', onDocPointerDown))
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown)
  clearTimeout(wheelTimer)
})
</script>

<template>
  <div ref="root" class="volume-control" :class="{ open, muted: silent }" @mouseenter="open = true"
    @mouseleave="onLeave" @focusin="open = true" @focusout="onFocusout" @keydown="onKeydown"
    @wheel.prevent="onWheel">
    <button class="volume-icon" type="button" :title="buttonTitle" :aria-label="buttonTitle"
      :aria-pressed="muted" @click="toggleMute" @dblclick="resetVolume">
      <component :is="Icon" :size="16" />
    </button>
    <div class="volume-popover" role="group" aria-label="语音音量调节">
      <span class="volume-pct">{{ muted ? '静音' : `${percent}%` }}</span>
      <div class="volume-slider">
        <div class="volume-track">
          <div class="volume-fill" :style="{ height: `${percent}%` }" />
        </div>
        <input class="volume-range" type="range" min="0" max="100" step="1" :value="percent"
          aria-label="语音音量" aria-orientation="vertical" :title="`语音音量 ${percent}%（滚轮调节）`"
          @input="onVolumeInput">
      </div>
    </div>
  </div>
</template>

<style scoped>
.volume-control {
  position: relative;
  display: flex;
  align-items: center;
  height: 29px;
  box-sizing: border-box;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(16, 16, 20, 0.72);
  backdrop-filter: blur(12px);
  color: #8a8a93;
  user-select: none;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}

.volume-control:hover,
.volume-control:focus-within,
.volume-control.open {
  border-color: rgba(255, 255, 255, 0.2);
  background: rgba(35, 35, 44, 0.9);
  color: #e8e8ee;
}

.volume-control.muted {
  color: #e8b06f;
}

.volume-icon {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  padding: 0;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.volume-icon:hover {
  background: rgba(255, 255, 255, 0.06);
  color: #e8e8ee;
}

.volume-control.muted .volume-icon:hover {
  color: #f0c184;
}

.volume-icon:focus-visible {
  outline: 2px solid rgba(79, 192, 141, 0.7);
  outline-offset: -2px;
}

/* 浮层滑杆：按钮位置不动，向上弹出；上大下小竖向拖动对齐系统音量直觉 */
.volume-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 52px;
  padding: 10px 0 12px;
  box-sizing: border-box;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 10px;
  background: rgba(16, 16, 20, 0.9);
  backdrop-filter: blur(12px);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translate(-50%, 4px);
  transition: opacity 0.15s ease, transform 0.15s ease, visibility 0.15s;
}

/* 透明桥接区补齐浮层与按钮间的空隙，鼠标上移途中不触发 mouseleave 收起 */
.volume-popover::after {
  content: '';
  position: absolute;
  top: 100%;
  right: 0;
  left: 0;
  height: 12px;
}

.volume-control.open .volume-popover {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translate(-50%, 0);
}

.volume-pct {
  flex: none;
  color: #c8c8d0;
  font: 500 11px/1 ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.volume-control.muted .volume-pct {
  color: #e8b06f;
}

.volume-slider {
  position: relative;
  flex: none;
  width: 28px;
  height: 112px;
}

/* 自绘轨道：底部向上填充，与旋转后的 range 滑块位置同轴 */
.volume-track {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 4px;
  transform: translateX(-50%);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
  overflow: hidden;
  pointer-events: none;
}

.volume-fill {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  border-radius: 999px;
  background: #4fc08d;
}

.volume-control.muted .volume-fill {
  background: #e8b06f;
}

.volume-range {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  writing-mode: vertical-lr;
  direction: rtl;
  -webkit-appearance: none;
  appearance: none;
  background: transparent;
  cursor: pointer;
  outline: none;
}

.volume-range::-webkit-slider-runnable-track {
  background: transparent;
}

.volume-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 12px;
  height: 12px;
  border: 2px solid #4fc08d;
  border-radius: 50%;
  background: #e8e8ee;
  box-shadow: 0 0 0 2px rgba(16, 16, 20, 0.55);
  transition: transform 0.12s ease, box-shadow 0.12s ease;
}

.volume-range:hover::-webkit-slider-thumb,
.volume-range:active::-webkit-slider-thumb {
  transform: scale(1.15);
  box-shadow: 0 0 0 4px rgba(79, 192, 141, 0.18);
}

.volume-range:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 4px rgba(79, 192, 141, 0.3);
}

.volume-range::-moz-range-track,
.volume-range::-moz-range-progress {
  background: transparent;
}

.volume-range::-moz-range-thumb {
  width: 12px;
  height: 12px;
  box-sizing: border-box;
  border: 2px solid #4fc08d;
  border-radius: 50%;
  background: #e8e8ee;
  box-shadow: 0 0 0 2px rgba(16, 16, 20, 0.55);
}

.volume-range:focus-visible::-moz-range-thumb {
  box-shadow: 0 0 0 4px rgba(79, 192, 141, 0.3);
}
</style>
