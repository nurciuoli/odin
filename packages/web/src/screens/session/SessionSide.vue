<script setup lang="ts">
// The Details column: where the session runs (repository, branch, pull request, to-dos, quick links, tags), then
// usage and context, outputs, changes, background tasks and, last, the files this session read or changed.
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import type { Session, SessionDetail } from '@odin/shared/api'
import { lastRunAt } from '@odin/shared/session'
import type { GitTarget } from '@odin/shared/git'
import { useApi } from '@/api'
import { hasDesktop, openPath, type OpenTarget } from '@/app/desktop'
import { IuBadge } from '@/components/Badge'
import { IuButton } from '@/components/Button'
import { IuHoverCard } from '@/components/HoverCard'
import ProjectHoverCard from '@/app/hovercards/ProjectHoverCard.vue'
import PullHoverCard from '@/app/hovercards/PullHoverCard.vue'
import WorktreeHoverCard from '@/app/hovercards/WorktreeHoverCard.vue'
import { PULL_STATE, pullTone } from '@/app/hovercards/pullState'
import '@/app/hovercards/hovercards.css'
import { IuIcon } from '@/components/Icon'
import { IuFilePath } from '@/components/FilePath'
import { IuMeter } from '@/components/Meter'
import { IuSegmented } from '@/components/Segmented'
import FileHeatmap, { type HeatItem } from '@/screens/shared/FileHeatmap.vue'
import { IuPropertyList, type PropertyItem } from '@/components/PropertyList'
import type { ActivityItem } from '@/components/ActivityStrip/ActivityStrip.vue'
import type { TaskActivity } from '@odin/shared/harness'
import { IuStatusDot } from '@/components/StatusDot'
import { useToast } from '@/components/Toast'
import { statusLabel, type Status } from '@/styles/status'
import { harnessLabel } from '@/screens/shared/format'
import BranchChip from '@/screens/git/BranchChip.vue'
import { contextWindow } from './sessionView'
import BranchStatusCard from './BranchStatusCard.vue'
import { useRuntimeConfig } from './useRuntimeConfig'
import TaskLanes from './TaskLanes.vue'
import TaskGroups from './TaskGroups.vue'
import TaskStrip from './TaskStrip.vue'
import { buildTaskTree, limitRows } from './taskTree'
import { fileChanges, latestPlan, latestPlanFile } from './workbench'
import { touchedFiles, type FileTouch } from './fileActivity'
import { IuMarkdown } from '@/components/Markdown'
import {
  CACHE_CLOCK_MS,
  cacheState,
  spanText,
  TOKEN_LABEL,
  cacheHitRate,
  changeSplit,
  duration,
  fmt,
  money,
  tokenMix,
} from './sideStats'

const props = withDefaults(
  defineProps<{
    session: SessionDetail
    tasks?: ActivityItem[]
    /** Tasks still on the live view: running work, and finished agents until they age out. */
    taskActivity?: TaskActivity[]
    /** Every task this session recorded, including ones the live view has cleared. */
    taskHistory?: TaskActivity[]
    now?: number
  }>(),
  { tasks: () => [], taskActivity: () => [], taskHistory: () => [], now: () => Date.now() },
)
const emit = defineEmits<{
  updated: [session: Session]
  openFile: [path: string]
  openArtifact: [id: number, version: number]
  openTask: [id: string]
  /** The branch switcher's "Commit first": show the Changes tab. */
  changes: []
}>()

const api = useApi()
const runAt = computed(() => lastRunAt(props.session))
const formatTimestamp = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})
const runtimeProject = computed(() => props.session.project)
const runtimeHarness = computed(() => props.session.harness)
const { mcp, skills } = useRuntimeConfig(runtimeProject, runtimeHarness)
const gitTarget = computed<GitTarget>(() => ({ kind: 'session', id: props.session.id }))

// Sessions that took this one over on another harness. Side threads and forks are left out.
const continuations = ref<Session[]>([])
watchEffect(onCleanup => {
  const id = props.session.id
  let stale = false
  onCleanup(() => (stale = true))
  continuations.value = []
  api
    .listSessions({ parentId: id })
    .then(list => {
      if (!stale) continuations.value = list.filter(s => s.handoff?.from === id)
    })
    .catch(() => {})
})
const { toast } = useToast()

// ── todos ──
const TODO_STATUS: Record<
  SessionDetail['todos'][number]['status'],
  { status: Status; label: string }
> = {
  pending: { status: 'queued', label: 'To do' },
  in_progress: { status: 'running', label: 'In progress' },
  completed: { status: 'ok', label: 'Done' },
}
const plan = computed(() => latestPlan(props.session.transcript))
const planFile = computed(() => latestPlanFile(props.session.transcript))
const planName = computed(() => planFile.value?.split(/[\\/]/).pop() ?? 'Latest plan')
const planOpen = ref(false)
function openPlan() {
  if (planFile.value) emit('openFile', planFile.value)
  else planOpen.value = !planOpen.value
}
const todosDone = computed(() => props.session.todos.filter(t => t.status === 'completed').length)

// ── files and changes ──
const files = computed(() => fileChanges(props.session.transcript))
const touched = computed(() =>
  touchedFiles(props.session.transcript, {
    pending: props.session.pending,
    running: props.session.state === 'running',
    root: props.session.cwd,
  }).filter(f => f.inside),
)
const TOUCHED_SHOWN = 12
const touchLabel = (t?: FileTouch) =>
  t ? (t.meta ? `${t.verb.done} · ${t.meta}` : t.verb.done) : ''
const totals = computed(() => ({
  added: files.value.reduce((n, f) => n + f.added, 0),
  removed: files.value.reduce((n, f) => n + f.removed, 0),
}))
const split = computed(() => changeSplit(totals.value.added, totals.value.removed))
const changesView = ref('list')
const heatItems = computed<HeatItem[]>(() =>
  files.value.map(f => ({
    id: f.path,
    label: f.path.split('/').pop() ?? f.path,
    value: f.added + f.removed,
    title: `${f.path} · +${f.added} −${f.removed}`,
    note: [f.added ? `+${f.added}` : '', f.removed ? `−${f.removed}` : '']
      .filter(Boolean)
      .join(' '),
    added: f.added,
    removed: f.removed,
  })),
)
const mostChanged = computed(() => Math.max(1, ...files.value.map(f => f.added + f.removed)))

// ── disclosures: context details and finished tasks start closed ──
const contextOpen = ref(false)
const liveTasks = computed(() => props.tasks.filter(t => t.status === 'running'))
// The header says it with dots and counts: the same status vocabulary as the task nodes, no words, zero counts left out.
const TASK_COUNT_ORDER: Status[] = ['running', 'awaiting', 'ok', 'failed', 'cancelled']
const taskCounts = computed(() =>
  TASK_COUNT_ORDER.map(status => ({
    status,
    n: props.tasks.filter(t => t.status === status).length,
    label: statusLabel[status].toLowerCase(),
  })).filter(c => c.n > 0),
)
const taskCountText = computed(() =>
  taskCounts.value.length
    ? taskCounts.value.map(c => `${c.n} ${c.label}`).join(', ')
    : 'No background tasks',
)
// Recent is the live view, which drops finished commands at once and finished agents after a few minutes.
// Full is every process still on this session's transcript, so a cleared branch can be opened again.
const treeView = ref('recent')
watch(
  () => props.session.id,
  () => {
    treeView.value = 'recent'
  },
)
const recentRows = computed(() => limitRows(buildTaskTree(props.taskActivity, props.now), 14))
const historyNodes = computed(() => buildTaskTree(props.taskHistory, props.now))
const laneRows = computed(() =>
  treeView.value === 'all' ? { shown: historyNodes.value, hidden: 0 } : recentRows.value,
)
const ctxPct = computed(() =>
  ctxUsed.value === null || !(ctxMax.value > 0)
    ? null
    : Math.round((ctxUsed.value / ctxMax.value) * 100),
)

// ── usage ──
const ctxMax = computed(
  () => props.session.metrics.contextWindow ?? contextWindow(props.session.model),
)
const ctxUsed = computed(() => props.session.metrics.contextTokens)
const mix = computed(() => tokenMix(props.session.metrics.tokens))
const mixLabel = computed(
  () =>
    `Token mix: ${mix.value.map(m => `${TOKEN_LABEL[m.kind]} ${Math.round(m.pct)}%`).join(', ')}`,
)
const cacheHit = computed(() => cacheHitRate(props.session.metrics.tokens))
// Cache read and write are one line with the details in a card; the rows list what is left.
const tokenRows = computed(() => mix.value.filter(m => m.kind === 'input' || m.kind === 'output'))
const cacheTokens = computed(() => props.session.metrics.tokens)
const cacheSummary = computed(() =>
  cacheHit.value === null ? '—' : `${Math.round(cacheHit.value * 100)}% hit`,
)
// Warm or cold from the last run (the nearest thing to the last model request) and a clock that re-checks itself.
const cacheNow = ref(Date.now())
const cacheClock = setInterval(() => (cacheNow.value = Date.now()), CACHE_CLOCK_MS)
onBeforeUnmount(() => clearInterval(cacheClock))
const cache = computed(() => cacheState(runAt.value, cacheNow.value, props.session.metrics.tokens))
const CACHE_WORD = { warm: 'Warm', cold: 'Cold', unknown: 'No cache yet' } as const
const metrics = computed<PropertyItem[]>(() => {
  const m = props.session.metrics
  return [
    { label: 'Turns', value: String(m.turns), mono: true },
    { label: 'Tool calls', value: String(m.toolCalls), mono: true },
    { label: 'Active', value: duration(m.activeMs), mono: true },
    { label: 'Wall', value: duration(m.wallMs), mono: true },
  ]
})

// ── quick links ──
const desktop = hasDesktop()
const workspacePath = computed(() =>
  props.session.workspace.kind === 'worktree' ? props.session.workspace.path : props.session.cwd,
)
async function copy(what: string, text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast({ title: `Copied ${what}`, intent: 'success' })
  } catch {
    toast({ title: `Couldn't copy ${what}`, intent: 'danger' })
  }
}
async function openIn(target: OpenTarget, what: string, path = workspacePath.value) {
  if (!(await openPath(path, target))) toast({ title: `Couldn't open ${what}`, intent: 'danger' })
}
// Each repository's folder and GitHub slug, for the copy and open icons beside it.
const projectInfo = ref<Record<string, { path: string; repo: string | null }>>({})
watchEffect(() => {
  for (const name of props.session.projects ?? [props.session.project]) {
    if (projectInfo.value[name]) continue
    api
      .getProject(name)
      .then(
        d => (projectInfo.value = { ...projectInfo.value, [name]: { path: d.path, repo: d.repo } }),
      )
      .catch(() => {})
  }
})
const extraNames = computed(() =>
  (props.session.projects ?? []).filter(name => name !== props.session.project),
)
const extraBranch = ref<Record<string, string>>({})
async function loadExtra(name: string) {
  try {
    const status = await api.gitStatus({ kind: 'project', id: name })
    if (!status.repo) return
    extraBranch.value = { ...extraBranch.value, [name]: status.branch ?? 'detached' }
  } catch {
    // the row still names the project
  }
}
function loadExtras() {
  for (const name of extraNames.value) void loadExtra(name)
}
let stopGit: (() => void) | undefined
onMounted(() => {
  stopGit = api.subscribe(event => {
    if (
      event.type === 'git.changed' &&
      event.target.kind === 'project' &&
      extraNames.value.includes(event.target.id)
    )
      void loadExtra(event.target.id)
  })
})
onBeforeUnmount(() => stopGit?.())
watch(extraNames, loadExtras, { immediate: true })

function folderPath(name: string): string | null {
  if (name === props.session.project) return workspacePath.value
  return projectInfo.value[name]?.path ?? null
}
function branchUrl(branch: string): string | null {
  const repo = projectInfo.value[props.session.project]?.repo
  return repo
    ? `https://github.com/${repo}/tree/${encodeURIComponent(branch).replace(/%2F/g, '/')}`
    : null
}
// The glyph carries the state; the hover card names it and adds the detail.
const prTone = computed(() => (props.session.pull ? pullTone(props.session.pull) : null))
const worktree = computed(() =>
  props.session.workspace.kind === 'worktree' ? props.session.workspace : null,
)

// ── tags ──
const newTag = ref('')
async function setTags(tags: string[]) {
  try {
    emit('updated', await api.updateSession(props.session.id, { tags }))
  } catch (e) {
    toast({
      title: "Couldn't update tags",
      description: e instanceof Error ? e.message : String(e),
      intent: 'danger',
    })
  }
}
function addTag(e: KeyboardEvent) {
  if (e.key !== 'Enter') return
  e.preventDefault()
  const tag = newTag.value.trim()
  newTag.value = ''
  if (tag && !props.session.tags.includes(tag)) void setTags([...props.session.tags, tag])
}
</script>

<template>
  <div class="session-side">
    <div class="session-side__top">
      <div class="session-side__meta" aria-label="Session workspace">
        <div class="session-side__row" role="group" aria-label="Last run">
          <IuIcon name="clock" :size="14" />
          <span class="session-side__config">
            <span>Last run</span>
            <span class="session-side__trail">
              <time v-if="runAt" :datetime="runAt" :title="runAt">{{
                formatTimestamp.format(new Date(runAt))
              }}</time>
              <span v-else>—</span>
            </span>
          </span>
        </div>
        <BranchChip :session="session" @changes="emit('changes')">
          <template #trigger="{ toggle, open, label, chipLabel, status, changedCount }">
            <div class="session-side__row" aria-label="Branch">
              <IuHoverCard placement="right-start" :label="`Branch ${label}`" :width="280">
                <button
                  type="button"
                  class="session-side__branch"
                  data-branch-trigger
                  :aria-label="chipLabel"
                  aria-haspopup="dialog"
                  :aria-expanded="open"
                  @click="toggle"
                >
                  <IuIcon name="gitBranch" :size="14" />
                  <span class="session-side__branch-caption">Branch</span>
                  <span class="session-side__branch-name">{{ label }}</span>
                </button>
                <template #card>
                  <BranchStatusCard
                    v-if="status"
                    :status="status"
                    :changed="changedCount"
                    :target="gitTarget"
                  />
                </template>
              </IuHoverCard>
              <span class="session-side__acts">
                <IuButton
                  variant="ghost"
                  size="sm"
                  icon-only
                  aria-label="Copy branch name"
                  :title="`Copy branch: ${label}`"
                  @click="copy('branch', label)"
                >
                  <template #icon><IuIcon name="copy" :size="14" /></template>
                </IuButton>
                <IuButton
                  v-if="branchUrl(label)"
                  as="a"
                  variant="ghost"
                  size="sm"
                  icon-only
                  aria-label="Open branch on GitHub"
                  title="Open on GitHub"
                  :href="branchUrl(label)!"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <template #icon><IuIcon name="external" :size="14" /></template>
                </IuButton>
              </span>
            </div>
          </template>
        </BranchChip>
        <div v-if="mcp" class="session-side__row" role="group" :aria-label="`MCP, ${mcp.summary}`">
          <IuIcon name="database" :size="14" />
          <IuHoverCard placement="right-start" label="MCP servers" :width="280">
            <span class="session-side__config">
              <span>MCP</span>
              <span class="session-side__trail">
                <span class="session-side__dot" :data-health="mcp.health" aria-hidden="true" />
                <span class="session-side__mono">{{ mcp.entries.length }}</span>
              </span>
            </span>
            <template #card>
              <div class="hc">
                <header class="hc__head"><span class="hc__title">MCP servers</span></header>
                <p class="hc__state">{{ mcp.summary }}</p>
                <ul v-if="mcp.entries.length" class="hc__list">
                  <li v-for="entry in mcp.entries" :key="entry.id">
                    <span
                      class="session-side__dot"
                      :data-health="entry.ok ? 'ok' : 'warn'"
                      aria-hidden="true"
                    />
                    <span class="hc__mono">{{ entry.name }}</span>
                    <span class="hc__dim hc__li-title">{{ entry.detail }}</span>
                  </li>
                </ul>
              </div>
            </template>
          </IuHoverCard>
        </div>
        <div
          v-if="skills"
          class="session-side__row"
          role="group"
          :aria-label="`Skills, ${skills.summary}`"
        >
          <IuIcon name="sparkle" :size="14" />
          <IuHoverCard placement="right-start" label="Skills" :width="280">
            <span class="session-side__config">
              <span>Skills</span>
              <span class="session-side__trail">
                <span class="session-side__dot" :data-health="skills.health" aria-hidden="true" />
                <span class="session-side__mono">{{ skills.entries.length }}</span>
              </span>
            </span>
            <template #card>
              <div class="hc">
                <header class="hc__head"><span class="hc__title">Skills</span></header>
                <p class="hc__state">{{ skills.summary }}</p>
                <ul v-if="skills.entries.length" class="hc__list">
                  <li v-for="entry in skills.entries" :key="entry.id">
                    <span
                      class="session-side__dot"
                      :data-health="entry.ok ? 'ok' : 'warn'"
                      aria-hidden="true"
                    />
                    <span class="hc__mono">{{ entry.name }}</span>
                    <span class="hc__dim hc__li-title">{{ entry.detail }}</span>
                  </li>
                </ul>
              </div>
            </template>
          </IuHoverCard>
        </div>
        <div v-if="session.pull && prTone" class="session-side__row" aria-label="Pull request">
          <IuIcon :name="PULL_STATE[prTone].icon" :size="14" :class="`hc__tone--${prTone}`" />
          <IuHoverCard placement="bottom-start" :label="`PR #${session.pull.number}`">
            <a
              class="session-side__link"
              :href="session.pull.url"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="`PR #${session.pull.number}, ${PULL_STATE[prTone].label.toLowerCase()}`"
              >PR #{{ session.pull.number }}</a
            >
            <template #card><PullHoverCard :pull="session.pull" :session="session" /></template>
          </IuHoverCard>
          <span class="session-side__grow" />
          <span class="session-side__acts">
            <IuButton
              variant="ghost"
              size="sm"
              icon-only
              aria-label="Copy pull request link"
              :title="`Copy link: ${session.pull.url}`"
              @click="copy('link', session.pull.url)"
            >
              <template #icon><IuIcon name="copy" :size="14" /></template>
            </IuButton>
            <IuButton
              as="a"
              variant="ghost"
              size="sm"
              icon-only
              aria-label="Open pull request on GitHub"
              title="Open on GitHub"
              :href="session.pull.url"
              target="_blank"
              rel="noopener noreferrer"
            >
              <template #icon><IuIcon name="external" :size="14" /></template>
            </IuButton>
          </span>
        </div>
        <div v-if="session.origin === 'external'" class="session-side__row">
          <IuIcon name="terminal" :size="14" />
          <span class="session-side__grow">From terminal</span>
        </div>
        <div v-if="session.goal" class="session-side__row session-side__goal" aria-label="Goal">
          <IuIcon name="check" :size="14" />
          <span class="session-side__goal-text">
            <span class="session-side__goal-condition">{{ session.goal.condition }}</span>
            <span v-if="session.goal.lastReason" class="session-side__goal-reason">{{
              session.goal.lastReason
            }}</span>
          </span>
          <IuBadge v-if="session.goal.iterations" size="xs" variant="tag">{{
            `${session.goal.iterations} ${session.goal.iterations === 1 ? 'check' : 'checks'}`
          }}</IuBadge>
        </div>
        <div
          v-if="session.todos.length"
          class="session-side__row"
          role="group"
          :aria-label="`To-dos, ${todosDone} of ${session.todos.length} done`"
        >
          <IuIcon name="circleCheck" :size="14" />
          <IuHoverCard placement="right-start" label="To-dos" :width="320">
            <span class="session-side__config">
              <span>To-dos</span>
              <span class="session-side__trail">
                <span
                  class="session-side__dot"
                  :data-health="todosDone === session.todos.length ? 'ok' : undefined"
                  aria-hidden="true"
                />
                <span class="session-side__mono">{{ todosDone }}/{{ session.todos.length }}</span>
              </span>
            </span>
            <template #card>
              <div class="hc">
                <header class="hc__head"><span class="hc__title">To-dos</span></header>
                <p class="hc__state">{{ todosDone }} of {{ session.todos.length }} done</p>
                <ul class="hc__list">
                  <li v-for="(t, i) in session.todos" :key="i" class="session-side__todo">
                    <IuStatusDot
                      :status="TODO_STATUS[t.status].status"
                      :label="TODO_STATUS[t.status].label"
                    />
                    <span
                      class="session-side__todo-text"
                      :class="{ 'session-side__done': t.status === 'completed' }"
                      >{{
                        t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content
                      }}</span
                    >
                  </li>
                </ul>
              </div>
            </template>
          </IuHoverCard>
        </div>
        <div v-if="plan" class="session-side__row" aria-label="Plan">
          <IuIcon name="file" :size="14" />
          <span>Plan</span>
          <button
            type="button"
            class="session-side__plan"
            :title="planFile ?? 'Show the plan'"
            :aria-expanded="planFile ? undefined : planOpen"
            @click="openPlan"
          >
            {{ planName }}
          </button>
        </div>
        <div v-if="plan && planOpen && !planFile" class="session-side__planbody">
          <IuMarkdown :source="plan" size="sm" />
        </div>
        <div v-if="session.parentId" class="session-side__row">
          <IuIcon name="link" :size="14" />
          <RouterLink class="session-side__link" :to="`/s/${session.parentId}`">{{
            session.handoff
              ? `Continued from ${harnessLabel(session.handoff.harness)} session`
              : 'Forked from parent'
          }}</RouterLink>
        </div>
        <div v-for="c in continuations" :key="c.id" class="session-side__row">
          <IuIcon name="arrowRight" :size="14" />
          <RouterLink class="session-side__link" :to="`/s/${c.id}`"
            >Continued on {{ harnessLabel(c.harness) }}</RouterLink
          >
        </div>
      </div>

      <div class="session-side__meta session-side__overview" aria-label="Session overview">
        <div
          v-for="name in session.projects ?? [session.project]"
          :key="name"
          class="session-side__row"
        >
          <IuHoverCard
            v-if="name === session.project && worktree"
            placement="bottom-start"
            label="Worktree"
          >
            <span class="session-side__glyph" tabindex="0" role="img" aria-label="Worktree">
              <IuIcon name="folderTree" :size="14" class="hc__tone--worktree" />
            </span>
            <template #card
              ><WorktreeHoverCard :project="name" :path="worktree.path" :branch="worktree.branch"
            /></template>
          </IuHoverCard>
          <IuIcon v-else name="folder" :size="14" />
          <IuHoverCard placement="bottom-start" :label="`${name} overview`">
            <RouterLink class="session-side__link" :to="`/p/${name}`">{{ name }}</RouterLink>
            <template #card><ProjectHoverCard :name="name" /></template>
          </IuHoverCard>
          <span v-if="name !== session.project && extraBranch[name]" class="session-side__mono">{{
            extraBranch[name]
          }}</span>
          <span class="session-side__grow" />
          <span v-if="folderPath(name)" class="session-side__acts">
            <IuButton
              variant="ghost"
              size="sm"
              icon-only
              :aria-label="`Copy path of ${name}`"
              :title="`Copy path: ${folderPath(name)}`"
              @click="copy('path', folderPath(name)!)"
            >
              <template #icon><IuIcon name="copy" :size="14" /></template>
            </IuButton>
            <IuButton
              v-if="desktop"
              variant="ghost"
              size="sm"
              icon-only
              :aria-label="`Show ${name} in files`"
              title="Show in file manager"
              @click="openIn('files', 'folder', folderPath(name)!)"
            >
              <template #icon><IuIcon name="external" :size="14" /></template>
            </IuButton>
          </span>
        </div>
        <div
          class="session-side__row"
          role="group"
          :aria-label="`Cost, ${money(session.metrics.costUsd)}`"
        >
          <IuIcon name="tag" :size="14" />
          <span class="session-side__config">
            <span>Cost</span>
            <span class="session-side__trail">{{ money(session.metrics.costUsd) }}</span>
          </span>
        </div>
        <div
          v-if="ctxPct !== null"
          class="session-side__row"
          role="group"
          :aria-label="`Context, ${ctxPct}% of the window used`"
        >
          <IuIcon name="board" :size="14" />
          <span class="session-side__config">
            <span>Context</span>
            <span class="session-side__trail">{{ ctxPct }}%</span>
          </span>
        </div>
        <div
          class="session-side__row"
          role="group"
          :aria-label="`Files touched, ${touched.length}`"
        >
          <IuIcon name="file" :size="14" />
          <IuHoverCard
            placement="right-start"
            label="Files touched"
            :width="360"
            :disabled="!touched.length"
          >
            <span
              class="session-side__config session-side__peek"
              :tabindex="touched.length ? 0 : undefined"
            >
              <span>Files touched</span>
              <span class="session-side__trail">{{ touched.length || 'None' }}</span>
            </span>
            <template #card>
              <div class="hc">
                <header class="hc__head"><span class="hc__title">Files touched</span></header>
                <p class="hc__state">
                  {{ touched.length }} {{ touched.length === 1 ? 'file' : 'files' }} read or changed
                  this session
                </p>
                <ul class="hc__list">
                  <li v-for="file in touched.slice(0, TOUCHED_SHOWN)" :key="file.path">
                    <span class="hc__mono session-side__touched">{{
                      file.path.replace(session.cwd + '/', '')
                    }}</span>
                    <span class="hc__dim hc__li-title">{{ touchLabel(file.touches[0]) }}</span>
                  </li>
                </ul>
                <p v-if="touched.length > TOUCHED_SHOWN" class="hc__state">
                  and {{ touched.length - TOUCHED_SHOWN }} more
                </p>
              </div>
            </template>
          </IuHoverCard>
        </div>
      </div>

      <div class="session-side__tags" aria-label="Tags">
        <IuBadge
          v-for="t in session.tags"
          :key="t"
          variant="tag"
          removable
          @remove="setTags(session.tags.filter(x => x !== t))"
          >{{ t }}</IuBadge
        >
        <input
          v-model="newTag"
          class="session-side__tag-input"
          aria-label="Add a tag"
          placeholder="+ tag"
          size="6"
          @keydown="addTag"
        />
      </div>
    </div>

    <section class="session-side__section" aria-labelledby="side-context">
      <h2 id="side-context" class="session-side__title">
        <button
          type="button"
          class="session-side__toggle"
          :aria-expanded="contextOpen"
          aria-controls="side-context-body"
          @click="contextOpen = !contextOpen"
        >
          <span>Context</span>
          <IuIcon :name="contextOpen ? 'chevronDown' : 'chevronRight'" :size="14" />
        </button>
        <IuMeter
          v-if="ctxUsed !== null"
          class="session-side__ctx-meter"
          :value="ctxUsed"
          :max="ctxMax"
          aria-label="Context window used"
          :value-label="`${fmt(ctxUsed)} / ${fmt(ctxMax)}`"
          intent="auto"
          layout="inline"
        >
          <!-- the percentage is in the overview above; the warning glyph stays -->
          <template #value><span /></template>
        </IuMeter>
      </h2>
      <div v-show="contextOpen" id="side-context-body" class="session-side__detail">
        <p v-if="ctxUsed !== null" class="session-side__sub">
          {{ fmt(ctxUsed) }} / {{ fmt(ctxMax) }} tokens in the window
        </p>
        <div class="session-side__bar" role="img" :aria-label="mixLabel">
          <span
            v-for="m in mix"
            :key="m.kind"
            class="session-side__seg"
            :class="`session-side__seg--${m.kind}`"
            :style="{ width: `${m.pct}%` }"
          />
        </div>
        <dl class="session-side__kv">
          <div v-for="m in tokenRows" :key="m.kind" class="session-side__kv-row">
            <dt>
              <span
                class="session-side__swatch"
                :class="`session-side__seg--${m.kind}`"
                aria-hidden="true"
              />{{ TOKEN_LABEL[m.kind] }}
            </dt>
            <dd class="session-side__mono">{{ fmt(m.value) }}</dd>
          </div>
          <div>
            <IuHoverCard placement="right-start" label="Cache" :width="280">
              <button
                type="button"
                class="session-side__kv-row session-side__cache"
                :aria-label="`Cache, ${CACHE_WORD[cache.state]}, ${cacheSummary}`"
              >
                <span class="session-side__cache-name">Cache</span>
                <span class="session-side__cache-val">
                  <span class="session-side__mono">{{ cacheSummary }}</span>
                  <span class="session-side__temp" :data-temp="cache.state">
                    <span class="session-side__temp-dot" aria-hidden="true" />{{
                      CACHE_WORD[cache.state]
                    }}
                  </span>
                </span>
              </button>
              <template #card>
                <div class="hc">
                  <header class="hc__head"><span class="hc__title">Cache</span></header>
                  <p class="hc__state">Prompt tokens served from the cache instead of resent.</p>
                  <dl class="hc__props">
                    <div>
                      <dt>State</dt>
                      <dd>
                        {{ CACHE_WORD[cache.state] }}
                        <template v-if="cache.state === 'warm'"
                          >· {{ spanText(cache.leftMs) }} left</template
                        ><template v-else-if="cache.state === 'cold'">· expired</template>
                      </dd>
                    </div>
                    <div v-if="cache.state !== 'unknown'">
                      <dt>Last request</dt>
                      <dd class="hc__mono">{{ spanText(cache.sinceMs) }} ago</dd>
                    </div>
                    <div>
                      <dt>Hit rate</dt>
                      <dd class="hc__mono">
                        {{ cacheHit === null ? '—' : `${Math.round(cacheHit * 100)}%` }}
                      </dd>
                    </div>
                    <div>
                      <dt>Read</dt>
                      <dd class="hc__mono">{{ fmt(cacheTokens.cacheRead) }} tokens</dd>
                    </div>
                    <div>
                      <dt>Write</dt>
                      <dd class="hc__mono">{{ fmt(cacheTokens.cacheWrite) }} tokens</dd>
                    </div>
                    <div>
                      <dt>Uncached input</dt>
                      <dd class="hc__mono">{{ fmt(cacheTokens.input) }} tokens</dd>
                    </div>
                  </dl>
                </div>
              </template>
            </IuHoverCard>
          </div>
        </dl>
        <IuPropertyList :items="metrics" density="compact" label-width="96px" />
      </div>
    </section>

    <details class="session-side__section" aria-labelledby="side-outputs">
      <summary id="side-outputs" class="session-side__summary">
        <span>Outputs</span>
        <IuIcon name="chevronRight" :size="14" class="session-side__caret" />
        <span class="session-side__summary-value"
          >{{ session.artifacts.length }}
          {{ session.artifacts.length === 1 ? 'output' : 'outputs' }}</span
        >
      </summary>
      <ul v-if="session.artifacts.length" class="session-side__list">
        <li v-for="a in session.artifacts" :key="a.id" class="session-side__file">
          <IuIcon name="file" :size="14" />
          <button
            type="button"
            class="session-side__open"
            @click="emit('openArtifact', a.id, a.latestVersion)"
          >
            {{ a.title }} · v{{ a.latestVersion }}
          </button>
        </li>
      </ul>
      <p v-else class="session-side__none">No outputs yet.</p>
    </details>

    <details class="session-side__section" aria-labelledby="side-changes">
      <summary id="side-changes" class="session-side__summary">
        <span>Changes</span>
        <IuIcon name="chevronRight" :size="14" class="session-side__caret" />
        <span class="session-side__summary-value"
          >{{ files.length }} files, +{{ totals.added }} -{{ totals.removed }}</span
        >
      </summary>
      <div
        v-if="files.length"
        class="session-side__totals"
        aria-label="Estimated lines changed in total"
      >
        <span class="session-side__added">+{{ totals.added }}</span>
        <span class="session-side__removed">−{{ totals.removed }}</span>
        <span class="session-side__sub"
          >in {{ files.length }} {{ files.length === 1 ? 'file' : 'files' }}</span
        >
        <span
          v-if="split"
          class="session-side__bar session-side__bar--inline"
          role="img"
          :aria-label="`${Math.round(split.added)}% added, ${Math.round(split.removed)}% removed`"
        >
          <span
            class="session-side__seg session-side__seg--added"
            :style="{ width: `${split.added}%` }"
          />
          <span
            class="session-side__seg session-side__seg--removed"
            :style="{ width: `${split.removed}%` }"
          />
        </span>
      </div>
      <IuSegmented
        v-if="files.length"
        v-model="changesView"
        class="session-side__view"
        label="Changes view"
        :options="[
          { value: 'list', label: 'List' },
          { value: 'heatmap', label: 'Heatmap' },
        ]"
      />
      <FileHeatmap
        v-if="files.length && changesView === 'heatmap'"
        label="Changed files, sized by lines changed"
        :items="heatItems"
        @select="emit('openFile', $event)"
      />
      <ul v-else-if="files.length" class="session-side__list">
        <li v-for="f in files" :key="f.path" class="session-side__file">
          <button type="button" class="session-side__open" @click="emit('openFile', f.path)">
            <IuFilePath class="session-side__path" :path="f.path" :root="session.cwd" />
          </button>
          <span
            class="session-side__heat"
            aria-hidden="true"
            :style="{ width: `${Math.max(8, ((f.added + f.removed) / mostChanged) * 28)}px` }"
          />
          <span class="session-side__counts" aria-label="Estimated lines changed"
            ><span v-if="f.added" class="session-side__added">+{{ f.added }}</span
            ><span v-if="f.removed" class="session-side__removed">−{{ f.removed }}</span></span
          >
          <IuBadge v-if="f.failed" intent="warning" size="xs">failed</IuBadge>
          <span v-else-if="f.edits > 1" class="session-side__count">×{{ f.edits }}</span>
        </li>
      </ul>
      <p v-else class="session-side__none">No edits yet.</p>
    </details>

    <details class="session-side__section" aria-labelledby="side-tasks">
      <summary id="side-tasks" class="session-side__summary">
        <span>Background tasks</span>
        <IuIcon name="chevronRight" :size="14" class="session-side__caret" />
        <IuHoverCard placement="bottom-start" label="Background tasks" :width="220">
          <span
            class="session-side__summary-value session-side__counts"
            tabindex="0"
            role="group"
            :aria-label="taskCountText"
            @click.prevent
          >
            <span v-for="c in taskCounts" :key="c.status" class="session-side__count-item">
              <IuStatusDot :status="c.status" :label="c.label" :size="8" />
              <span class="session-side__mono" aria-hidden="true">{{ c.n }}</span>
            </span>
            <span v-if="!taskCounts.length" aria-hidden="true">—</span>
          </span>
          <template #card>
            <div class="hc">
              <header class="hc__head"><span class="hc__title">Background tasks</span></header>
              <ul v-if="taskCounts.length" class="hc__list">
                <li v-for="c in taskCounts" :key="c.status">
                  <IuStatusDot :status="c.status" :label="c.label" :size="8" decorative />
                  <span class="hc__mono">{{ c.n }}</span>
                  <span class="hc__dim hc__li-title">{{ c.label }}</span>
                </li>
              </ul>
              <p v-else class="hc__state">No background tasks.</p>
            </div>
          </template>
        </IuHoverCard>
        <!-- shown only while the section is closed: the shape of the run, the expanded graph's small cousin -->
        <TaskStrip
          v-if="recentRows.shown.length"
          class="session-side__strip"
          :nodes="recentRows.shown"
          :now="now"
        />
      </summary>
      <IuSegmented
        v-if="historyNodes.length"
        v-model="treeView"
        class="session-side__view"
        label="Task history"
        :options="[
          { value: 'recent', label: 'Recent' },
          { value: 'all', label: 'Full tree' },
        ]"
      />
      <TaskGroups
        v-if="treeView === 'recent' && laneRows.shown.length"
        :nodes="laneRows.shown"
        :now="now"
        :hidden="laneRows.hidden"
        @select="emit('openTask', $event)"
      />
      <TaskLanes
        v-else-if="laneRows.shown.length"
        :nodes="laneRows.shown"
        :now="now"
        :hidden="laneRows.hidden"
        :running="liveTasks.length > 0"
        @select="emit('openTask', $event)"
      />
      <p v-else class="session-side__none">No background tasks.</p>
    </details>
  </div>
</template>

<style>
.session-side__glyph {
  display: inline-flex;
  flex: none;
}
.session-side__summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  cursor: pointer;
  color: var(--iu-text);
  font-size: var(--iu-font-size-13);
  font-weight: var(--iu-font-weight-medium);
  list-style: none;
}
.session-side__counts {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  overflow: visible;
}
.session-side__count-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--iu-text);
}
.session-side__counts:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: var(--iu-focus-offset);
  border-radius: var(--iu-radius-sm);
}
.session-side__caret {
  flex: none;
  color: var(--iu-text-muted);
}
details[open] > .session-side__summary .session-side__caret {
  transform: rotate(90deg);
}
.session-side__summary::-webkit-details-marker {
  display: none;
}
.session-side__summary:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: var(--iu-focus-offset);
}
.session-side__summary-value {
  margin-left: auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--iu-text-muted);
}
.session-side {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--iu-border-strong) transparent;
  padding: 8px 14px 14px;
}
/* Every block is a quiet band: same padding, a hairline between, no boxes. */
.session-side > * {
  padding: 8px 0;
  border-top: 1px solid var(--iu-border-quiet);
}
.session-side > :first-child {
  padding-top: 0;
  border-top: 0;
}
.session-side > :last-child {
  padding-bottom: 0;
}
.session-side__top {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.session-side__meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--iu-text-2);
  font-size: var(--iu-font-size-13);
}
.session-side__overview {
  margin-top: 8px;
}
.session-side__peek[tabindex]:focus-visible,
.session-side__cache:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: var(--iu-focus-offset);
  border-radius: var(--iu-radius-sm);
}
.session-side__touched {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Every row is as tall as the 24px icon buttons some carry, so rows with and without actions line up. */
.session-side__row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 24px;
  min-width: 0;
}
.session-side__row > .iu-icon {
  flex: none;
  color: var(--iu-text-muted);
}
.session-side__config {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.session-side__trail {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  color: var(--iu-text);
  font-variant-numeric: tabular-nums;
}
.session-side__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--iu-text-muted);
  flex: none;
}
.session-side__dot[data-health='ok'] {
  background: var(--iu-positive);
}
.session-side__dot[data-health='warn'] {
  background: var(--iu-warning);
}
.session-side__branch {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.session-side__branch > .iu-icon {
  flex: none;
  color: var(--iu-text-muted);
}
.session-side__branch-caption {
  flex: none;
}
.session-side__branch-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
  color: var(--iu-text);
}
.session-side__branch:hover .session-side__branch-name {
  text-decoration: underline;
  text-decoration-color: var(--iu-border);
  text-underline-offset: 3px;
}
.session-side__branch:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: var(--iu-focus-offset);
  border-radius: var(--iu-radius-sm);
}
.session-side__grow {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.session-side__acts {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 0;
}
.session-side__plan {
  min-width: 0;
  margin-left: auto;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-family: var(--iu-font-mono);
  color: var(--iu-text-2);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-side__plan:hover {
  color: var(--iu-text);
}
.session-side__plan:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: var(--iu-focus-offset);
}
.session-side__goal {
  align-items: flex-start;
}
.session-side__goal > .iu-icon {
  margin-top: 2px;
}
.session-side__goal-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.session-side__goal-condition {
  color: var(--iu-text);
}
.session-side__goal-reason {
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-muted);
}
.session-side__planbody {
  max-height: 240px;
  overflow: auto;
}
/* Block flow, not a flex column with a gap: a closed <details> keeps its hidden content as a flex item, and the gap
   around it was the stray band under every collapsed section. */
.session-side__section {
  display: block;
}
.session-side__section > * + * {
  margin-top: 10px;
}
details.session-side__section:not([open]) > :not(summary) {
  display: none;
}
.session-side__title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: var(--iu-font-size-13);
  font-weight: var(--iu-font-weight-medium);
  line-height: var(--iu-leading-snug);
  color: var(--iu-text);
}
.session-side__toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.session-side__toggle--quiet {
  flex: none;
  align-self: flex-start;
  font-size: var(--iu-font-size-12-5);
  color: var(--iu-text-muted);
}
.session-side__toggle:hover {
  color: var(--iu-text);
}
.session-side__toggle:focus-visible,
.session-side__open:focus-visible,
.session-side__glyph:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: var(--iu-focus-offset);
  border-radius: var(--iu-radius-sm);
}
/* the same quiet value as the other sections' summary line */
.session-side__pct {
  font-variant-numeric: tabular-nums;
  color: var(--iu-text-muted);
}
.session-side__ctx-meter {
  flex: none;
  width: 48px;
}
.session-side__detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.session-side__sub {
  margin: 0;
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-muted);
}
/* Quiet bars: a hairline-thin proportion strip that backs up the numbers beside it, never replaces them. */
.session-side__bar {
  display: flex;
  height: 4px;
  overflow: hidden;
  border-radius: var(--iu-radius-sm);
  background: var(--iu-border-quiet);
}
.session-side__bar--thin {
  height: 3px;
}
.session-side__bar--inline {
  flex: 1;
  min-width: 24px;
  align-self: center;
}
.session-side__seg {
  flex: none;
  height: 100%;
}
.session-side__seg--input {
  background: var(--iu-text-muted);
}
.session-side__seg--output {
  background: var(--iu-accent);
}
.session-side__seg--cacheRead {
  background: var(--iu-positive);
}
.session-side__seg--cacheWrite {
  background: var(--iu-border-strong);
}
.session-side__seg--active {
  background: var(--iu-positive);
}
.session-side__seg--added {
  background: var(--iu-positive);
}
.session-side__seg--removed {
  background: var(--iu-danger);
}
.session-side__kv {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  font-size: var(--iu-font-size-13);
}
.session-side__kv-row {
  display: grid;
  grid-template-columns: 96px 1fr;
  align-items: baseline;
}
.session-side__kv dt {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--iu-text-muted);
}
/* The cache line is one row like the others; a button so the card opens from the keyboard too. */
.session-side__cache {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  text-align: left;
  color: var(--iu-text);
  cursor: pointer;
}
.session-side__cache-val {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.session-side__temp {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-muted);
}
.session-side__temp-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--iu-text-muted);
}
.session-side__temp[data-temp='warm'] {
  color: var(--iu-text);
}
.session-side__temp[data-temp='warm'] .session-side__temp-dot {
  background: var(--iu-warning);
}
.session-side__temp[data-temp='cold'] .session-side__temp-dot {
  background: var(--iu-info);
}
.session-side__cache-name {
  color: var(--iu-text-muted);
}
.session-side__cache:hover .session-side__mono {
  text-decoration: underline;
  text-decoration-color: var(--iu-border);
  text-underline-offset: 3px;
}
.session-side__kv dd {
  margin: 0;
  color: var(--iu-text);
}
.session-side__swatch {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.session-side__totals {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
}
.session-side__link {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--iu-text);
  text-decoration: none;
}
.session-side__link:hover {
  text-decoration: underline;
  text-decoration-color: var(--iu-border);
  text-underline-offset: 3px;
}
.session-side__link:focus-visible {
  outline: var(--iu-focus-ring);
  outline-offset: var(--iu-focus-offset);
  border-radius: var(--iu-radius-sm);
}
.session-side__mono {
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
}
.session-side__list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hc__list li.session-side__todo {
  align-items: flex-start;
}
.session-side__todo-text {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: var(--iu-leading-normal);
}
.session-side__done {
  color: var(--iu-text-muted);
  text-decoration: line-through;
}
.session-side__file {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: var(--iu-font-size-13);
}
.session-side__file > .iu-icon {
  flex: none;
  color: var(--iu-text-muted);
}
.session-side__open {
  min-width: 0;
  flex: 1;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--iu-text);
  text-align: left;
  cursor: pointer;
  font: inherit;
  overflow-wrap: anywhere;
}
/* a per-file sliver sized against the busiest file */
.session-side__view {
  margin: 4px 0;
}
.session-side__heat {
  flex: none;
  height: 3px;
  border-radius: var(--iu-radius-sm);
  background: var(--iu-border-strong);
}
.session-side__counts {
  flex: none;
  display: inline-flex;
  gap: 6px;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
}
.session-side__added {
  color: var(--iu-positive);
}
.session-side__removed {
  color: var(--iu-danger);
}
.session-side__path {
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-2);
}
.session-side__count {
  flex: none;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-11);
  color: var(--iu-text-muted);
}
.session-side__none {
  margin: 0;
  font-size: var(--iu-font-size-12-5);
  color: var(--iu-text-muted);
}
.session-side__tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 24px;
}
.session-side__tag-input {
  width: 6ch;
  min-width: 0;
  padding: 2px 4px;
  border: 0;
  border-radius: var(--iu-radius-sm);
  background: none;
  font: inherit;
  font-size: var(--iu-font-size-12);
  color: var(--iu-text-2);
}
.session-side__tag-input::placeholder {
  color: var(--iu-text-muted);
}
.session-side__tag-input:hover,
.session-side__tag-input:focus {
  background: var(--iu-surface-sunken);
}
.session-side__tag-input:focus {
  width: 14ch;
  outline: 1px solid var(--iu-border);
  color: var(--iu-text);
}
.session-side__tag-input:focus-visible {
  outline: var(--iu-focus-ring);
}
</style>

<style>
.session-side__strip {
  flex: 0 0 100%;
  margin-top: 4px;
}
details[open] > .session-side__summary .session-side__strip {
  display: none;
}
</style>
