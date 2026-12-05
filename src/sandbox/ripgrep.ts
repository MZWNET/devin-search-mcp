import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export function resolveRipgrepBinary(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const override = env.DEVIN_RG_PATH?.trim()
  if (override !== undefined && override.length > 0) return override
  const pathEnv = env.PATH ?? ''
  const binaryName = process.platform === 'win32' ? 'rg.exe' : 'rg'
  for (const dir of pathEnv.split(path.delimiter)) {
    if (dir.length === 0) continue
    const candidate = path.join(dir, binaryName)
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {}
  }
  return undefined
}
