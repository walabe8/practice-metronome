import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampBpm, tapTempo, tempoName, trainerBpm } from './tempo.ts'

test('clamps to the supported range', () => {
  assert.equal(clampBpm(1), 30)
  assert.equal(clampBpm(999), 300)
})

test('tap tempo averages recent taps and restarts after a pause', () => {
  assert.equal(tapTempo([0]), null)
  assert.equal(tapTempo([0, 500, 1000]), 120)
  assert.equal(tapTempo([0, 500, 5000]), null)
  assert.equal(tapTempo([0, 500, 5000, 6000]), 60)
})

test('speed trainer steps every N bars and stops at the target', () => {
  const t = { on: true, step: 5, everyBars: 4, target: 108 }
  assert.equal(trainerBpm(100, 3, t), 100)
  assert.equal(trainerBpm(100, 4, t), 105)
  assert.equal(trainerBpm(105, 8, t), 108)
  assert.equal(trainerBpm(108, 12, t), 108)
  assert.equal(trainerBpm(100, 4, { ...t, on: false }), 100)
})

test('names the tempo', () => {
  assert.equal(tempoName(90), 'Andante')
  assert.equal(tempoName(120), 'Allegro')
  assert.equal(tempoName(300), 'Prestissimo')
})
