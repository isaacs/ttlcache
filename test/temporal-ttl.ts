import { assert, fakeClock, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

// Node 22 and 24 do not have the Temporal global. The cache only
// calls total(), so an object with that method stands in for a
// duration there.
const seconds = (n: number): Temporal.Duration =>
  typeof Temporal === 'object'
    ? Temporal.Duration.from({ seconds: n })
    : ({
        total: () => n * 1000,
      } as unknown as Temporal.Duration)

test('ttl in the constructor as a duration', () => {
  const clock = fakeClock({ now: 1 })
  const c = new TTLCache<string, number>({ ttl: seconds(1) })
  assert.equal(c.ttl, 1000)
  c.set('a', 1)
  assert.equal(c.getRemainingTTL('a'), 1000)
  clock.tickSync(1001)
  assert.equal(c.has('a'), false)
})

test('ttl in set, get, has, and setTTL as a duration', () => {
  fakeClock({ now: 1 })
  const c = new TTLCache<string, number>({ ttl: 10 })
  c.set('a', 1, { ttl: seconds(1) })
  assert.equal(c.getRemainingTTL('a'), 1000)
  c.get('a', { updateAgeOnGet: true, ttl: seconds(2) })
  assert.equal(c.getRemainingTTL('a'), 2000)
  c.has('a', { updateAgeOnHas: true, ttl: seconds(3) })
  assert.equal(c.getRemainingTTL('a'), 3000)
  c.setTTL('a', seconds(4))
  assert.equal(c.getRemainingTTL('a'), 4000)
})

test('a duration that is not a positive integer of ms throws', () => {
  assert.throws(() => new TTLCache({ ttl: seconds(0) }), TypeError)
  assert.throws(
    () => new TTLCache({ ttl: 1 }).set(1, 2, { ttl: seconds(0) }),
    TypeError,
  )
})
