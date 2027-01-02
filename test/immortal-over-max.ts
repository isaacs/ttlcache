import { assert, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

test('set past max evicts the oldest immortal entry', () => {
  const disposals: unknown[][] = []
  const c = new TTLCache<string, number>({
    max: 2,
    ttl: Infinity,
    dispose: (value, key, reason) => {
      disposals.push([value, key, reason])
    },
  })
  c.set('a', 1)
  c.set('b', 2)
  c.set('c', 3)
  assert.deepEqual(
    [...c],
    [
      ['b', 2],
      ['c', 3],
    ],
  )
  assert.deepEqual(disposals, [[1, 'a', 'evict']])
})

test('entries that expire are evicted before immortal entries', () => {
  const c = new TTLCache<string, number>({ max: 2, ttl: Infinity })
  c.set('a', 1)
  c.set('b', 2, { ttl: 1000 })
  c.set('c', 3)
  assert.deepEqual([...c.keys()], ['a', 'c'])
  c.cancelTimer()
})

test('refreshing an immortal entry makes it the newest', () => {
  const c = new TTLCache<string, number>({ max: 2, ttl: Infinity })
  c.set('a', 1)
  c.set('b', 2)
  c.set('a', 10)
  assert.deepEqual([...c.keys()], ['b', 'a'])
  c.set('c', 3)
  assert.deepEqual(
    [...c],
    [
      ['a', 10],
      ['c', 3],
    ],
  )
})
