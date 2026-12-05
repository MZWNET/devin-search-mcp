import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fail } from '../errors.ts'

function safeClose(handle: number | undefined): void {
  if (handle === undefined) return
  try {
    fs.closeSync(handle)
  } catch {}
}

function safeRemove(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true })
  } catch {}
}

function syncParentDir(filePath: string): void {
  if (process.platform === 'win32') return
  try {
    const dirHandle = fs.openSync(path.dirname(filePath), fs.constants.O_RDONLY)
    try {
      fs.fsyncSync(dirHandle)
    } finally {
      safeClose(dirHandle)
    }
  } catch {}
}

export function writePrivateFileAtomic(filePath: string, content: string): void {
  let dest: fs.Stats | undefined
  try {
    dest = fs.lstatSync(filePath)
  } catch {
    // Absent target is expected on first write
  }
  if (dest !== undefined && (dest.isSymbolicLink() || !dest.isFile())) {
    fail('storage', `Unsafe credential path: ${filePath}`)
  }
  const temp = `${filePath}.${crypto.randomBytes(8).toString('hex')}.tmp`
  let handle: number | undefined
  try {
    const flags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0)
    handle = fs.openSync(temp, flags, 0o600)
    fs.writeFileSync(handle, content)
    fs.fsyncSync(handle)
  } catch (error) {
    safeClose(handle)
    safeRemove(temp)
    throw error
  }
  safeClose(handle)
  try {
    fs.renameSync(temp, filePath)
  } catch (error) {
    safeRemove(temp)
    throw error
  }
  try {
    fs.chmodSync(filePath, 0o600)
  } catch {}
  syncParentDir(filePath)
}
