import { assert, cleanup, spyOn, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

test('clear the timer when the cache is empty', () => {
  // force the reliance on clearTimeout for graceful exit
  const timer = setTimeout(() => {})
  clearTimeout(timer)
  const { unref } = timer.constructor.prototype
  timer.constructor.prototype.unref = null
  cleanup(() => (timer.constructor.prototype.unref = unref))
  const clear = spyOn(globalThis, 'clearTimeout')

  const cache = new TTLCache({
    max: 10,
    ttl: 10,
  })

  cache.set('a', 'b', { ttl: 1e9 })
  assert.wasCalledTimes(clear, 0)
  cache.clear()
  assert.wasCalledTimes(clear, 1)

  cache.set('a', 'b', { ttl: 1e9 })
  cache.delete('a')
  assert.wasCalledTimes(clear, 2)
})
