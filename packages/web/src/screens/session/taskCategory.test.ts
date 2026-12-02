import { describe, expect, it } from 'vitest'
import { groupTasks, taskCategory, taskDetail } from './taskCategory'
import type { TreeNode } from './taskTree'

describe('taskCategory', () => {
  it('maps agents and commands to friendly types', () => {
    expect(taskCategory({ kind: 'agent', label: 'Find focus handling' })).toBe('agent')
    expect(taskCategory({ kind: 'command', label: 'cd C:/repo && yarn test' })).toBe('shell')
    expect(taskCategory({ kind: 'command', label: 'npm run dev' })).toBe('job')
    expect(taskCategory({ kind: 'command', label: 'nohup ./worker &' })).toBe('job')
    expect(taskCategory({ kind: 'command', label: 'jupyter nbconvert a.ipynb' })).toBe('notebook')
    expect(taskCategory({ kind: 'command', label: '  ' })).toBe('other')
  })
  it('drops a leading "Running" and collapses whitespace', () => {
    expect(taskDetail('Running  cd   C:/x')).toBe('cd C:/x')
  })
  it('groups in a fixed order and skips empty groups', () => {
    const node = (id: string, category: TreeNode['category']) => ({ id, category }) as TreeNode
    const groups = groupTasks([node('a', 'shell'), node('b', 'agent'), node('c', 'shell')])
    expect(groups.map(g => [g.label, g.nodes.length])).toEqual([
      ['Agent', 1],
      ['Shell command', 2],
    ])
  })
})
