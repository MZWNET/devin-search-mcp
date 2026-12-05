import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fail } from '../../errors.ts'
import { nonEmpty } from '../../shared/text.ts'
import { extractTokenFromJson } from './json.ts'
import { extractTokenFromSqlite } from './sqlite.ts'
import { extractTokenFromToml } from './toml.ts'

const maxTokenFileBytes = 64 * 1024 * 1024

export function readExplicitTokenFile(filePath: string): { rawToken: string; resolvedPath: string } {
  const resolved = path.resolve(filePath.startsWith('~/') ? path.join(os.homedir(), filePath.slice(2)) : filePath)
  let stat: fs.Stats
  try {
    stat = fs.statSync(resolved)
  } catch (error) {
    fail(
      'auth',
      `Failed to access DEVIN_TOKEN_FILE (${resolved}): ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!stat.isFile() || stat.size > maxTokenFileBytes) {
    fail('auth', `DEVIN_TOKEN_FILE (${resolved}) is not a readable regular file.`)
  }

  const lower = resolved.toLowerCase()
  let rawToken: string | undefined
  try {
    if (lower.endsWith('.vscdb') || lower.endsWith('.sqlite') || lower.endsWith('.db')) {
      rawToken = extractTokenFromSqlite(resolved)
    } else if (lower.endsWith('.toml')) {
      rawToken = extractTokenFromToml(fs.readFileSync(resolved, 'utf8'))
    } else if (lower.endsWith('.json')) {
      rawToken = extractTokenFromJson(fs.readFileSync(resolved, 'utf8'))
    } else {
      rawToken = nonEmpty(fs.readFileSync(resolved, 'utf8'))
    }
  } catch (error) {
    fail(
      'auth',
      `Failed to parse DEVIN_TOKEN_FILE (${resolved}): ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  if (rawToken === undefined) fail('auth', `No Devin token found in DEVIN_TOKEN_FILE (${resolved}).`)
  return { rawToken, resolvedPath: resolved }
}
