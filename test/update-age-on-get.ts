import { TTLCache } from '../src/index.ts'
import { assert, fakeClock, test } from 'ubqtest'

test('set after get with updateAgeOnGet disposes one time', () => {
  fakeClock({ now: 1 })

  const disposes: unknown[][] = []

  const cache = new TTLCache<string, number>({
    max: 1000,
    ttl: 1000,
    updateAgeOnGet: true,
    dispose: (value, key, evt) => {
      disposes.push([value, key, evt])
    },
  })

  assert.equal(cache.get('test'), undefined)

  cache.set('test', 1)

  assert.match(cache.data, new Map([['test', 1]]))
  assert.equal(cache.has('test'), true)
  assert.equal(cache.get('test'), 1)
  assert.equal(cache.getRemainingTTL('test'), 1000)
  cache.set('test', 2)
  assert.deepEqual(disposes, [[1, 'test', 'set']])
})
