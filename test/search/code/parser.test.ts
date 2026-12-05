import { describe, expect, it } from 'vitest'
import { parseStructuredAnswer, parseXmlAnswer } from '../../../src/search/code/parser/answer.ts'
import { parseToolCallFromText } from '../../../src/search/code/parser/tool-call.ts'

describe('tool call and answer parsers', () => {
  it('repairs collapsed start_350 fields, unquoted keys, and salvages truncated commands', () => {
    const collapsed =
      '[TOOL_CALLS]restricted_exec[ARGS]{command1: {type: "readfile", file: "/codebase/a.ts", "start_10, "end_40,},}'
    const parsed = parseToolCallFromText(collapsed)
    expect(parsed.kind).toBe('call')
    if (parsed.kind === 'call') {
      expect(parsed.name).toBe('restricted_exec')
      expect(parsed.args.command1).toEqual({
        type: 'readfile',
        file: '/codebase/a.ts',
        start_line: 10,
        end_line: 40,
      })
    }

    const truncated =
      '[TOOL_CALLS]restricted_exec{"command1":{"type":"rg","pattern":"auth","path":"/codebase"},"command2":{"type":"readfile","file":"/codebase/broken'
    const salvaged = parseToolCallFromText(truncated)
    expect(salvaged.kind).toBe('call')
    if (salvaged.kind === 'call') {
      expect(salvaged.args).toEqual({
        command1: { type: 'rg', pattern: 'auth', path: '/codebase' },
      })
    }
  })

  it('parses answer XML tool calls, bare prose-wrapped XML, single-line ranges, and structured files', () => {
    const toolCall = parseToolCallFromText(
      '[TOOL_CALLS]answer[ARGS]{"answer":"<ANSWER><file path=\\"/codebase/src/auth.ts\\"><range>1-12</range><range>42</range></file></ANSWER>"}',
    )
    expect(toolCall.kind).toBe('call')
    if (toolCall.kind === 'call') {
      expect(toolCall.name).toBe('answer')
      expect(parseStructuredAnswer(toolCall.args)).toEqual([
        { path: '/codebase/src/auth.ts', start: 1, end: 12 },
        { path: '/codebase/src/auth.ts', start: 42, end: 42 },
      ])
    }

    const withProse = parseXmlAnswer(
      'Here are the relevant matches:\n<ANSWER><file path="/codebase/src/a.ts"><range> 10 - 20 </range></file></ANSWER>\nDone.',
    )
    expect(withProse).toEqual([{ path: '/codebase/src/a.ts', start: 10, end: 20 }])

    expect(parseXmlAnswer('<ANSWER></ANSWER>')).toEqual([])

    const structured = parseStructuredAnswer({
      files: [{ path: '/codebase/src/auth.ts', ranges: [{ start_line: 5, end_line: 20 }] }],
    })
    expect(structured).toEqual([{ path: '/codebase/src/auth.ts', start: 5, end: 20 }])
  })
})
