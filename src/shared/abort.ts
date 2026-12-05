import { DevinError, fail } from '../errors.ts'

export function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) fail('cancelled', 'Devin operation cancelled or timed out.')
}

export function withDeadline(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
}

export async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  checkAborted(signal)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort(): void {
      clearTimeout(timer)
      reject(new DevinError('cancelled', 'Devin operation cancelled or timed out.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
