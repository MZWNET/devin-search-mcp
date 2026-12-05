import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fail } from '../errors.ts'
import { checkAborted, sleepWithSignal } from './abort.ts'
import { nonEmpty } from './text.ts'

const staleLockMs = 120_000

function lockFilePath(env: NodeJS.ProcessEnv): string {
  const scope = nonEmpty(env.HOME) ?? os.homedir()
  const hash = crypto.createHash('sha256').update(scope).digest('hex').slice(0, 12)
  const baseTmp = nonEmpty(env.TMPDIR) ?? os.tmpdir()
  const dir = path.join(baseTmp, `devin-search-mcp-${hash}`)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return path.join(dir, 'remote.lock')
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function tryClearStaleLock(lockPath: string): void {
  try {
    const stat = fs.statSync(lockPath)
    if (Date.now() - stat.mtimeMs > staleLockMs) {
      fs.rmSync(lockPath, { force: true })
      return
    }
    const content = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: unknown }
    if (typeof content.pid === 'number' && !isProcessAlive(content.pid)) {
      fs.rmSync(lockPath, { force: true })
    }
  } catch {}
}

export async function withRemoteSearchLock<T>(
  env: NodeJS.ProcessEnv,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (env.DEVIN_DISABLE_LOCK === '1') return fn()
  const lockPath = lockFilePath(env)
  const timeoutMs = Number.parseInt(env.DEVIN_LOCK_TIMEOUT_MS ?? '', 10) || 90_000
  const deadlineAt = Date.now() + timeoutMs

  let acquired = false
  while (!acquired) {
    checkAborted(signal)
    try {
      const fd = fs.openSync(lockPath, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600)
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: Date.now() }))
      } finally {
        fs.closeSync(fd)
      }
      acquired = true
    } catch {
      tryClearStaleLock(lockPath)
      if (Date.now() >= deadlineAt) fail('busy', 'Timed out waiting for another devin_code_search session to finish.')
      await sleepWithSignal(120, signal)
    }
  }

  try {
    return await fn()
  } finally {
    try {
      fs.rmSync(lockPath, { force: true })
    } catch {}
  }
}
