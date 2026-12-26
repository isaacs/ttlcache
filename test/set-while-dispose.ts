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

for (const [name, update] of [
  ['set', (c: TTLCache<string, number>) => c.set('b', 3)],
  ['setTTL', (c: TTLCache<string, number>) => c.setTTL('b')],
  [
    'get with updateAgeOnGet',
    (c: TTLCache<string, number>) => c.get('b', { updateAgeOnGet: true }),
  ],
] as const) {
  test(`${name} of the last item in dispose, eviction`, () => {
    const clock = fakeClock({ now: 1 })
    const c = new TTLCache<string, number>({
      max: 1,
      ttl: 50,
      dispose: (_, key) => {
        if (key === 'a') update(c)
      },
    })

    c.set('a', 1, { ttl: 10 })
    c.set('b', 2)
    assert.deepEqual([...c.keys()], ['b'])

    clock.tickSync(100)
    assert.equal(c.size, 0)
    assert.equal(c.delete('b'), false)
  })

  test(`${name} of the last item in dispose, stale`, () => {
    const clock = fakeClock({ now: 1 })
    const c = new TTLCache<string, number>({
      ttl: 50,
      dispose: (_, key) => {
        if (key === 'a') update(c)
      },
    })

    c.set('a', 1, { ttl: 10 })
    c.set('b', 2, { ttl: 20 })
    clock.tickSync(10)
    assert.deepEqual([...c.keys()], ['b'])
    assert.equal(c.getRemainingTTL('b'), 50)

    clock.tickSync(100)
    assert.equal(c.size, 0)
    assert.equal(c.delete('b'), false)
  })
}
