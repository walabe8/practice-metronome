import { useEffect, useRef, useState } from 'react'
import { Minus, Play, Plus, Square } from 'lucide-react'
import { Engine, type Accent, type Settings } from './engine.ts'
import { clampBpm, tapTempo, tempoName, MAX_BPM, MIN_BPM } from './tempo.ts'

const SIGNATURES: Record<string, number> = { '2/4': 2, '3/4': 3, '4/4': 4, '5/4': 5, '6/8': 6, '7/8': 7 }
const SUBDIVISIONS = [
  { value: 1, label: 'Beat' },
  { value: 2, label: '8ths' },
  { value: 3, label: 'Triplets' },
  { value: 4, label: '16ths' },
]
const NEXT_ACCENT: Record<Accent, Accent> = { accent: 'normal', normal: 'mute', mute: 'accent' }
const KEY = 'metronome-settings'

type Saved = Settings & { signature: string }

const accentsFor = (signature: string): Accent[] =>
  Array.from({ length: SIGNATURES[signature] }, (_, i) => (i === 0 ? 'accent' : 'normal'))

const DEFAULTS: Saved = {
  bpm: 90,
  signature: '4/4',
  accents: accentsFor('4/4'),
  subdivision: 1,
  volume: 0.8,
  trainer: { on: false, step: 5, everyBars: 4, target: 140 },
}

function load(): Saved {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

/** Number input that only clamps once you leave it, so typing "120" works. */
function NumberField(props: { label: string; value: number; min: number; max: number; onChange: (n: number) => void; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const n = Number(draft)
    if (draft && Number.isFinite(n)) props.onChange(Math.min(props.max, Math.max(props.min, Math.round(n))))
    setDraft(null)
  }
  return (
    <input
      className={props.className}
      aria-label={props.label}
      inputMode="numeric"
      maxLength={3}
      value={draft ?? props.value}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

export default function App() {
  const [settings, setSettings] = useState(load)
  const [playing, setPlaying] = useState(false)
  const [beat, setBeat] = useState(-1)
  const latest = useRef(settings)
  latest.current = settings
  const engine = useRef<Engine>(null)
  engine.current ??= new Engine(() => latest.current)
  const taps = useRef<number[]>([])
  const pulse = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; bpm: number; moved: boolean } | null>(null)

  const set = (patch: Partial<Saved>) => setSettings((s) => ({ ...s, ...patch }))
  const setBpm = (bpm: number) => set({ bpm: clampBpm(bpm) })
  const nudge = (by: number) => setSettings((s) => ({ ...s, bpm: clampBpm(s.bpm + by) }))
  const setTrainer = (patch: Partial<Settings['trainer']>) =>
    setSettings((s) => ({ ...s, trainer: { ...s.trainer, ...patch } }))

  const playingNow = useRef(false)
  playingNow.current = playing
  const toggle = () => {
    if (!playingNow.current) engine.current!.unlock()
    setPlaying(!playingNow.current)
  }
  const tap = () => {
    taps.current = [...taps.current.slice(-5), performance.now()]
    const bpm = tapTempo(taps.current)
    if (bpm) setBpm(bpm)
  }

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings))
    } catch {
      /* private browsing: settings just aren't remembered */
    }
  }, [settings])

  useEffect(() => {
    if (!playing) return
    const eng = engine.current!
    void eng.start()
    let frame = 0
    let applied = 0
    const draw = () => {
      const tick = eng.current()
      if (tick) {
        setBeat(tick.beat)
        // Show the tempo the speed trainer has reached, once per step.
        if (tick.step !== applied) {
          applied = tick.step
          const bpm = eng.tempo // never an older value, which would slow the engine down
          setSettings((s) => ({ ...s, bpm }))
        }
      }
      frame = requestAnimationFrame(draw)
    }
    draw()

    // Keep the phone screen on while practising (needs https or localhost).
    let lock: WakeLockSentinel | null = null
    let done = false
    const keepAwake = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const l = (await navigator.wakeLock?.request('screen')) ?? null
        if (done) void l?.release()
        else lock = l
      } catch {
        /* low battery or unsupported */
      }
    }
    void keepAwake()
    document.addEventListener('visibilitychange', keepAwake)

    return () => {
      done = true
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', keepAwake)
      void lock?.release()
      eng.stop()
      setBeat(-1)
    }
  }, [playing])

  // A ring that breathes out from the stage on every audible beat.
  useEffect(() => {
    const accent = latest.current.accents[beat]
    if (!accent || accent === 'mute' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const strong = accent === 'accent'
    pulse.current?.animate(
      [{ opacity: strong ? 0.9 : 0.35, transform: 'scale(1)' }, { opacity: 0, transform: `scale(${strong ? 1.035 : 1.018})` }],
      { duration: Math.min(450, 60000 / latest.current.bpm), easing: 'cubic-bezier(.22,1,.36,1)' },
    )
  }, [beat])

  // Drag the big number up or down to change tempo; a plain tap still lets you type.
  const dragStart = (e: React.PointerEvent<HTMLElement>) => {
    // Stop the input taking focus and selecting its text, which would hijack the drag.
    const input = e.currentTarget.querySelector('input')!
    if (document.activeElement === input) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { y: e.clientY, bpm: latest.current.bpm, moved: false }
  }
  const dragMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    if (e.buttons === 0) {
      drag.current = null
      return
    }
    const dy = d.y - e.clientY
    if (!d.moved && Math.abs(dy) < 6) return
    if (!d.moved) {
      d.moved = true
    }
    setBpm(d.bpm + dy / 3)
  }
  const dragEnd = (e: React.PointerEvent<HTMLElement>) => {
    const input = e.currentTarget.querySelector('input')!
    if (drag.current?.moved) input.blur()
    else if (drag.current && e.type === 'pointerup') {
      input.focus()
      input.select()
    }
    drag.current = null
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const step = e.shiftKey ? 10 : 1
      if (e.code === 'Space') toggle()
      else if (e.code === 'ArrowUp' || e.code === 'ArrowRight') nudge(step)
      else if (e.code === 'ArrowDown' || e.code === 'ArrowLeft') nudge(-step)
      else if (e.code === 'KeyT') tap()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const { bpm, signature, accents, subdivision, volume, trainer } = settings

  return (
    <main>
      <section className={`card stage${playing ? ' playing' : ''}`}>
        <div className="pulse" ref={pulse} aria-hidden="true" />
        <div className="beats">
          {accents.map((a, i) => (
            <button
              key={i}
              className={`beat ${a}${i === beat ? ' on' : ''}`}
              aria-label={`Beat ${i + 1}: ${a}. Tap to change`}
              onClick={() => set({ accents: accents.map((x, j) => (j === i ? NEXT_ACCENT[x] : x)) })}
            >
              <span />
            </button>
          ))}
        </div>

        <div className="tempo">
          <button className="round" aria-label="Slower" onClick={() => nudge(-1)}><Minus /></button>
          <label className="dial" onClick={(e) => e.preventDefault()} onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={dragEnd}>
            <NumberField className="bpm" label="Tempo in BPM" value={bpm} min={MIN_BPM} max={MAX_BPM} onChange={setBpm} />
            <small>BPM · <em key={tempoName(bpm)}>{tempoName(bpm)}</em></small>
          </label>
          <button className="round" aria-label="Faster" onClick={() => nudge(1)}><Plus /></button>
        </div>

        <input type="range" aria-label="Tempo slider" min={MIN_BPM} max={MAX_BPM} value={bpm} onChange={(e) => setBpm(+e.target.value)} />

        <div className="transport">
          <button className="primary" onClick={(e) => { toggle(); e.currentTarget.blur() }}>
            {playing ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
            {playing ? 'Stop' : 'Start'}
          </button>
          <button className="secondary" onPointerDown={tap} onClick={(e) => e.detail === 0 && tap()}>Tap tempo</button>
        </div>
      </section>

      <div className="side">
      <section className="card">
        <div className="row">
          <span>Time signature</span>
          <select aria-label="Time signature" value={signature} onChange={(e) => set({ signature: e.target.value, accents: accentsFor(e.target.value) })}>
            {Object.keys(SIGNATURES).map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div className="segmented" role="group" aria-label="Subdivision">
          <i aria-hidden="true" style={{ translate: `calc(${SUBDIVISIONS.findIndex((s) => s.value === subdivision)} * (100% + 4px))` }} />
          {SUBDIVISIONS.map((s) => (
            <button key={s.value} aria-pressed={s.value === subdivision} onClick={() => set({ subdivision: s.value })}>{s.label}</button>
          ))}
        </div>
        <label className="row">
          <span>Volume</span>
          <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => set({ volume: +e.target.value })} />
        </label>
      </section>

      <section className="card">
        <label className="row">
          <span>Speed trainer</span>
          <input type="checkbox" role="switch" checked={trainer.on} onChange={(e) => setTrainer({ on: e.target.checked })} />
        </label>
        <div className={`reveal${trainer.on ? ' open' : ''}`} inert={!trainer.on}>
          <div>
          <div className="trainer">
            <label>
              <span>Add (BPM)</span>
              <NumberField label="BPM to add" value={trainer.step} min={1} max={50} onChange={(step) => setTrainer({ step })} />
            </label>
            <label>
              <span>Every (bars)</span>
              <NumberField label="Bars between steps" value={trainer.everyBars} min={1} max={64} onChange={(everyBars) => setTrainer({ everyBars })} />
            </label>
            <label>
              <span>Up to (BPM)</span>
              <NumberField label="Target BPM" value={trainer.target} min={MIN_BPM} max={MAX_BPM} onChange={(target) => setTrainer({ target })} />
            </label>
          </div>
          {trainer.target <= bpm && <p className="note">Target is not above the current tempo, so nothing will speed up.</p>}
          </div>
        </div>
      </section>
      </div>

      <p className="hint">Space start/stop · arrows tempo (Shift ±10) · T tap</p>
    </main>
  )
}
