import { assert, fakeClock, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

test('eviction', () => {
  const clock = fakeClock({ now: 1 })
  let didReSet = false
  const c = new TTLCache({
    max: 2,
    ttl: 1000,
    noDisposeOnSet: true,
    dispose: (value, key, reason) => {
      assert.equal(reason, 'evict')
      if (!didReSet) {
        assert.equal(key, 'key')
        didReSet = true
        assert.equal(value, 'val')
        c.set('key', 'otherval')
      } else {
        assert.equal(key, 'x')
        assert.equal(value, 'y')
      }
    },
  })

  c.set('key', 'val')
  clock.tickSync(1)
  c.set('x', 'y')
  clock.tickSync(1)
  c.set('a', 'b')

  assert.deepEqual(
    [...c],
    [
      ['a', 'b'],
      ['key', 'otherval'],
    ],
  )
  assert.equal(c.getRemainingTTL('a'), 1000)
  assert.equal(c.getRemainingTTL('key'), 1000)

  c.cancelTimer()
})

test('stale', () => {
  const clock = fakeClock({ now: 1 })
  let didReSet = false
  const c = new TTLCache({
    ttl: 2,
    noDisposeOnSet: true,
    dispose: (value, key, reason) => {
      assert.equal(reason, 'stale')
      if (!didReSet) {
        assert.equal(key, 'key')
        didReSet = true
        assert.equal(value, 'val')
        c.set('key', 'otherval')
      } else {
        assert.equal(key, 'x')
        assert.equal(value, 'y')
      }
    },
  })

  c.set('key', 'val')
  clock.tickSync(1)
  c.set('x', 'y')
  clock.tickSync(1)
  c.set('a', 'b')
  clock.tickSync(1)

  assert.deepEqual(
    [...c],
    [
      ['key', 'otherval'],
      ['a', 'b'],
    ],
  )
  assert.equal(c.getRemainingTTL('a'), 1)
  assert.equal(c.getRemainingTTL('key'), 1)

  c.cancelTimer()
})
