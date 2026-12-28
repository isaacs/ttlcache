import { assert, fakeClock, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

test('clear removes immortal entries from iteration', () => {
  const disposals: unknown[][] = []
  const c = new TTLCache<string, number>({
    ttl: Infinity,
    dispose: (value, key, reason) => {
      disposals.push([value, key, reason])
    },
  })
  c.set('a', 1)
  c.clear()
  assert.deepEqual([...c], [])
  c.clear()
  assert.deepEqual(disposals, [[1, 'a', 'delete']])
})

test('setTTL for a missing key does not create an entry', () => {
  const clock = fakeClock({ now: 1 })
  const disposals: unknown[][] = []
  const c = new TTLCache<string, number>({
    ttl: 10,
    dispose: (value, key, reason) => {
      disposals.push([value, key, reason])
    },
  })
  c.setTTL('missing')
  c.setTTL('missing', Infinity)
  assert.deepEqual([...c], [])
  assert.equal(c.getRemainingTTL('missing'), 0)
  clock.tickSync(11)
  assert.deepEqual(disposals, [])
})

test('a ttl that is not valid throws in setTTL, get, and has', () => {
  fakeClock({ now: 1 })
  const c = new TTLCache<string, number>({ ttl: 10 })
  c.set('a', 1)
  for (const ttl of [0, -1, 1.5, NaN]) {
    assert.throws(() => c.setTTL('a', ttl), TypeError)
    assert.throws(
      () => c.get('a', { updateAgeOnGet: true, ttl }),
      TypeError,
    )
    assert.throws(
      () => c.has('a', { updateAgeOnHas: true, ttl }),
      TypeError,
    )
  }
  assert.equal(c.getRemainingTTL('a'), 10)
})

test('with no default ttl, an age update keeps the expiration', () => {
  const clock = fakeClock({ now: 1 })
  const c = new TTLCache<string, number>({
    updateAgeOnGet: true,
    updateAgeOnHas: true,
  })
  c.set('a', 1, { ttl: 10 })
  clock.tickSync(4)
  assert.equal(c.get('a'), 1)
  assert.equal(c.has('a'), true)
  c.setTTL('a')
  assert.equal(c.getRemainingTTL('a'), 6)
  clock.tickSync(7)
  assert.equal(c.has('a'), false)
})

test('set with noUpdateTTL still updates the ttl of an expired item', () => {
  const clock = fakeClock({ now: 1 })
  const c = new TTLCache<string, number>({ ttl: 10, noUpdateTTL: true })
  c.set('a', 1)
  // stop the automatic purge, so the item is expired but still present,
  // as when set() runs after the expiration but before the timer fires
  c.cancelTimer()
  clock.tickSync(11)
  c.set('a', 2)
  assert.equal(c.get('a'), 2)
  assert.equal(c.getRemainingTTL('a'), 10)
  c.purgeStale()
  assert.equal(c.get('a'), 2)
})
