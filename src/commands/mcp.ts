import type { CliModel, Command } from 'clerc'
import { mcp } from '@clerc/plugin-mcp'

declare module '@clerc/plugin-mcp' {
  interface McpFieldMeta {
    readonly required?: boolean
  }
}

const baseMcp = mcp({
  globalFlags: false,
  instructions:
    'Read-only Devin search tools. Use devin_code_search for natural-language semantic codebase exploration (requires projectPath as the target repository absolute path; also supports subPath, treeDepth, maxTurns, maxResults, excludePaths). Use devin_web_search for Devin cloud web search.',
})

function withMcpRequiredFlags(model: CliModel): CliModel {
  const { tree } = model
  return {
    ...model,
    tree: {
      root: tree.root,
      findNode: commandPath => tree.findNode(commandPath),
      listChildren: node => tree.listChildren(node),
      listVisibleChildren: node => tree.listVisibleChildren(node),
      walkCommands: () =>
        tree.walkCommands().map(node => ({
          ...node,
          localFlags: node.localFlags.map(flag =>
            flag.meta?.mcp?.required === true ? { ...flag, required: true } : flag,
          ),
        })),
    },
  }
}

export const mcpCommand: Command = {
  ...baseMcp,
  run: async ctx => {
    await baseMcp.run!({ ...ctx, model: withMcpRequiredFlags(ctx.model) })
  },
}
