import type { WorkspaceSandbox } from '../workspace.ts'
import { buildHotspotAnchors } from './hotspots.ts'
import { extractQueryTerms } from './query-terms.ts'
import { renderAdaptiveTree } from './tree.ts'

export interface RepoMapResult {
  tree: string
  anchors: string
  depth: number
  sizeBytes: number
  fellBack: boolean
}

export function buildRepoMap(
  sandbox: WorkspaceSandbox,
  query: string,
  requestedDepth: number,
  rgPath?: string,
): RepoMapResult {
  const { tree, depth, sizeBytes, fellBack } = renderAdaptiveTree(sandbox, requestedDepth)
  const anchors = buildHotspotAnchors(sandbox, extractQueryTerms(query), rgPath)
  return { tree, anchors, depth, sizeBytes, fellBack }
}
