const forbiddenDirs = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.cache',
  'vendor',
  '.venv',
  'venv',
  'target',
  '.devenv',
  '.direnv',
  '.ssh',
  '.pi',
  '.dsh',
  '__pycache__',
])

const secretExtensions = ['.pem', '.key', '.p12', '.pfx', '.keystore'] as const
const secretKeywords = ['credential', 'secret', 'private_key', 'private-key', 'private.key', 'privatekey'] as const
const secretTokens = new Set(['token', 'id_rsa', 'id_ed25519'])
const tokenSeparators = new Set(['.', '_', '-'])

function splitTokenParts(text: string): string[] {
  const parts: string[] = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (tokenSeparators.has(text[i])) {
      if (i > start) parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  if (start < text.length) parts.push(text.slice(start))
  return parts
}

function isSecretSegment(segment: string): boolean {
  const lower = segment.toLowerCase()
  if (forbiddenDirs.has(lower)) return true
  if (lower === '.env' || lower.startsWith('.env.')) return true
  if (secretExtensions.some(ext => lower.endsWith(ext))) return true
  if (secretKeywords.some(keyword => lower.includes(keyword))) return true
  return splitTokenParts(lower).some(part => secretTokens.has(part))
}

export function isForbiddenPath(rel: string): boolean {
  return rel.replaceAll('\\', '/').split('/').some(isSecretSegment)
}
