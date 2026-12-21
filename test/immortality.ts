import { assert, fakeClock, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

test('an entry with ttl Infinity does not expire', () => {
  const clock = fakeClock({ now: 1 })

  const c = new TTLCache({ ttl: Infinity })
  c.set(1, 1, { ttl: Infinity })
  assert.equal(c.getRemainingTTL(1), Infinity)
  c.set(2, 2, { ttl: 100 })
  assert.equal(c.getRemainingTTL(2), 100)
  assert.deepEqual(
    [...c],
    [
      [2, 2],
      [1, 1],
    ],
  )
  assert.equal(c.ttl, Infinity)
  assert.equal(c.max, Infinity)

  clock.tickSync(200)
  assert.deepEqual([...c], [[1, 1]])
  assert.equal(c.getRemainingTTL(1), Infinity)
  assert.equal(c.getRemainingTTL(2), 0)

  c.set(1, 2, { ttl: 100 })
  assert.deepEqual([...c], [[1, 2]])
  assert.equal(c.getRemainingTTL(1), 100)
  clock.tickSync(101)
  assert.deepEqual([...c], [])
})
