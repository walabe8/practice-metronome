export const MIN_BPM = 30
export const MAX_BPM = 300

export const clampBpm = (bpm: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)))

/** BPM from tap timestamps (ms). A pause longer than 2 s starts a new count. */
export function tapTempo(taps: number[]): number | null {
  let start = taps.length - 1
  while (start > 0 && taps[start] - taps[start - 1] <= 2000) start--
  const run = taps.slice(start).slice(-5)
  if (run.length < 2) return null
  return clampBpm((60000 * (run.length - 1)) / (run[run.length - 1] - run[0]))
}

export interface Trainer {
  on: boolean
  step: number
  everyBars: number
  target: number
}

/** Tempo for the next bar, given how many bars have been completed. */
export function trainerBpm(bpm: number, barsDone: number, t: Trainer): number {
  if (!t.on || barsDone === 0 || barsDone % t.everyBars !== 0 || bpm >= t.target) return bpm
  return clampBpm(Math.min(t.target, bpm + t.step))
}
