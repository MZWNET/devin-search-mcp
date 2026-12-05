import type { WorkspaceSandbox } from '../workspace.ts'
import { Buffer } from 'node:buffer'

const maxTreeBytes = 24 * 1024
const maxEntriesPerDir = 180

function renderDirTree(sandbox: WorkspaceSandbox, maxDepth: number): string {
  const lines = ['/codebase']

  const walk = (scopedRel: string, depth: number, prefix: string): void => {
    if (depth >= maxDepth) return
    const { dirs, files } = sandbox.childrenOf(scopedRel)
    const combined: Array<{ name: string; isDir: boolean }> = [
      ...dirs.map(name => ({ name, isDir: true })),
      ...files.map(name => ({ name, isDir: false })),
    ].slice(0, maxEntriesPerDir)

    for (let i = 0; i < combined.length; i++) {
      const item = combined[i]
      const isLast = i === combined.length - 1
      const connector = isLast ? '└── ' : '├── '
      const childPrefix = isLast ? '    ' : '│   '
      lines.push(`${prefix}${connector}${item.isDir ? `${item.name}/` : item.name}`)
      if (item.isDir) {
        const nextRel = scopedRel.length > 0 ? `${scopedRel}/${item.name}` : item.name
        walk(nextRel, depth + 1, `${prefix}${childPrefix}`)
      }
    }
  }

  walk('', 0, '')
  return lines.join('\n')
}

export function renderAdaptiveTree(
  sandbox: WorkspaceSandbox,
  requestedDepth: number,
): { tree: string; depth: number; sizeBytes: number; fellBack: boolean } {
  let depth = Math.max(1, Math.min(6, requestedDepth))
  let tree = renderDirTree(sandbox, depth)
  let sizeBytes = Buffer.byteLength(tree, 'utf8')
  let fellBack = false

  while (sizeBytes > maxTreeBytes && depth > 1) {
    depth -= 1
    fellBack = true
    tree = renderDirTree(sandbox, depth)
    sizeBytes = Buffer.byteLength(tree, 'utf8')
  }

  return { tree, depth, sizeBytes, fellBack }
}
