import { trainerBpm, type Trainer } from './tempo.ts'

export type Accent = 'accent' | 'normal' | 'mute'

export interface Settings {
  bpm: number
  accents: Accent[] // one entry per beat in the bar
  subdivision: number
  volume: number
  trainer: Trainer
}

export interface Tick {
  time: number
  beat: number
  bpm: number
  step: number // how many times the speed trainer has raised the tempo so far
}

const LOOKAHEAD = 0.12 // seconds of audio scheduled in advance

/**
 * Clicks are placed on the Web Audio clock. The timer only tops up the queue, and runs
 * in a worker so it is not slowed down when another window covers the browser.
 */
export class Engine {
  private ctx: AudioContext | null = null
  private out: GainNode | null = null
  private worker: Worker | null = null
  private next = 0
  private beat = 0
  private sub = 0
  private bars = 0
  private bpm = 0
  private lastSetBpm = 0
  private queue: Tick[] = []
  private steps = 0
  private settings: () => Settings

  constructor(settings: () => Settings) {
    this.settings = settings
  }

  /** Call straight from a tap or key press: some phones only allow audio to start there. */
  unlock() {
    if (this.ctx) return
    // Lets iPhones play the click with the silent switch on.
    const session = (navigator as { audioSession?: { type: string } }).audioSession
    if (session) session.type = 'playback'
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    void this.ctx.resume()
  }

  async start() {
    this.unlock()
    const ctx = this.ctx!
    this.out = ctx.createGain()
    this.out.connect(ctx.destination)
    await ctx.resume()
    if (this.ctx !== ctx) return // stopped while starting

    this.beat = this.sub = this.bars = 0
    this.bpm = this.lastSetBpm = this.settings().bpm
    this.queue = []
    this.steps = 0
    this.next = ctx.currentTime + 0.06
    const src = 'setInterval(() => postMessage(0), 25)'
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
    this.worker = new Worker(url)
    URL.revokeObjectURL(url)
    this.worker.onmessage = () => this.schedule()
    this.schedule()
  }

  stop() {
    this.worker?.terminate()
    this.worker = null
    void this.ctx?.close()
    this.ctx = null
    this.queue = []
  }

  /** The tempo being scheduled right now, including speed trainer increases. */
  get tempo() {
    return this.bpm
  }

  /** The latest beat that is audible by now, for the on-screen indicator. */
  current(): Tick | null {
    if (!this.ctx) return null
    const now = this.ctx.currentTime - (this.ctx.outputLatency || 0)
    while (this.queue.length > 1 && this.queue[1].time <= now) this.queue.shift()
    return this.queue[0] && this.queue[0].time <= now ? this.queue[0] : null
  }

  private schedule() {
    const ctx = this.ctx
    if (!ctx) return
    const s = this.settings()
    // A manual tempo change overrides whatever the trainer has reached.
    if (s.bpm !== this.lastSetBpm) this.bpm = this.lastSetBpm = s.bpm
    this.out!.gain.value = s.volume
    // After a suspend (phone call, sleep) skip ahead instead of firing a burst.
    if (this.next < ctx.currentTime - 0.1) this.next = ctx.currentTime + 0.05

    while (this.next < ctx.currentTime + LOOKAHEAD) {
      if (this.beat >= s.accents.length) this.beat = 0
      if (this.sub >= s.subdivision) this.sub = 0
      const accent = s.accents[this.beat]
      if (this.sub === 0) {
        this.queue.push({ time: this.next, beat: this.beat, bpm: this.bpm, step: this.steps })
      }
      if (accent !== 'mute') {
        if (this.sub > 0) this.click(this.next, 900, 0.3)
        else if (accent === 'accent') this.click(this.next, 1760, 1)
        else this.click(this.next, 1175, 0.7)
      }
      this.next += 60 / this.bpm / s.subdivision
      if (++this.sub >= s.subdivision) {
        this.sub = 0
        if (++this.beat >= s.accents.length) {
          this.beat = 0
          const bpm = trainerBpm(this.bpm, ++this.bars, s.trainer)
          if (bpm !== this.bpm) this.steps++
          this.bpm = bpm
        }
      }
    }
  }

  private click(time: number, freq: number, level: number) {
    const ctx = this.ctx!
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.value = freq
    env.gain.setValueAtTime(level, time)
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.045)
    osc.connect(env).connect(this.out!)
    osc.start(time)
    osc.stop(time + 0.05)
  }
}
