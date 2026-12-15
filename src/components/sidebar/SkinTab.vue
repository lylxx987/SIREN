<script setup>
import { computed, ref, toRef } from 'vue'
import { ListFilter, PanelLeftClose, PanelLeftOpen, Search, Volume2, VolumeX, X } from 'lucide-vue-next'
import ScrollBar from './ScrollBar.vue'
import { useSkinFilters } from './useSkinFilters.js'

const props = defineProps({
  /** [{ id, label, state, camp, voice }]，state: baked=资源在盘 / cached=bundle 已拉 / remote=未拉取；camp 为阵营显示名；voice: ready=语音已下载 / missing=缺语音 / none=无语音 */
  tabs: { type: Array, required: true },
  /** v-model：当前选中项 id */
  modelValue: { type: String, default: '' },
  title: { type: String, default: '' },
})

defineEmits(['update:modelValue', 'pull-request'])

/** 侧栏默认收起，靠左缘圆钮拉开 */
const collapsed = ref(true)

// 搜索/筛选状态与派生清单全部来自 useSkinFilters（见 useSkinFilters.js）
const {
  query,
  filtered,
  STATE_FILTERS,
  stateFilter,
  counts,
  campFilter,
  campChips,
  STATE_HINTS,
  TYPE_FILTERS,
  typeFilter,
  typeChips,
  showFilters,
  filterActive,
} = useSkinFilters(toRef(props, 'tabs'))
</script>

<template>
  <aside class="side-tabs" :class="{ collapsed }">
    <!-- 面板：蒙板式浮层，收起时整体滑出左缘；标题/搜索/筛选固定，滚动条只管列表区 -->
    <div class="panel">
      <h2 v-if="title" class="title">{{ title }}</h2>
      <div class="search-row">
        <div class="search">
          <Search class="search-icon" :size="15" />
          <input v-model="query" type="text" placeholder="搜索皮肤…" spellcheck="false" />
          <button v-if="query" class="clear" type="button" title="清空搜索" @click="query = ''">
            <X :size="14" />
          </button>
        </div>
        <button class="filter-toggle" :class="{ on: showFilters || filterActive }" type="button" title="状态与阵营筛选"
          @click="showFilters = !showFilters">
          <ListFilter :size="15" />
        </button>
      </div>
      <div class="filters-wrap" :class="{ open: showFilters }">
        <div class="filters-inner">
          <div class="filter-group">
            <span class="group-label">类型</span>
            <div class="chips">
              <button v-for="f in typeChips" :key="f.key ?? 'all-types'" class="chip"
                :class="{ on: typeFilter === f.key }" type="button" @click="typeFilter = f.key">
                {{ f.label }} <span class="count">{{ f.count }}</span>
              </button>
            </div>
          </div>
          <div class="filter-group">
            <span class="group-label">状态</span>
            <div class="chips">
              <button v-for="f in STATE_FILTERS" v-show="f.key === 'all' || counts[f.key]" :key="f.key" class="chip"
                :class="{ on: stateFilter === f.key }" type="button" @click="stateFilter = f.key">
                <i v-if="f.key !== 'all'" class="dot" :class="f.key" />{{ f.label }}
                <span class="count">{{ counts[f.key] }}</span>
              </button>
            </div>
          </div>
          <div class="filter-group">
            <span class="group-label">阵营</span>
            <div class="chips">
              <button v-for="c in campChips" :key="c.key ?? 'all-camps'" class="chip"
                :class="{ on: c.key === null ? campFilter === null : campFilter === c.key }" type="button"
                @click="campFilter = campFilter === c.key ? null : c.key">
                {{ c.label }} <span class="count">{{ c.count }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
      <ScrollBar :inset="24">
        <ul v-if="filtered.length" class="list">
          <li v-for="tab in filtered" :key="tab.id">
            <slot name="item" :tab="tab" :active="tab.id === modelValue">
              <button class="card" :class="{ active: tab.id === modelValue, baked: (tab.state ?? 'baked') === 'baked' }"
                type="button" :title="`${tab.label ?? tab.id}（${tab.id}）· ${STATE_HINTS[tab.state ?? 'baked']}`"
                @click="(tab.state ?? 'baked') === 'baked' ? $emit('update:modelValue', tab.id) : $emit('pull-request', tab)">
                <span class="label">{{ tab.label ?? tab.id }}</span>
                <span v-if="(tab.state ?? 'baked') === 'baked' && tab.voice && tab.voice !== 'none'" class="voice-tag"
                  :class="tab.voice" role="img"
                  :aria-label="tab.voice === 'ready' ? '语音资源已下载' : '缺少语音资源'"
                  :title="tab.voice === 'ready' ? '语音资源已下载' : '缺少语音资源，打开皮肤后可在右下角下载'">
                  <Volume2 v-if="tab.voice === 'ready'" :size="12" />
                  <VolumeX v-else :size="12" />
                </span>
                <i v-if="tab.state" class="dot" :class="tab.state" />
              </button>
            </slot>
          </li>
        </ul>
        <p v-else class="empty">无匹配皮肤</p>
      </ScrollBar>
    </div>
    <!-- 把手：垂直居中骑在左缘，收起后仍留在屏幕内供拉开 -->
    <button class="toggle" type="button" :title="collapsed ? '展开侧栏' : '收起侧栏'" @click="collapsed = !collapsed">
      <PanelLeftClose v-if="!collapsed" :size="36" />
      <PanelLeftOpen v-else :size="36" />
    </button>
  </aside>
</template>

<style scoped>
.side-tabs {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 10;
  width: 60%;
  transform: translateX(0);
  transition: transform 0.25s ease;
  user-select: none;
}

.side-tabs.collapsed {
  transform: translateX(-100%);
}

.panel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  background: rgba(16, 16, 20, 0.72);
  backdrop-filter: blur(12px);
}

/* 把手骑在面板右缘（即侧栏与舞台的分界线），随面板一起滑动；圆角矩形，向内伸 24px 不与滚动条重叠 */
.toggle {
  position: absolute;
  top: 50%;
  right: -24px;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  background: rgba(16, 16, 20, 0.72);
  backdrop-filter: blur(12px);
  color: #8a8a93;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.toggle:hover {
  background: rgba(35, 35, 44, 0.9);
  color: #e8e8ee;
}

/* 标题：居中 + 灰底横带分区 */
.title {
  margin: 0 0 14px;
  padding: 10px 16px;
  background: #202028;
  color: #8a8a93;
  font: 600 14px/1.4 system-ui, sans-serif;
  text-align: center;
  letter-spacing: 0.08em;
}

/* 搜索行：输入条 + 筛选胶囊并排 */
.search-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 20px 18px;
}

/* 搜索框：对齐卡片主题的圆角输入条，实底不透出模型画面 */
.search {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: #1c1c23;
  transition: border-color 0.15s;
}

.search:focus-within {
  border-color: #4fc08d;
}

.search-icon {
  flex: none;
  margin-left: 10px;
  color: #8a8a93;
}

.search input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  border: none;
  outline: none;
  background: transparent;
  color: #e8e8ee;
  font: 500 14px/1.4 system-ui, sans-serif;
}

.search input::placeholder {
  color: #6a6a73;
}

/* 清空钮：仅在输入非空时出现 */
.search .clear {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  margin-right: 6px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: #8a8a93;
  cursor: pointer;
  transition: color 0.15s;
}

.search .clear:hover {
  color: #e8e8ee;
}

.empty {
  padding: 24px 20px;
  color: #6a6a73;
  font: 500 14px/1.4 system-ui, sans-serif;
  text-align: center;
}

/* 筛选行容器：grid 0fr->1fr 做展开/收起高度过渡（阵营 chips 换行高度不定） */
.filters-wrap {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows 0.25s ease, opacity 0.25s ease;
}

.filters-wrap.open {
  grid-template-rows: 1fr;
  opacity: 1;
}

.filters-inner {
  min-height: 0;
  overflow: hidden;
}

/* 筛选分组：小标题 + chips 行，组间留白拉开分区 */
.filter-group {
  margin: 0 20px 18px;
}

/* 分组标题：负边距通到面板两缘，做成居中灰底横带分隔 */
.group-label {
  display: block;
  margin: 0 -20px 10px;
  padding: 6px 20px;
  background: #202028;
  color: #8a8a93;
  font: 600 13px/1.2 system-ui, sans-serif;
  text-align: center;
  letter-spacing: 0.1em;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* 状态筛选 chips：档位标签 + 计数徽章，实底不透出模型画面，圆点兼作卡片状态图例 */
.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 9px;
  background: #1c1c23;
  color: #a8a8b2;
  font: 600 13px/1.4 system-ui, sans-serif;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}

.chip:hover {
  border-color: rgba(255, 255, 255, 0.22);
  background: #26262e;
  color: #e8e8ee;
}

/* 选中档：主题色实底填充 + 深色文字，远看也一眼可辨 */
.chip.on {
  border-color: #4fc08d;
  background: #4fc08d;
  color: #0e2016;
}

.chip .count {
  padding: 0 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  color: inherit;
  font-weight: 700;
  font-size: 11.5px;
  line-height: 18px;
}

.chip.on .count {
  background: rgba(0, 0, 0, 0.22);
}

/* 选中档上状态圆点转深色，避免绿底上原色不可辨 */
.chip.on .dot.baked {
  background: rgba(0, 0, 0, 0.55);
}

.chip.on .dot.cached,
.chip.on .dot.remote {
  border-color: rgba(0, 0, 0, 0.55);
}

/* 筛选开关：与搜索框同圆角的方块，实底不透出模型画面；展开或生效时高亮主题色 */
.filter-toggle {
  flex: none;
  display: grid;
  place-items: center;
  width: 38px;
  height: 36px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: #1c1c23;
  color: #8a8a93;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}

.filter-toggle:hover {
  background: #26262e;
  border-color: rgba(255, 255, 255, 0.2);
  color: #e8e8ee;
}

.filter-toggle.on {
  border-color: #4fc08d;
  background: rgba(79, 192, 141, 0.08);
  color: #4fc08d;
}

/* 资源状态圆点：实心绿=在盘可加载，空心绿=bundle 已缓存，空心灰=未拉取 */
.dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot.baked {
  background: #197a30;
}

.dot.cached {
  border: 1.5px solid #4fc08d;
}

.dot.remote {
  border: 1.5px solid #55555e;
}

/* 卡片网格：列数随面板宽度自适应（每列至少 180px，放得下几列排几列），样式对齐右侧 StateTab */
.list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px;
  padding: 4px 20px 24px;
  list-style: none;
}

.card {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 10px 14px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.03);
  color: #8a8a93;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}

.card:hover {
  border-color: rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.06);
  color: #c8c8d0;
}

.card.active {
  border-color: #4fc08d;
  background: rgba(79, 192, 141, 0.1);
  color: #e8e8ee;
}

/* 已烘焙资源在盘的条目标绿（写在 .card:hover 后使 hover 也保持绿、.card.active 后使选中态优先） */
.card.baked {
  color: #197a30;
}

/* 状态圆点贴卡片右缘，与名字之间留白 */
.card .dot {
  flex: none;
  margin-left: 6px;
}

.label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font: 600 15px/1.3 system-ui, sans-serif;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 语音标记图标：有声喇叭绿=已下载可播放，静音喇叭暖色=缺语音待下载 */
.card .voice-tag {
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  margin-left: 6px;
  border: 1px solid rgba(79, 192, 141, 0.35);
  border-radius: 4px;
  background: rgba(79, 192, 141, 0.1);
  color: #4fc08d;
}

.card .voice-tag.missing {
  border-color: rgba(232, 176, 111, 0.38);
  background: rgba(232, 176, 111, 0.1);
  color: #e8b06f;
}
</style>
