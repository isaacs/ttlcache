import { assert, fakeClock, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

test('a ttl longer than the setTimeout limit', () => {
  const clock = fakeClock({ now: 1 })

  const cache = new TTLCache<string, number>({
    max: 10,
    // 30 days
    ttl: 1000 * 60 * 60 * 24 * 30,
  })

  cache.set('a', 1)
  cache.set('b', 2, {
    // 2 months, for some reason
    ttl: 1000 * 60 * 60 * 24 * 30 * 2,
  })

  assert.deepEqual([...cache.keys()], ['a', 'b'])
  clock.tickSync(2 ** 31 - 1)
  assert.deepEqual([...cache.keys()], ['a', 'b'])
  clock.tickSync(1000)
  assert.deepEqual([...cache.keys()], ['a', 'b'])
  clock.tickSync(cache.getRemainingTTL('a') + 1)
  assert.deepEqual([...cache.keys()], ['b'])
})

test('expirations past 2**32 ms stay in order', () => {
  const clock = fakeClock({ now: 1 })
  const day = 1000 * 60 * 60 * 24
  const cache = new TTLCache<string, number>()
  cache.set('long', 1, { ttl: 100 * day })
  cache.set('short', 2, { ttl: 60 * day })
  cache.set('mid', 3, { ttl: 80 * day })
  assert.deepEqual([...cache.keys()], ['short', 'mid', 'long'])
  for (let i = 0; i < 61; i++) clock.tickSync(day)
  assert.deepEqual([...cache.keys()], ['mid', 'long'])
  for (let i = 0; i < 20; i++) clock.tickSync(day)
  assert.deepEqual([...cache.keys()], ['long'])
})

test('max evicts the soonest expiration past 2**32 ms', () => {
  fakeClock({ now: 1 })
  const day = 1000 * 60 * 60 * 24
  const cache = new TTLCache<string, number>({ max: 2 })
  cache.set('long', 1, { ttl: 100 * day })
  cache.set('short', 2, { ttl: 60 * day })
  cache.set('mid', 3, { ttl: 80 * day })
  assert.deepEqual([...cache.keys()], ['mid', 'long'])
  cache.cancelTimer()
})
