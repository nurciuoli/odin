<script setup lang="ts">
// Background tasks grouped by type (Agent, Shell command, Background job, Notebook, Other). One line per task: a
// short detail, then its state and how long it has run. The full text, the state and the times are in a hover card
// that also opens on keyboard focus, so nothing is hover-only. Selecting a task opens its preview.
import { computed } from 'vue'
import { IuHoverCard } from '@/components/HoverCard'
import { IuIcon } from '@/components/Icon'
import { IuStatusDot } from '@/components/StatusDot'
import type { Status } from '@/styles/status'
import '@/app/hovercards/hovercards.css'
import { groupTasks } from './taskCategory'
import { spanLabel, type TreeNode } from './taskTree'

const props = defineProps<{ nodes: TreeNode[]; now: number; hidden?: number }>()
const emit = defineEmits<{ select: [id: string] }>()
const NODE_STATUS: Record<TreeNode['state'], Status> = {
  running: 'running',
  done: 'ok',
  failed: 'failed',
  stopped: 'cancelled',
  unknown: 'idle',
}
const groups = computed(() => groupTasks(props.nodes))
</script>

<template>
  <div class="task-groups">
    <p v-if="hidden" class="task-groups__more">{{ hidden }} earlier not shown</p>
    <section
      v-for="g in groups"
      :key="g.category"
      class="task-groups__group"
      :aria-label="`${g.label}, ${g.nodes.length}`"
    >
      <h3 class="task-groups__title">
        <span>{{ g.label }}</span>
        <span class="task-groups__n">{{ g.nodes.length }}</span>
      </h3>
      <ul class="task-groups__list">
        <li v-for="n in g.nodes" :key="n.id" class="task-groups__row" :data-state="n.state">
          <IuHoverCard placement="right-start" :label="`${g.label}: ${n.detail}`" :width="320">
            <button
              type="button"
              class="session-side__open task-groups__name"
              :aria-label="`${g.label}: ${n.detail}, ${n.stateLabel}`"
              @click="emit('select', n.id)"
            >
              {{ n.detail || g.label }}
            </button>
            <template #card>
              <div class="hc">
                <header class="hc__head">
                  <span class="hc__title">{{ g.label }}</span>
                </header>
                <p class="task-groups__full">{{ n.detail }}</p>
                <dl class="hc__props">
                  <div>
                    <dt>Status</dt>
                    <dd>{{ n.stateLabel }}</dd>
                  </div>
                  <div>
                    <dt>{{ n.state === 'running' ? 'Running for' : 'Ran for' }}</dt>
                    <dd class="hc__mono">{{ spanLabel(n, now) }}</dd>
                  </div>
                  <div v-if="n.summary">
                    <dt>Summary</dt>
                    <dd>{{ n.summary }}</dd>
                  </div>
                </dl>
              </div>
            </template>
          </IuHoverCard>
          <span class="task-groups__state">
            <!-- no status word: the dot (or a cross for a failure) and the hover card carry it -->
            <IuIcon
              v-if="n.state === 'failed'"
              name="close"
              :size="14"
              class="task-groups__fail"
              role="img"
              :aria-label="n.stateLabel"
            />
            <IuStatusDot v-else :status="NODE_STATUS[n.state]" :label="n.stateLabel" :size="8" />
            <span class="task-groups__time">{{ spanLabel(n, now) }}</span>
          </span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style>
.task-groups {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 8px 0 0;
}
.task-groups__more {
  margin: 0;
  font-size: var(--iu-font-size-11);
  color: var(--iu-text-muted);
}
.task-groups__title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 4px;
  font-size: var(--iu-font-size-12);
  font-weight: var(--iu-font-weight-medium);
  color: var(--iu-text-2);
}
.task-groups__n {
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-11);
  color: var(--iu-text-muted);
}
.task-groups__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.task-groups__row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 24px;
  font-size: var(--iu-font-size-12);
}
.task-groups__row > .task-groups__name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow-wrap: normal;
  font-family: var(--iu-font-mono);
}
.task-groups__state {
  display: flex;
  flex: none;
  align-items: baseline;
  gap: 6px;
  color: var(--ink, var(--iu-text-muted));
}
.task-groups__state {
  align-items: center;
}
.task-groups__fail {
  color: var(--iu-danger);
}
.task-groups__time {
  min-width: 4ch;
  text-align: right;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-11);
  color: var(--iu-text-muted);
}
.task-groups [data-state='running'] {
  --ink: var(--iu-info);
}
.task-groups [data-state='done'] {
  --ink: var(--iu-positive);
}
.task-groups [data-state='failed'] {
  --ink: var(--iu-danger);
}
.task-groups__full {
  margin: 0;
  font-family: var(--iu-font-mono);
  font-size: var(--iu-font-size-12);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  max-height: 160px;
  overflow: auto;
}
</style>
