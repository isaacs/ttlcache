import { assert, fakeClock, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

test('an entry with ttl Infinity does not expire', () => {
  const clock = fakeClock({ now: 1 })
  const start = Math.floor(performance.now())

  const c = new TTLCache({ ttl: Infinity })
  c.set(1, 1, { ttl: Infinity })
  assert.equal(c.getRemainingTTL(1), Infinity)
  c.set(2, 2, { ttl: 100 })
  assert.equal(c.getRemainingTTL(2), 100)

  assert.match(c, {
    expirations: { [start + 100]: [2] },
    data: new Map([
      [1, 1],
      [2, 2],
    ]),
    expirationMap: new Map([
      [1, Infinity],
      [2, start + 100],
    ]),
    ttl: Infinity,
    max: Infinity,
    updateAgeOnGet: false,
    noUpdateTTL: false,
  })

  clock.tickSync(200)
  assert.match(c, {
    expirations: {},
    data: new Map([[1, 1]]),
    expirationMap: new Map([[1, Infinity]]),
    ttl: Infinity,
    max: Infinity,
    updateAgeOnGet: false,
    noUpdateTTL: false,
  })

  c.set(1, 2, { ttl: 100 })
  assert.match(c, {
    expirations: { [start + 300]: [1] },
    data: new Map([[1, 2]]),
    expirationMap: new Map([[1, start + 300]]),
    ttl: Infinity,
    max: Infinity,
    updateAgeOnGet: false,
    noUpdateTTL: false,
  })
})
