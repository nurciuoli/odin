// Friendly types for background tasks. A task only records `kind` (agent | command), a free-text label and a few
// ids, so the type is derived: agents are subagents; commands are split by what the command line says it is.
import type { TaskActivity } from '@odin/shared/harness'
import type { TreeNode } from './taskTree'

export type TaskCategory = 'shell' | 'agent' | 'job' | 'notebook' | 'other'

export const TASK_CATEGORY_LABEL: Record<TaskCategory, string> = {
  shell: 'Shell command',
  agent: 'Agent',
  job: 'Background job',
  notebook: 'Notebook',
  other: 'Other',
}
/** Display order of the groups. */
export const TASK_CATEGORY_ORDER: TaskCategory[] = ['agent', 'shell', 'job', 'notebook', 'other']

const NOTEBOOK = /\b(?:jupyter|ipykernel|nbconvert|papermill|marimo)\b|\.ipynb\b/i
// Long-lived by the look of the command: detached, watching, serving or sleeping.
const JOB = /\bnohup\b|&\s*$|\s--watch\b|\b(?:dev|serve|watch)\b|\btail\s+-f\b|\bsleep\s+\d/i

export function taskCategory(task: Pick<TaskActivity, 'kind' | 'label'>): TaskCategory {
  if (task.kind === 'agent') return 'agent'
  const label = task.label.trim()
  if (!label) return 'other'
  if (NOTEBOOK.test(label)) return 'notebook'
  if (JOB.test(label)) return 'job'
  return 'shell'
}

/** The label without a leading "Running ", whitespace collapsed: what the row shows after its type. */
export function taskDetail(label: string): string {
  return label
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^running\s+/i, '')
}

export interface TaskGroup {
  category: TaskCategory
  label: string
  nodes: TreeNode[]
}

/** Groups in a fixed order, empty ones left out; rows keep the order they came in. */
export function groupTasks(nodes: TreeNode[]): TaskGroup[] {
  return TASK_CATEGORY_ORDER.map(category => ({
    category,
    label: TASK_CATEGORY_LABEL[category],
    nodes: nodes.filter(n => n.category === category),
  })).filter(g => g.nodes.length)
}
