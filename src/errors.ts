export type DevinErrorCode =
  | 'auth'
  | 'rateLimit'
  | 'payloadTooLarge'
  | 'network'
  | 'protocol'
  | 'bounds'
  | 'path'
  | 'busy'
  | 'cancelled'
  | 'storage'

export const rateLimitMessage =
  'Devin is throttling requests right now (rate limit, usage quota, or upstream capacity). Wait a moment and retry.'

export class DevinError extends Error {
  readonly code: DevinErrorCode

  constructor(code: DevinErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DevinError'
    this.code = code
  }
}

export function fail(code: DevinErrorCode, message: string): never {
  throw new DevinError(code, message)
}

export function isRateLimitStatus(status: number): boolean {
  return status === 429 || status === 503
}
