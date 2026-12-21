import { TTLCache } from '../src/index.ts'
import { assert, test } from 'ubqtest'

test('iteration puts entries with ttl Infinity last', () => {
  const cache = new TTLCache({ max: 10, ttl: 1000 })
  cache.set(1, 11, { ttl: Infinity })
  assert.equal(cache.has(1), true)
  assert.deepEqual([...cache.keys()], [1])
  assert.deepEqual([...cache.entries()], [[1, 11]])
  assert.deepEqual([...cache.values()], [11])

  cache.set(2, 22, { ttl: 1000 })
  assert.equal(cache.has(2), true)
  assert.deepEqual([...cache.keys()], [2, 1])
  assert.deepEqual(
    [...cache.entries()],
    [
      [2, 22],
      [1, 11],
    ],
  )
  assert.deepEqual([...cache.values()], [22, 11])
})
