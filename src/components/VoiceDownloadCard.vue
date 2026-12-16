<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Download, X } from 'lucide-vue-next'

/**
 * 语音下载停靠控件（右下角，工具栏上方）：当前皮肤缺语音时显示「下载语音」按钮，
 * 打开皮肤时自动弹出非阻塞确认/进度卡，不遮舞台；「不再提示此皮肤」写入 localStorage
 * （l2d.voicePromptMuted.<id>），只抑制自动弹出，手动按钮始终保留到下载完成。
 * 确认卡统一为下载确认：本地 bank 缓存齐全时也直接开始解码，不再二次确认。
 * 无设备/失败不阻挡查看，提供重新检测、重试与真实取消（POST /api/job/cancel）。
 */
const props = defineProps({
  /** 当前烘焙模型（{ id, name, url }），null = 无模型 */
  model: { type: Object, default: null },
  /** 当前形态的展示名（与下载确认文案一致） */
  label: { type: String, default: '' },
})
const emit = defineEmits(['done', 'status'])

const status = ref(null)
const card = ref(null) // null | { id, label, phase: 'confirm' | 'progress' | 'error' }
const devices = ref([])
const deviceReady = ref(false)
const needPull = ref(true)
const selectedSerial = ref(null)
const job = ref(null)
const noPrompt = ref(false)
const canceling = ref(false)
let statusSeq = 0
let deviceSeq = 0
let pollTimer = null
let pollGen = 0

const online = computed(() => devices.value.filter((d) => d.state === 'device'))
const missing = computed(() => !!status.value?.needsDownload && !status.value?.ready)
const showButton = computed(() => !!props.model && missing.value && !card.value)
const progress = computed(() => job.value?.progress ?? null)
const logTail = computed(() => (job.value?.log ?? []).slice(-3).join('\n'))

const promptKey = (id) => `l2d.voicePromptMuted.${id}`

function readNoPrompt(id) {
  try {
    return localStorage.getItem(promptKey(id)) === '1'
  } catch {
    return false
  }
}

function writeNoPrompt(id, value) {
  try {
    if (value) localStorage.setItem(promptKey(id), '1')
    else localStorage.removeItem(promptKey(id))
  } catch { /* 隐私模式等禁用 storage 时只影响记忆 */ }
}

function onNoPromptChange(e) {
  noPrompt.value = e.target.checked
  if (card.value?.id) writeNoPrompt(card.value.id, noPrompt.value)
}

function deviceLabel(d) {
  const ports = d.ports?.length > 1 ? `，${d.ports.length} 个端口` : ''
  return `${d.model || '未知型号'}（${d.serial}${ports}）`
}

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  pollGen++
}

function buildLabel(id) {
  if (props.model?.id === id) return props.label || props.model.name || id
  return id
}

async function loadDevices(painting = card.value?.id) {
  if (!painting) return
  const seq = ++deviceSeq
  deviceReady.value = false
  needPull.value = true
  devices.value = []
  selectedSerial.value = null
  try {
    const r = await fetch(`/api/device?painting=${encodeURIComponent(painting)}&mode=voice`)
    const body = await r.json()
    if (seq !== deviceSeq || card.value?.id !== painting) return
    devices.value = body.devices ?? []
    needPull.value = body.needPull ?? true
  } catch {
    if (seq !== deviceSeq || card.value?.id !== painting) return
    devices.value = []
  }
  selectedSerial.value = online.value[0]?.serial ?? null
  deviceReady.value = true
}

function openConfirm(id, label) {
  stopPoll()
  job.value = null
  canceling.value = false
  card.value = { id, label, phase: 'confirm' }
  noPrompt.value = readNoPrompt(id)
  loadDevices(id)
}

function maybeAutoPrompt(model, s) {
  if (!s?.needsDownload || s.ready) return
  if (readNoPrompt(model.id)) return
  if (card.value && (card.value.phase === 'progress' || card.value.phase === 'error')) return
  openConfirm(model.id, buildLabel(model.id))
}

async function refreshStatus(autoPrompt = true) {
  const model = props.model
  const seq = ++statusSeq
  if (!model) {
    status.value = null
    return
  }
  try {
    const r = await fetch(`/api/voice/status?painting=${encodeURIComponent(model.id)}`)
    if (!r.ok) return
    const s = await r.json()
    if (seq !== statusSeq || props.model?.id !== model.id) return
    status.value = s
    emit('status', { id: model.id, status: s })
    if (autoPrompt) maybeAutoPrompt(model, s)
  } catch { /* dev API 不可用时静默；卡片/按钮不出现不阻断模型 */ }
}

async function pollOnce() {
  const gen = pollGen
  try {
    const r = await fetch('/api/job')
    const data = await r.json()
    // 取消/重新打开后旧轮询可能迟到，丢弃以免清掉新卡片
    if (gen !== pollGen) return
    if (data.status === 'done') {
      const finished = card.value
      const id = finished?.id ?? data.paintings?.[0] ?? job.value?.paintings?.[0]
      const label = finished?.label ?? buildLabel(id)
      stopPoll()
      job.value = data
      card.value = null
      canceling.value = false
      if (id) emit('done', id, label)
      await refreshStatus(true)
    } else if (data.status === 'error') {
      stopPoll()
      job.value = data
      if (card.value) card.value = { ...card.value, phase: 'error' }
      canceling.value = false
      await refreshStatus(false)
    } else if (data.status === 'running') {
      if (data.kind === 'voice') job.value = data
    } else {
      stopPoll()
      job.value = null
      card.value = null
      canceling.value = false
    }
  } catch { /* 单次轮询失败静默重试 */ }
}

function startPoll() {
  stopPoll()
  pollTimer = setInterval(pollOnce, 1000)
}

async function syncRunningJob() {
  try {
    const r = await fetch('/api/job')
    const data = await r.json()
    if (data.status !== 'running' || data.kind !== 'voice') return
    const id = data.paintings?.[0]
    if (!id) return
    job.value = data
    card.value = { id, label: buildLabel(id), phase: 'progress' }
    noPrompt.value = readNoPrompt(id)
    startPoll()
  } catch { /* 无 dev API 时忽略 */ }
}

async function start() {
  const target = card.value
  if (!target) return
  card.value = { ...target, phase: 'progress' }
  job.value = {
    phase: 'voice',
    status: 'running',
    log: [],
    progress: { percent: null, label: '准备语音资源' },
  }
  try {
    const r = await fetch('/api/voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ painting: target.id, serial: selectedSerial.value ?? undefined }),
    })
    const body = await r.json()
    if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`)
    if (!card.value || card.value.id !== target.id || card.value.phase !== 'progress') {
      // 请求返回前卡片已被取消/关闭：仅当服务端当前任务仍是本次响应启动的任务时才补发取消，
      // 避免迟到响应误杀另一个新启动的下载任务
      const startedAt = body.job?.startedAt
      if (Number.isFinite(startedAt)) {
        fetch('/api/job/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ startedAt }),
        }).catch(() => {})
      }
      return
    }
    job.value = body.job
    startPoll()
  } catch (err) {
    if (card.value?.id === target.id && card.value.phase === 'progress') {
      job.value = { error: err.message, log: [] }
      card.value = { ...card.value, phase: 'error' }
    }
  }
}

async function cancelDownload() {
  if (canceling.value) return
  canceling.value = true
  stopPoll()
  try {
    await fetch('/api/job/cancel', { method: 'POST' })
  } catch { /* 服务端不可达也关闭卡片 */ }
  job.value = null
  card.value = null
  canceling.value = false
  await refreshStatus(false)
}

function closeCard() {
  if (card.value?.phase === 'progress') return
  stopPoll()
  job.value = null
  canceling.value = false
  card.value = null
}

function openManual() {
  const model = props.model
  if (!model) return
  openConfirm(model.id, buildLabel(model.id))
}

watch(
  () => props.model?.id,
  () => {
    statusSeq++
    status.value = null
    if (card.value && card.value.phase !== 'progress') card.value = null
    refreshStatus(true)
  },
)

onMounted(async () => {
  await syncRunningJob()
  refreshStatus(true)
})
onBeforeUnmount(stopPoll)
</script>

<template>
  <div v-if="model" class="voice-dock">
    <section v-if="card" class="voice-card" role="region" aria-label="语音资源下载">
      <button v-if="card.phase !== 'progress'" class="card-close" type="button" title="关闭" @click="closeCard">
        <X :size="14" />
      </button>

      <template v-if="card.phase === 'confirm'">
        <div class="card-head">
          <span class="card-icon"><Download :size="15" /></span>
          <div class="card-copy">
            <h3 class="card-title">下载「{{ card.label }}」的语音？</h3>
            <p class="card-hint">
              {{ needPull ? '从设备拉取语音 bank、解码为 WAV 并写入模型目录，完成后自动启用语音播放。' : '本地已缓存语音 bank，点击后直接解码写入模型目录，无需连接设备。' }}
            </p>
          </div>
        </div>

        <template v-if="needPull">
          <div v-if="!deviceReady" class="device loading">正在检查本地语音资源…</div>
          <template v-else-if="online.length">
            <select v-if="online.length > 1" v-model="selectedSerial" class="device select">
              <option v-for="d in online" :key="d.serial" :value="d.serial">{{ deviceLabel(d) }}</option>
            </select>
            <div v-else class="device"><i class="device-dot" />{{ deviceLabel(online[0]) }}</div>
          </template>
          <div v-else class="device-row">
            <span class="device none">未检测到 adb 设备，连接后可重试</span>
            <button class="mini-btn" type="button" @click="loadDevices(card.id)">重新检测</button>
          </div>
        </template>

        <label class="no-prompt" title="勾选后下次打开该皮肤不再自动弹出语音下载卡片">
          <input type="checkbox" :checked="noPrompt" @change="onNoPromptChange" />
          不再提示此皮肤
        </label>

        <div class="actions">
          <button class="btn" type="button" @click="closeCard">取消</button>
          <button class="btn primary" type="button"
            :disabled="needPull && (!deviceReady || !online.length)" @click="start">
            下载语音
          </button>
        </div>
      </template>

      <template v-else-if="card.phase === 'progress'">
        <div class="card-head">
          <span class="card-icon busy"><Download :size="15" /></span>
          <div class="card-copy">
            <h3 class="card-title">正在下载「{{ card.label }}」的语音</h3>
            <p class="card-hint">可继续操作舞台，完成后自动消失。</p>
          </div>
        </div>
        <div class="bar" :class="{ indeterminate: progress?.percent == null }">
          <div class="fill" :style="progress?.percent != null ? { width: progress.percent + '%' } : null" />
        </div>
        <div class="progress-meta">
          <span class="progress-label">{{ progress?.label ?? '处理中…' }}</span>
          <span class="pct">{{ progress?.percent != null ? Math.round(progress.percent) + '%' : '…' }}</span>
        </div>
        <label class="no-prompt" title="勾选后下次打开该皮肤不再自动弹出语音下载卡片">
          <input type="checkbox" :checked="noPrompt" @change="onNoPromptChange" />
          不再提示此皮肤
        </label>
        <div class="actions">
          <button class="btn" type="button" :disabled="canceling" @click="cancelDownload">
            {{ canceling ? '正在取消…' : '取消下载' }}
          </button>
        </div>
      </template>

      <template v-else>
        <div class="card-head">
          <span class="card-icon err"><X :size="15" /></span>
          <div class="card-copy">
            <h3 class="card-title">语音下载失败</h3>
            <p class="card-hint">「{{ card.label }}」· 可重试或稍后从右下角按钮重新下载。</p>
          </div>
        </div>
        <pre v-if="job?.error" class="log error">{{ job.error }}</pre>
        <pre v-if="logTail" class="log">{{ logTail }}</pre>
        <label class="no-prompt" title="勾选后下次打开该皮肤不再自动弹出语音下载卡片">
          <input type="checkbox" :checked="noPrompt" @change="onNoPromptChange" />
          不再提示此皮肤
        </label>
        <div class="actions">
          <button class="btn" type="button" @click="closeCard">关闭</button>
          <button class="btn primary" type="button" @click="start">重试</button>
        </div>
      </template>
    </section>

    <button v-if="showButton" class="voice-download-btn" type="button"
      :title="`下载「${label || model.name || model.id}」的语音资源`" @click="openManual">
      <Download :size="14" />
      下载语音
    </button>
  </div>
</template>

<style scoped>
.voice-dock {
  position: fixed;
  right: 12px;
  bottom: 50px;
  z-index: 8;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-width: calc(100vw - 24px);
  pointer-events: none;
}

.voice-dock>* {
  pointer-events: auto;
}

/* 与舞台右下工具排 .hint-toggle 同款：深色毛玻璃底、细描边、8px 圆角与悬停提亮 */
.voice-download-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(16, 16, 20, 0.72);
  backdrop-filter: blur(12px);
  color: #8a8a93;
  font: 500 12px/1.4 system-ui, sans-serif;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.voice-download-btn:hover {
  background: rgba(35, 35, 44, 0.9);
  color: #e8e8ee;
}

.voice-card {
  position: relative;
  width: 316px;
  max-width: calc(100vw - 24px);
  padding: 14px 14px 12px;
  box-sizing: border-box;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  background: rgba(16, 16, 20, 0.92);
  backdrop-filter: blur(12px);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
  color: #e8e8ee;
}

.card-close {
  position: absolute;
  top: 8px;
  right: 8px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: #8a8a93;
  cursor: pointer;
}

.card-close:hover {
  color: #e8e8ee;
}

.card-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 10px;
  padding-right: 16px;
}

.card-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: rgba(232, 176, 111, 0.12);
  color: #e8b06f;
}

.card-icon.busy {
  background: rgba(79, 192, 141, 0.12);
  color: #4fc08d;
}

.card-icon.err {
  background: rgba(224, 90, 90, 0.12);
  color: #e05a5a;
}

.card-copy {
  min-width: 0;
}

.card-title {
  margin: 0;
  font: 600 13px/1.45 system-ui, sans-serif;
  text-wrap: balance;
}

.card-hint {
  margin: 4px 0 0;
  color: #8a8a93;
  font: 500 11.5px/1.5 system-ui, sans-serif;
}

.device {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  color: #c8c8d0;
  font: 500 12px/1.6 system-ui, sans-serif;
}

.device.loading {
  color: #8a8a93;
}

.device.none {
  margin: 0;
  color: #e8b06f;
}

.device-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #4fc08d;
}

.device.select {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(35, 35, 44, 0.9);
  color: #c8c8d0;
  font: 500 12px/1.4 system-ui, sans-serif;
  cursor: pointer;
}

.device.select:focus {
  outline: none;
  border-color: #4fc08d;
}

.device.select option {
  background: #101014;
  color: #c8c8d0;
}

.device-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.mini-btn {
  flex: none;
  padding: 0;
  border: none;
  background: transparent;
  color: #4fc08d;
  font: 500 12px/1.6 system-ui, sans-serif;
  cursor: pointer;
}

.mini-btn:hover {
  color: #9fd9bd;
}

.no-prompt {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  color: #8a8a93;
  font: 500 11.5px/1.4 system-ui, sans-serif;
  cursor: pointer;
  user-select: none;
}

.no-prompt input {
  margin: 0;
  accent-color: #4fc08d;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
}

.btn {
  padding: 5px 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  color: #c8c8d0;
  font: 500 12px/1.4 system-ui, sans-serif;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #e8e8ee;
}

.btn.primary {
  border-color: #4fc08d;
  background: rgba(79, 192, 141, 0.12);
  color: #4fc08d;
}

.btn.primary:hover {
  background: rgba(79, 192, 141, 0.22);
}

.btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.bar {
  height: 6px;
  margin-bottom: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 999px;
  background: #4fc08d;
  transition: width 0.3s ease;
}

.bar.indeterminate .fill {
  width: 30%;
  animation: voice-slide 1.2s ease-in-out infinite;
}

@keyframes voice-slide {
  from {
    transform: translateX(-110%);
  }

  to {
    transform: translateX(440%);
  }
}

.progress-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: #8a8a93;
  font: 500 11px/1.4 system-ui, sans-serif;
}

.progress-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pct {
  flex: none;
  font-family: ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
}

.log {
  max-height: 88px;
  margin: 0 0 8px;
  padding: 7px 9px;
  overflow-y: auto;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  color: #c8c8d0;
  font: 400 11px/1.5 ui-monospace, monospace;
  white-space: pre-wrap;
  word-break: break-all;
}

.log.error {
  color: #e05a5a;
}
</style>
