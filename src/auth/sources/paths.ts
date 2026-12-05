import path from 'node:path'
import { nonEmpty } from '../../shared/text.ts'

const appNames = ['Devin', 'Windsurf'] as const

export function getCliCredentialCandidates(platformName: NodeJS.Platform, homeDir: string): string[] {
  // Devin CLI writes credentials.toml on both macOS and Linux
  if (platformName === 'win32') return []
  return [path.posix.join(homeDir, '.local', 'share', 'devin', 'credentials.toml')]
}

export function getDesktopDbCandidates(
  platformName: NodeJS.Platform,
  homeDir: string,
  env: NodeJS.ProcessEnv,
): string[] {
  const platformPath = platformName === 'win32' ? path.win32 : path.posix
  const dirs = platformName === 'linux' ? ['Devin', 'devin', 'Windsurf', 'windsurf'] : [...appNames]
  if (platformName === 'darwin') {
    return dirs.map(name =>
      platformPath.join(homeDir, 'Library', 'Application Support', name, 'User', 'globalStorage', 'state.vscdb'),
    )
  }
  if (platformName === 'win32') {
    const appData = nonEmpty(env.APPDATA)
    if (appData === undefined) return []
    return dirs.map(name => platformPath.join(appData, name, 'User', 'globalStorage', 'state.vscdb'))
  }
  const configHome = nonEmpty(env.XDG_CONFIG_HOME) ?? platformPath.join(homeDir, '.config')
  return dirs.map(name => platformPath.join(configHome, name, 'User', 'globalStorage', 'state.vscdb'))
}
