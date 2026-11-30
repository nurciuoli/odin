<script setup lang="ts">
// Files: the project's tree as a treemap. Cell area is file size; Diff mode tints files by lines added and removed.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useApi } from '@/api'
import { ApiRequestError } from '@/api/types'
import { IuBadge } from '@/components/Badge'
import { IuButton } from '@/components/Button'
import { IuCheckbox } from '@/components/Fields'
import { IuCodeBlock } from '@/components/CodeBlock'
import IuCsvViewer from '@/components/CsvViewer/CsvViewer.vue'
import { IuIcon } from '@/components/Icon'
import { IuMenu, type MenuItem } from '@/components/Menu'
import IuMarkdown from '@/components/Markdown/Markdown.vue'
import { IuSegmented } from '@/components/Segmented'
import { IuEmpty, IuErrorState, IuSkeleton } from '@/components/States'
import { fileKind as previewKind } from '@/screens/session/documents'
import { useToast } from '@/components/Toast'
import { useResource } from '@/screens/shared/useResource'
import type { ProjectFileMap } from '@odin/shared/api'
import { useProject } from '../useProject'
import { formatBytes } from '@/screens/shared/format'
import {
  buildTree,
  chain,
  deltaText,
  folderPaths,
  indexTree,
  lean,
  nodeBytes,
  tintPercent,
  under,
  type FileNode,
} from './files'
import { treemap } from './treemap'
import MoveFilesDialog from './MoveFilesDialog.vue'
import RenameFileDialog from './RenameFileDialog.vue'
import TrashDialog from './TrashDialog.vue'

const { detail } = useProject()
const api = useApi()
const { toast } = useToast()
const res = useResource<ProjectFileMap>(() => api.getProjectFileMap(detail.value.name))
const tree = computed(() => buildTree(detail.value.title, res.data.value?.files ?? []))
const idx = computed(() => indexTree(tree.value))

const mode = ref('state')
const view = ref('map')
const focusId = ref('')
const selectedId = ref<string | null>(null)

const name = computed(() => detail.value.name)
watch(
  name,
  () => {
    res.reset()
    focusId.value = ''
    selectedId.value = null
    void res.load()
  },
  { immediate: true },
)

const crumbs = computed(() => chain(idx.value, focusId.value))
const selected = computed(() => {
  const n = selectedId.value === null ? null : idx.value.get(selectedId.value)?.node
  return n && n.kind !== 'folder' ? n : null
})

// `?file=<path>` (the command palette's Files results) opens that file once the map has loaded.
const route = useRoute()
watch(
  [idx, () => route.query.file],
  ([index, file]) => {
    if (typeof file !== 'string' || selectedId.value === file) return
    const node = index.get(file)?.node
    if (node && node.kind !== 'folder') selectedId.value = file
  },
  { immediate: true },
)

// The selected file's text, fetched when it's selected; a late answer for an earlier file is dropped.
const preview = ref<{ phase: 'loading' | 'ready' | 'error'; text: string; error: string }>({
  phase: 'loading',
  text: '',
  error: '',
})
const previewMessage = (e: unknown) =>
  e instanceof ApiRequestError && e.status === 415
    ? 'This file is binary or not UTF-8 text, so it has no preview.'
    : e instanceof ApiRequestError && e.status === 413
      ? 'This file is over 2 MiB, so it has no preview.'
      : e instanceof ApiRequestError && e.status === 404
        ? 'This file no longer exists.'
        : "Couldn't read this file."
watch(selected, async file => {
  if (!file) return
  const id = file.id
  preview.value = { phase: 'loading', text: '', error: '' }
  try {
    const read = await api.readProjectFile(name.value, id)
    if (selected.value?.id === id) preview.value = { phase: 'ready', text: read.content, error: '' }
  } catch (e) {
    if (selected.value?.id === id)
      preview.value = { phase: 'error', text: '', error: previewMessage(e) }
  }
})

// How a markdown file shows in the panel; other kinds have one view.
const asSource = ref(false)
const kind = computed(() => (selected.value ? previewKind(selected.value.id) : 'text'))
watch(selected, () => {
  asSource.value = false
})

function close() {
  selectedId.value = null
}

// ── managing files: rename, move, duplicate, trash ──────────────────────────
const checked = ref(new Set<string>())
const renaming = ref<string | null>(null)
const moving = ref<string[] | null>(null)
const trashOpen = ref(false)
const renameOpen = computed({
  get: () => renaming.value !== null,
  set: v => {
    if (!v) renaming.value = null
  },
})
const moveOpen = computed({
  get: () => moving.value !== null,
  set: v => {
    if (!v) moving.value = null
  },
})
const folders = computed(() => folderPaths(tree.value))
const leaf = (p: string) => p.split('/').pop() ?? p

const fail = (title: string, e: unknown) =>
  toast({ title, description: e instanceof Error ? e.message : String(e), intent: 'danger' })

/** Reload the map and drop selections that no longer exist. */
async function refresh() {
  await res.load()
  checked.value = new Set([...checked.value].filter(p => idx.value.has(p)))
  if (selectedId.value !== null && !idx.value.has(selectedId.value)) selectedId.value = null
  if (!idx.value.has(focusId.value)) focusId.value = ''
}
function renamed(from: string, to: string) {
  toast({ title: `Renamed to ${leaf(to)}`, intent: 'success' })
  if (selectedId.value === from) selectedId.value = to
  checked.value = new Set()
  void refresh()
}
function moved(result: { moved: { from: string; to: string }[] }) {
  const first = result.moved[0]
  toast({
    title:
      result.moved.length === 1 && first
        ? `Moved ${leaf(first.to)}`
        : `Moved ${result.moved.length} items`,
    intent: 'success',
  })
  checked.value = new Set()
  void refresh()
}
async function duplicate(path: string) {
  try {
    const { path: copy } = await api.duplicateProjectFile(name.value, path)
    toast({ title: `Created ${leaf(copy)}`, intent: 'success' })
    await refresh()
  } catch (e) {
    fail("Couldn't duplicate", e)
  }
}
async function trash(paths: string[]) {
  try {
    const entries = await api.trashProjectFiles(name.value, paths)
    checked.value = new Set()
    toast({
      title:
        paths.length === 1
          ? `Moved ${leaf(paths[0]!)} to trash`
          : `Moved ${paths.length} items to trash`,
      description: 'Kept for 7 days.',
      intent: 'success',
      action: {
        label: 'Undo',
        onClick: () =>
          void Promise.all(entries.map(t => api.restoreProjectTrash(name.value, t.id)))
            .then(() => refresh())
            .catch(e => fail("Couldn't restore", e)),
      },
    })
    await refresh()
  } catch (e) {
    fail("Couldn't move to trash", e)
  }
}
function copyPath(path: string) {
  void navigator.clipboard
    ?.writeText(path)
    .then(() => toast({ title: 'Path copied', intent: 'success' }))
}
const fileMenu = (n: FileNode): MenuItem[] => [
  { id: 'open', label: n.kind === 'folder' ? 'Open' : 'Preview', icon: 'file' },
  { id: 'rename', label: 'Rename', icon: 'pencil', shortcut: 'F2' },
  { id: 'move', label: 'Move to…', icon: 'folder' },
  ...(n.kind === 'folder'
    ? []
    : [{ id: 'duplicate', label: 'Duplicate', icon: 'copy' } as MenuItem]),
  { id: 'copy', label: 'Copy path', icon: 'link' },
  { type: 'separator' },
  { id: 'trash', label: 'Move to trash', icon: 'trash', destructive: true, shortcut: 'Del' },
]
function onFileAction(n: FileNode, action: string) {
  if (action === 'open') {
    if (n.kind === 'folder') drill(n.id)
    else selectedId.value = n.id
  } else if (action === 'rename') renaming.value = n.id
  else if (action === 'move') moving.value = [n.id]
  else if (action === 'duplicate') void duplicate(n.id)
  else if (action === 'copy') copyPath(n.id)
  else void trash([n.id])
}
function toggleChecked(id: string) {
  const next = new Set(checked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  checked.value = next
}
const picked = computed(() => [...checked.value])

// Drag a row onto a folder row to move it (and the other checked rows with it).
const dragging = ref<string[] | null>(null)
const dropOn = ref<string | null>(null)
function dragStart(e: DragEvent, id: string) {
  dragging.value = checked.value.has(id) ? picked.value : [id]
  e.dataTransfer?.setData('text/plain', dragging.value.join('\n'))
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}
function dropInto(folder: FileNode) {
  const paths = dragging.value
  dragging.value = null
  dropOn.value = null
  if (!paths || paths.some(p => p === folder.id || folder.id.startsWith(`${p}/`))) return
  void api
    .moveProjectFiles(name.value, paths, folder.id)
    .then(moved)
    .catch(e => fail("Couldn't move", e))
}

function drill(id: string) {
  focusId.value = id
  if (selectedId.value !== null && !under(idx.value, id, selectedId.value)) selectedId.value = null
}
function up() {
  const parent = idx.value.get(focusId.value)?.parent
  if (parent !== null && parent !== undefined) drill(parent)
}

const box = ref<HTMLElement | null>(null)
const size = ref({ w: 0, h: 0 })
let observer: ResizeObserver | undefined
function measure() {
  const el = box.value
  if (el) size.value = { w: el.clientWidth, h: el.clientHeight }
}
// The map only exists once the files have loaded, so (re)attach the observer whenever it appears.
watch(
  box,
  el => {
    observer?.disconnect()
    observer = undefined
    if (!el) return
    measure()
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(el)
    }
  },
  { flush: 'post' },
)
onBeforeUnmount(() => observer?.disconnect())

interface Cell {
  node: FileNode
  x: number
  y: number
  w: number
  h: number
  /** A folder big enough to show its own contents inside. */
  nest: boolean
}

const GAP = 2
const HEAD = 28

function lay(node: FileNode, w: number, h: number, ox: number, oy: number, out: Cell[]) {
  const kids = node.children ?? []
  for (const r of treemap(
    kids.map(c => ({ id: c.id, value: nodeBytes(c) })),
    w,
    h,
  )) {
    const child = kids.find(c => c.id === r.id)!
    const cw = Math.max(0, r.w - GAP)
    const ch = Math.max(0, r.h - GAP)
    if (cw < 1 || ch < 1) continue
    const x = ox + r.x + GAP / 2
    const y = oy + r.y + GAP / 2
    const nest = child.kind === 'folder' && cw >= 88 && ch >= 64
    out.push({ node: child, x, y, w: cw, h: ch, nest })
    if (nest) lay(child, cw, ch - HEAD, x, y + HEAD, out)
  }
}

const cells = computed(() => {
  const out: Cell[] = []
  const root = idx.value.get(focusId.value)?.node
  if (root) lay(root, size.value.w, size.value.h, 0, 0, out)
  return out
})

// List view: the focused folder's children, folders first, then biggest first.
const rows = computed(() => {
  const kids = idx.value.get(focusId.value)?.node.children ?? []
  return kids
    .slice()
    .sort(
      (a, b) =>
        Number(b.kind === 'folder') - Number(a.kind === 'folder') || nodeBytes(b) - nodeBytes(a),
    )
})

const diff = computed(() => mode.value === 'diff')

function tint(node: FileNode): Record<string, string> | undefined {
  if (!diff.value || node.kind === 'folder' || !node.delta) return undefined
  const strength = tintPercent(node.delta)
  if (!strength) return undefined
  const l = lean(node.delta)
  const add = `color-mix(in srgb, var(--iu-positive) ${strength}%, var(--iu-surface-raised))`
  const rem = `color-mix(in srgb, var(--iu-danger) ${strength}%, var(--iu-surface-raised))`
  if (l.kind === 'add') return { background: add }
  if (l.kind === 'remove') return { background: rem }
  return { background: `linear-gradient(90deg, ${add} ${l.addPercent}%, ${rem} ${l.addPercent}%)` }
}

function cellStyle(c: Cell) {
  return {
    left: `${c.x}px`,
    top: `${c.y}px`,
    width: `${c.w}px`,
    height: `${c.h}px`,
    ...(c.nest ? {} : tint(c.node)),
  }
}

// The files on the map right now, in map order: what Previous and Next step through.
const files = computed(() => cells.value.filter(c => !c.nest && c.node.kind !== 'folder'))
const position = computed(() => files.value.findIndex(c => c.node.id === selectedId.value))
function step(by: number) {
  const next = files.value[position.value + by]
  if (!next) return
  selectedId.value = next.node.id
  // Keep focus on the control that was used, so the keyboard keeps flowing.
  void nextTick(() =>
    box.value
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: 'nearest' }),
  )
}
function onKey(e: KeyboardEvent) {
  const row = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-path]') : null
  if (row && (e.key === 'F2' || e.key === 'Delete') && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    const path = row.dataset.path!
    if (e.key === 'F2') renaming.value = path
    else void trash(checked.value.has(path) ? picked.value : [path])
    return
  }
  if (e.key === 'Escape' && selected.value) {
    close()
    return
  }
  const t = e.target
  if (!selected.value || !(t instanceof HTMLButtonElement) || e.altKey || e.ctrlKey || e.metaKey)
    return
  const by =
    e.key === 'ArrowDown' || e.key === 'ArrowRight'
      ? 1
      : e.key === 'ArrowUp' || e.key === 'ArrowLeft'
        ? -1
        : 0
  if (!by) return
  e.preventDefault()
  step(by)
  void nextTick(() =>
    (t.classList.contains('files__cell')
      ? box.value?.querySelector<HTMLElement>('[aria-pressed="true"]')
      : t
    )?.focus(),
  )
}

function press(c: Cell) {
  if (c.node.kind === 'folder') drill(c.node.id)
  else selectedId.value = c.node.id
}

const changed = computed(() => {
  let files = 0
  let added = 0
  let removed = 0
  for (const { node } of idx.value.values()) {
    if (node.delta) {
      files++
      added += node.delta.added
      removed += node.delta.removed
    }
  }
  return { files, added, removed }
})
</script>

<template>
  <div class="files" @keydown.backspace.prevent="up" @keydown="onKey">
    <div class="files__bar">
      <nav class="files__crumbs" aria-label="Folder">
        <template v-for="(c, i) in crumbs" :key="c.id">
          <span v-if="i" class="files__sep" aria-hidden="true">/</span>
          <button
            type="button"
            class="files__crumb"
            :aria-current="c.id === focusId ? 'location' : undefined"
            :disabled="c.id === focusId"
            @click="drill(c.id)"
          >
            {{ c.name }}
          </button>
        </template>
      </nav>
      <p v-if="diff" class="files__legend" aria-label="Diff legend">
        <IuBadge intent="positive" dot>+ lines</IuBadge>
        <IuBadge intent="danger" dot>− lines</IuBadge>
        <span class="files__summary"
          >{{ changed.files }} files · +{{ changed.added }} −{{ changed.removed }}</span
        >
      </p>
      <IuButton size="sm" variant="ghost" @click="trashOpen = true">
        <template #icon><IuIcon name="trash" :size="14" /></template>
        Trash
      </IuButton>
      <IuSegmented
        v-model="view"
        label="View"
        :options="[
          { value: 'map', label: 'Heatmap' },
          { value: 'list', label: 'List' },
        ]"
      />
      <IuSegmented
        v-model="mode"
        label="Map"
        :options="[
          { value: 'state', label: 'State' },
          { value: 'diff', label: 'Diff' },
        ]"
      />
    </div>

    <div
      v-if="view === 'list' && picked.length"
      class="files__select"
      role="toolbar"
      aria-label="Selection actions"
    >
      <strong>{{ picked.length }} selected</strong>
      <IuButton
        size="sm"
        variant="secondary"
        :disabled="picked.length > 1"
        @click="renaming = picked[0]!"
        >Rename</IuButton
      >
      <IuButton size="sm" variant="secondary" @click="moving = picked">Move to…</IuButton>
      <IuButton size="sm" variant="secondary" @click="trash(picked)">Trash</IuButton>
      <IuButton size="sm" variant="ghost" @click="checked = new Set()">Clear</IuButton>
    </div>
    <IuSkeleton v-if="res.phase.value === 'loading' && !res.data.value" shape="card" :rows="3" />
    <IuErrorState
      v-else-if="res.phase.value === 'error' && !res.data.value"
      title="Couldn't load the files"
      :body="res.error.value?.message ?? 'Unknown error'"
      :trace-id="`project.files.${res.error.value?.status ?? 0}`"
      @retry="res.load()"
    />
    <IuEmpty
      v-else-if="!res.data.value?.files.length"
      title="No files"
      body="This project's folder is missing or empty."
    />
    <div v-else class="files__stage">
      <ul v-if="view === 'list'" class="files__list" aria-label="Files">
        <li
          v-for="n in rows"
          :key="n.id"
          class="files__item"
          :class="{ 'files__item--drop': dropOn === n.id }"
          :data-path="n.id"
          draggable="true"
          @dragstart="dragStart($event, n.id)"
          @dragend="(dragging = null), (dropOn = null)"
          @dragover="
            n.kind === 'folder' && dragging ? ($event.preventDefault(), (dropOn = n.id)) : undefined
          "
          @dragleave="dropOn === n.id ? (dropOn = null) : undefined"
          @drop.prevent="n.kind === 'folder' && dropInto(n)"
        >
          <IuCheckbox
            :model-value="checked.has(n.id)"
            :aria-label="`Select ${n.name}`"
            @update:model-value="toggleChecked(n.id)"
          />
          <button
            type="button"
            class="files__row"
            :class="{ 'files__row--selected': n.id === selectedId }"
            :aria-pressed="n.kind === 'folder' ? undefined : n.id === selectedId"
            @click="n.kind === 'folder' ? drill(n.id) : (selectedId = n.id)"
          >
            <span class="files__row-name">{{ n.name }}{{ n.kind === 'folder' ? '/' : '' }}</span>
            <IuBadge variant="tag" size="xs">{{ n.kind }}</IuBadge>
            <span v-if="diff && n.delta" class="files__row-delta">{{ deltaText(n.delta) }}</span>
            <span class="files__row-size">{{ formatBytes(nodeBytes(n)) }}</span>
          </button>
          <IuMenu :items="fileMenu(n)" fixed @select="onFileAction(n, $event)">
            <template #trigger="{ toggle }">
              <IuButton
                variant="ghost"
                size="sm"
                icon-only
                :aria-label="`More actions for ${n.name}`"
                @click="toggle"
              >
                <template #icon><IuIcon name="more" /></template>
              </IuButton>
            </template>
          </IuMenu>
        </li>
        <li v-if="!rows.length" class="files__note">This folder is empty.</li>
      </ul>
      <div v-else ref="box" class="files__map" role="group" aria-label="File map">
        <template v-for="c in cells" :key="c.node.id">
          <div v-if="c.nest" class="files__cell files__cell--nest" :style="cellStyle(c)">
            <button
              type="button"
              class="files__open"
              :aria-label="`Open ${c.node.name}`"
              @click="drill(c.node.id)"
            >
              {{ c.node.name }}
            </button>
          </div>
          <button
            v-else
            type="button"
            class="files__cell files__cell--leaf"
            :class="{ 'files__cell--selected': c.node.id === selectedId }"
            :style="cellStyle(c)"
            :title="
              diff && c.node.delta ? `${c.node.name} · ${deltaText(c.node.delta)}` : c.node.name
            "
            :aria-pressed="c.node.kind === 'folder' ? undefined : c.node.id === selectedId"
            @click="press(c)"
          >
            <span v-if="c.w > 44 && c.h > 22" class="files__name">{{ c.node.name }}</span>
            <span v-if="diff && c.node.delta && c.w > 56 && c.h > 40" class="files__delta">{{
              deltaText(c.node.delta)
            }}</span>
          </button>
        </template>
      </div>

      <aside v-if="selected" class="files__plate" aria-label="File preview">
        <div class="files__bar2">
          <p class="files__kicker">
            {{ diff ? deltaText(selected.delta) || 'unchanged' : formatBytes(selected.bytes) }}
            <template v-if="position >= 0"> · {{ position + 1 }} of {{ files.length }}</template>
          </p>
          <span class="files__nav">
            <IuButton
              size="sm"
              variant="ghost"
              icon-only
              aria-label="Previous file"
              :disabled="position <= 0"
              @click="step(-1)"
            >
              <template #icon><IuIcon name="chevronLeft" :size="14" /></template>
            </IuButton>
            <IuButton
              size="sm"
              variant="ghost"
              icon-only
              aria-label="Next file"
              :disabled="position < 0 || position >= files.length - 1"
              @click="step(1)"
            >
              <template #icon><IuIcon name="chevronRight" :size="14" /></template>
            </IuButton>
            <IuButton size="sm" variant="ghost" icon-only aria-label="Close preview" @click="close">
              <template #icon><IuIcon name="close" :size="14" /></template>
            </IuButton>
          </span>
        </div>
        <h2 class="files__title">{{ selected.name }}</h2>
        <p class="files__path">{{ selected.id }}</p>
        <div class="files__actions">
          <IuButton size="sm" variant="secondary" @click="renaming = selected.id">Rename</IuButton>
          <IuButton size="sm" variant="secondary" @click="moving = [selected.id]">Move…</IuButton>
          <IuButton size="sm" variant="secondary" @click="duplicate(selected.id)"
            >Duplicate</IuButton
          >
          <IuButton size="sm" variant="ghost" @click="trash([selected.id])">Trash</IuButton>
        </div>
        <p class="files__meta">
          <IuBadge variant="tag" size="xs">{{ selected.kind }}</IuBadge>
          <span>{{ formatBytes(selected.bytes) }}</span>
          <IuSegmented
            v-if="kind === 'markdown' && preview.phase === 'ready'"
            class="files__view"
            :model-value="asSource ? 'source' : 'rendered'"
            label="View"
            :options="[
              { value: 'rendered', label: 'Rendered' },
              { value: 'source', label: 'Source' },
            ]"
            @update:model-value="asSource = $event === 'source'"
          />
        </p>
        <div class="files__body">
          <p v-if="preview.phase === 'loading'" class="files__note" role="status">Loading…</p>
          <p v-else-if="preview.phase === 'error'" class="files__note">{{ preview.error }}</p>
          <IuCsvViewer
            v-else-if="kind === 'table'"
            :source="preview.text"
            :filename="selected.name"
          />
          <IuMarkdown
            v-else-if="kind === 'markdown' && !asSource"
            :source="preview.text"
            document
            size="md"
          />
          <IuCodeBlock v-else :code="preview.text" :filename="selected.name" line-numbers />
        </div>
      </aside>
    </div>

    <RenameFileDialog
      v-if="renaming !== null"
      v-model:open="renameOpen"
      :project="name"
      :path="renaming"
      @renamed="renamed"
    />
    <MoveFilesDialog
      v-if="moving !== null"
      v-model:open="moveOpen"
      :project="name"
      :paths="moving"
      :folders="folders"
      :root-name="tree.name"
      @moved="moved"
    />
    <TrashDialog v-model:open="trashOpen" :project="name" @changed="refresh" />
  </div>
</template>

<style>
.files {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 8px;
}
.files__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}
.files__crumbs {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  margin-right: auto;
  overflow-x: auto;
}
.files__crumb {
  padding: 4px 6px;
  border: 0;
  border-radius: var(--iu-radius-md);
  background: none;
  font-family: var(--iu-font-sans);
  font-size: var(--iu-font-size-13);
  color: var(--iu-text-muted);
  white-space: nowrap;
  cursor: pointer;
}
.files__crumb:hover:not(:disabled) {
  color: var(--iu-text);
}
.files__crumb:disabled {
  color: var(--iu-text);
  cursor: default;
}
.files__sep {
  color: var(--iu-text-muted);
  font-size: var(--iu-font-size-13);
}
.files__legend {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}
.files__summary {
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-2);
}
.files__stage {
  display: flex;
  gap: 12px;
  align-items: stretch;
}
.files__map {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 520px;
  border: 1px solid var(--iu-border-quiet);
  border-radius: var(--iu-radius-lg);
  background: var(--iu-surface-sunken);
  overflow: hidden;
}
.files__list {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 4px;
  list-style: none;
  border: 1px solid var(--iu-border-quiet);
  border-radius: var(--iu-radius-lg);
  background: var(--iu-surface);
  max-height: 520px;
  overflow-y: auto;
}
.files__item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 4px;
  border-radius: var(--iu-radius-md);
}
.files__item--drop {
  outline: 2px solid var(--iu-border-strong, var(--iu-border));
  background: var(--iu-surface-2);
}
.files__select {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  margin-bottom: 8px;
  border: 1px solid var(--iu-border);
  border-radius: var(--iu-radius-md);
  background: var(--iu-surface-2);
  font-size: var(--iu-font-size-13);
}
.files__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 8px;
}
.files__dialog-h {
  margin: 0;
  font-size: var(--iu-font-size-14);
  font-weight: var(--iu-font-weight-semibold);
}
.files__dialog-p {
  margin: 0 0 12px;
  font-size: var(--iu-font-size-13);
  color: var(--iu-text-2);
}
.files__dialog-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.files__tree {
  list-style: none;
  margin: 0 0 12px;
  padding: 4px;
  border: 1px solid var(--iu-border);
  border-radius: var(--iu-radius-md);
  max-height: 280px;
  overflow-y: auto;
}
.files__tree li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: var(--iu-radius-md);
  cursor: pointer;
  font-size: var(--iu-font-size-13);
}
.files__tree li:focus-visible {
  outline: 2px solid var(--iu-focus, currentColor);
}
.files__tree li svg:last-child {
  margin-left: auto;
}
.files__tree-on {
  background: var(--iu-surface-2);
  font-weight: var(--iu-font-weight-medium);
}
.files__trash {
  list-style: none;
  margin: 0;
  padding: 0;
}
.files__trash li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--iu-border-quiet);
  font-size: var(--iu-font-size-13);
}
.files__trash-name {
  flex: 1;
  min-width: 0;
  font-family: var(--iu-font-mono);
  overflow-wrap: anywhere;
}
.files__trash-meta {
  color: var(--iu-text-muted);
  font-size: var(--iu-font-size-12);
}
.files__row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--iu-radius-md);
  background: none;
  font-family: var(--iu-font-sans);
  font-size: var(--iu-font-size-13);
  color: var(--iu-text);
  text-align: left;
  cursor: pointer;
}
.files__row:hover {
  background: var(--iu-surface-sunken);
}
.files__row--selected,
.files__row--selected:hover {
  box-shadow: inset 0 0 0 2px var(--iu-accent);
}
.files__row:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: calc(var(--iu-focus-offset) * -1);
}
.files__row-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.files__row-delta,
.files__row-size {
  flex: none;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-2);
}
.files__cell {
  position: absolute;
  overflow: hidden;
  box-sizing: border-box;
  background: var(--iu-surface-raised);
  color: var(--iu-text);
}
.files__cell--nest {
  background: var(--iu-surface-sunken);
  box-shadow: inset 0 0 0 1px var(--iu-border-quiet);
}
.files__open {
  display: flex;
  align-items: center;
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: 0;
  background: none;
  font-family: var(--iu-font-sans);
  font-size: var(--iu-font-size-12);
  font-weight: var(--iu-font-weight-medium);
  color: var(--iu-text);
  text-align: left;
  cursor: pointer;
}
.files__cell--leaf {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: space-between;
  padding: 6px;
  border: 0;
  font-family: var(--iu-font-sans);
  text-align: left;
  cursor: pointer;
}
.files__cell--leaf:hover {
  box-shadow: inset 0 0 0 1px var(--iu-border-strong);
}
.files__cell--selected,
.files__cell--selected:hover {
  box-shadow: inset 0 0 0 2px var(--iu-accent);
}
.files__open:focus-visible,
.files__cell--leaf:focus-visible,
.files__crumb:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: calc(var(--iu-focus-offset) * -1);
}
.files__name {
  width: 100%;
  overflow: hidden;
  font-size: var(--iu-font-size-12);
  line-height: var(--iu-leading-tight);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.files__delta {
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
  color: var(--iu-text);
}
.files__plate {
  flex: none;
  display: flex;
  flex-direction: column;
  width: 440px;
  min-width: 0;
  height: 520px;
  padding: 16px;
  border: 1px solid var(--iu-border-quiet);
  border-radius: var(--iu-radius-lg);
  background: var(--iu-surface);
}
.files__kicker {
  margin: 0;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-muted);
}
.files__bar2 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.files__nav {
  display: flex;
  align-items: center;
  gap: 2px;
}
.files__body {
  flex: 1;
  min-height: 0;
  margin-top: 12px;
  overflow: auto;
}
.files__view {
  margin-left: auto;
}
.files__title {
  margin: 6px 0 2px;
  font-size: var(--iu-font-size-14);
  font-weight: var(--iu-font-weight-semibold);
  overflow-wrap: anywhere;
}
.files__path {
  margin: 0 0 10px;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-muted);
  overflow-wrap: anywhere;
}
.files__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-2);
}
@media (max-width: 1099px) {
  .files__plate {
    width: 320px;
  }
}
.files__note {
  margin: 0;
  font-size: var(--iu-font-size-13);
  color: var(--iu-text-2);
}
@media (max-width: 799px) {
  .files__stage {
    flex-direction: column;
  }
  .files__plate {
    width: auto;
    height: 420px;
  }
}
</style>
