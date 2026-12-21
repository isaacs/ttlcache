import {
  assert,
  beforeEach,
  fakeClock,
  type FakeClock,
  mockImport,
  stub,
  test,
} from 'ubqtest'
import { TTLCache } from '../src/index.ts'

let clock: FakeClock
beforeEach(() => {
  clock = fakeClock({ now: 1 })
})

const floor = (n: number, e: number, msg?: string) =>
  msg
    ? assert.equal(Math.floor(n), Math.floor(e), msg)
    : assert.equal(Math.floor(n), Math.floor(e))

test('use date if performance unavailable', async () => {
  stub(globalThis, 'performance', undefined)

  const { TTLCache } = await mockImport(
    () => import('../src/index.ts'),
    [[() => import('../src/index.ts'), {}]],
  )
  const c = new TTLCache({ ttl: 1000 })
  c.set(1, 2)
  assert.equal(c.has(1), true)
  assert.equal(c.get(1), 2)
  clock.tickSync(1001)
  assert.equal(c.has(1), false)
  assert.equal(c.get(1), undefined)
})

test('basic operation', async () => {
  const c = new TTLCache({ ttl: 1000 })
  c.set(1, 2)
  assert.equal(c.has(1), true)
  assert.equal(c.get(1), 2)
  clock.tickSync(1001)
  assert.equal(c.has(1), false)
  assert.equal(c.get(1), undefined)
})

test('constructor - updateAgeOnGet', async () => {
  const c = new TTLCache({ ttl: 1000, updateAgeOnGet: true })
  c.set(1, 2)

  floor(c.getRemainingTTL(1), 1000)
  clock.tickSync(5)
  floor(c.getRemainingTTL(1), 995)

  c.get(1) // Should reset timer
  floor(c.getRemainingTTL(1), 1000)

  c.get(1, { ttl: 100 })
  floor(c.getRemainingTTL(1), 100)
})

test('constructor - updateAgeOnHas', async () => {
  const c = new TTLCache({ ttl: 1000, updateAgeOnHas: true })
  c.set(1, 2)

  floor(c.getRemainingTTL(1), 1000)
  clock.tickSync(5)
  floor(c.getRemainingTTL(1), 995)

  assert.equal(c.has(1), true) // Should reset timer
  floor(c.getRemainingTTL(1), 1000)

  assert.equal(c.has(1, { ttl: 100 }), true)
  floor(c.getRemainingTTL(1), 100)
})

test('constructor - noUpdateTTL', async () => {
  const c = new TTLCache({ ttl: 1000, noUpdateTTL: true })
  c.set(1, 2)

  floor(c.getRemainingTTL(1), 1000)
  clock.tickSync(5)
  floor(c.getRemainingTTL(1), 995)

  c.set(1, 3) // Should not update timer
  floor(c.getRemainingTTL(1), 995)
})

test('bad values', async () => {
  assert.throws(() => new TTLCache({ max: -1 }), Error)
  assert.throws(() => new TTLCache({ ttl: -1 }), Error)
  //@ts-expect-error
  assert.throws(() => new TTLCache({ dispose: true }), Error)
  assert.throws(
    () => new TTLCache({ ttl: 1 }).set(1, 2, { ttl: -1 }),
    Error,
  )
})

test('set', async () => {
  type SN = string | number
  const disposals: [SN, SN, string][] = []
  const dispose = (val: SN, key: SN, reason: string) =>
    disposals.push([val, key, reason])
  const c = new TTLCache<SN, SN>({
    ttl: 10,
    dispose,
    max: 5,
  })
  c.set('set', 'oldval')
  c.set('set', 'newval')
  assert.deepEqual(disposals, [['oldval', 'set', 'set']])
  disposals.length = 0
  c.set('set', 'newnewval', { noDisposeOnSet: true })
  assert.deepEqual(disposals, [])
  clock.tickSync(5)
  floor(c.getRemainingTTL('set'), 5)
  c.set('set', 'newnewval', { noUpdateTTL: true })
  floor(c.getRemainingTTL('set'), 5)
  assert.deepEqual(disposals, [])
  c.set('set', 'newnewval')
  floor(c.getRemainingTTL('set'), 10)
  assert.deepEqual(disposals, [])
  clock.tickSync(3)
  c.set('set', 'back to old val', { noUpdateTTL: true })
  floor(c.getRemainingTTL('set'), 7)
  assert.deepEqual(disposals, [['newnewval', 'set', 'set']])
  disposals.length = 0
  for (let i = 0; i < 5; i++) {
    c.set(i, i)
  }
  assert.deepEqual(disposals, [['back to old val', 'set', 'evict']])
  disposals.length = 0
  c.set(0, 99, { noUpdateTTL: true, noDisposeOnSet: true })
  assert.deepEqual(disposals, [])
  clock.tickSync(11)
  assert.deepEqual(disposals, [
    [99, 0, 'stale'],
    [1, 1, 'stale'],
    [2, 2, 'stale'],
    [3, 3, 'stale'],
    [4, 4, 'stale'],
  ])
  disposals.length = 0

  c.set('key', 'val', { ttl: 1000 })
  for (let i = 0; i < 5; i++) {
    c.set(i, i, { ttl: 1000 })
    clock.tickSync(1)
  }
  assert.deepEqual(disposals, [['val', 'key', 'evict']])
})

test('get update age', async () => {
  const c = new TTLCache({ ttl: 10 })
  c.set(0, 0)
  floor(c.getRemainingTTL(0), 10)
  clock.tickSync(7)
  floor(c.getRemainingTTL(0), 3)
  assert.equal(c.get(0), 0)
  floor(c.getRemainingTTL(0), 3)
  assert.equal(c.get(0, { updateAgeOnGet: true }), 0)
  floor(c.getRemainingTTL(0), 10)
  clock.tickSync(5)
  assert.equal(c.get(0, { updateAgeOnGet: true, ttl: 1000 }), 0)
  floor(c.getRemainingTTL(0), 1000)
})

test('delete', async () => {
  const c = new TTLCache({ ttl: 10 })
  c.set(0, 0)
  c.set(1, 1)
  c.set(2, 2, { ttl: Infinity })
  assert.equal(c.delete(2), true)
  assert.equal(c.delete(0), true)
  assert.equal(c.get(0), undefined)
  assert.equal(c.has(0), false)
  assert.equal(c.get(1), 1)
  assert.equal(c.has(1), true)
  assert.equal(c.delete(1), true)
  assert.equal(c.get(1), undefined)
  assert.equal(c.has(1), false)
  assert.equal(c.delete(0), false)
  floor(c.getRemainingTTL(0), 0)
})

test('iterators', async () => {
  const c = new TTLCache({ ttl: 10 })
  for (let i = 0; i < 3; i++) {
    c.set(i, i * 2)
  }
  assert.deepEqual(
    [...c],
    [
      [0, 0],
      [1, 2],
      [2, 4],
    ],
  )
  assert.deepEqual([...c.entries()], [...c])
  assert.deepEqual([...c.values()], [0, 2, 4])
  assert.deepEqual([...c.keys()], [0, 1, 2])
})

test('clear', async () => {
  const disposals: [number, number, string][] = []
  const dispose = (...a: [number, number, string]) => disposals.push(a)
  const c = new TTLCache({ ttl: 10, dispose })
  for (let i = 0; i < 3; i++) {
    c.set(i, i * 2)
  }
  c.clear()
  assert.deepEqual(disposals, [
    [0, 0, 'delete'],
    [2, 1, 'delete'],
    [4, 2, 'delete'],
  ])
  //@ts-expect-error
  delete c.dispose
  disposals.length = 0
  for (let i = 0; i < 3; i++) {
    c.set(i, i * 2)
  }
  c.clear()
  assert.deepEqual(disposals, [])
})

test('update TTL, multiple same expiration', async () => {
  const c = new TTLCache({ ttl: 10 })
  for (let i = 0; i < 10; i++) {
    c.set(i, i * 2)
  }
  clock.tickSync(5)
  c.set(5, 500)
  for (let i = 0; i < 10; i++) {
    floor(c.getRemainingTTL(i), i === 5 ? 10 : 5)
  }
})

test('set ttl explicitly', async () => {
  const c = new TTLCache<number, number>({ ttl: 10 })
  c.set(1, 1)
  floor(c.getRemainingTTL(1), 10, 'starts at default')
  c.setTTL(1, 1000)
  floor(c.getRemainingTTL(1), 1000, 'set explicitly')
  c.setTTL(1)
  floor(c.getRemainingTTL(1), 10, 'reset to default')
})

test('ctor ok with no argument', async () => {
  const c = new TTLCache<number, number>()
  assert.match(c, { ttl: undefined })
})

test('validate the TTL even if the timer has not fired', async () => {
  const c = new TTLCache<number, number>({
    ttl: 10,
    checkAgeOnGet: true,
    checkAgeOnHas: true,
  })
  c.set(1, 1)
  c.set(2, 2)
  assert.equal(c.get(1), 1)
  c.cancelTimer()
  clock.tickSync(1000)
  assert.equal(c.size, 2)
  assert.equal(c.get(1, { checkAgeOnGet: false }), 1)
  assert.equal(c.has(2, { checkAgeOnHas: false }), true)
  assert.equal(c.get(1), undefined)
  assert.equal(c.size, 1)
  assert.equal(c.has(2), false)
  assert.equal(c.size, 0)
  assert.equal(c.get(1, { checkAgeOnGet: false }), undefined)
  assert.equal(c.has(2, { checkAgeOnHas: false }), false)
})

test('clear in dispose stops a purge of stale entries', () => {
  const disposals: [number, number, string][] = []
  const c = new TTLCache<number, number>({
    ttl: 10,
    dispose: (value, key, reason) => {
      disposals.push([value, key, reason])
      if (reason === 'stale') c.clear()
    },
  })
  c.set(1, 1)
  c.set(2, 2, { ttl: 11 })
  c.cancelTimer()
  clock.tickSync(20)
  c.purgeStale()
  assert.deepEqual(disposals, [
    [1, 1, 'stale'],
    [2, 2, 'delete'],
  ])
  assert.equal(c.size, 0)
})

test('a purge removes each stale expiration in one call', () => {
  const c = new TTLCache<number, number>({ ttl: 10 })
  c.set(1, 1)
  c.set(2, 2, { ttl: 11 })
  c.set(3, 3, { ttl: 30 })
  c.cancelTimer()
  clock.tickSync(20)
  c.purgeStale()
  assert.deepEqual([...c.keys()], [3])
})

test('clear in dispose stops an eviction', () => {
  const disposals: [number, number, string][] = []
  const c = new TTLCache<number, number>({
    ttl: 10,
    max: 3,
    dispose: (value, key, reason) => {
      disposals.push([value, key, reason])
      if (reason === 'evict') c.clear()
    },
  })
  c.set(1, 1)
  c.set(2, 2, { ttl: 11 })
  c.set(3, 3, { ttl: 12 })
  c.max = 1
  c.set(4, 4, { ttl: 13 })
  assert.deepEqual(disposals, [
    [1, 1, 'evict'],
    [2, 2, 'delete'],
    [3, 3, 'delete'],
    [4, 4, 'delete'],
  ])
  assert.equal(c.size, 0)
})

test('an eviction removes more than one expiration in one call', () => {
  const c = new TTLCache<number, number>({ ttl: 10, max: 3 })
  c.set(1, 1)
  c.set(2, 2, { ttl: 11 })
  c.set(3, 3, { ttl: 12 })
  c.max = 1
  c.set(4, 4, { ttl: 13 })
  assert.deepEqual([...c.keys()], [4])
})

test('delete one of two expirations', () => {
  const c = new TTLCache<number, number>({ ttl: 10 })
  c.set(1, 1)
  c.set(2, 2, { ttl: 20 })
  assert.equal(c.delete(1), true)
  assert.deepEqual([...c.keys()], [2])
  clock.tickSync(21)
  assert.deepEqual([...c.keys()], [])
})

test('delete one of two keys with the same expiration', () => {
  const disposals: [number, number, string][] = []
  const c = new TTLCache<number, number>({
    ttl: 10,
    dispose: (value, key, reason) => {
      disposals.push([value, key, reason])
    },
  })
  c.set(1, 1)
  c.set(2, 2)
  assert.equal(c.delete(1), true)
  assert.deepEqual([...c.keys()], [2])
  clock.tickSync(11)
  assert.deepEqual(disposals, [
    [1, 1, 'delete'],
    [2, 2, 'stale'],
  ])
})

test('a new entry expires after the last one was deleted', () => {
  const c = new TTLCache<number, number>({ ttl: 10 })
  c.set(1, 1)
  c.delete(1)
  c.set(2, 2)
  clock.tickSync(11)
  assert.equal(c.size, 0)
})

test('a new entry expires after an eviction emptied its expiration', () => {
  const c = new TTLCache<number, number>({ ttl: 10, max: 5 })
  c.set(1, 1)
  c.set(2, 2)
  c.max = 1
  c.set(3, 3, { ttl: 50 })
  assert.deepEqual([...c.keys()], [3])
  c.delete(3)
  c.set(4, 4)
  clock.tickSync(11)
  assert.equal(c.size, 0)
})
