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
