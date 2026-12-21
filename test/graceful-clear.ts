import { assert, cleanup, test } from 'ubqtest'
import { TTLCache } from '../src/index.ts'

test('clear the timer when the cache is empty', () => {
  // force the reliance on clearTimeout for graceful exit
  const timer = setTimeout(() => {})
  clearTimeout(timer)
  const { unref } = timer.constructor.prototype
  timer.constructor.prototype.unref = null
  cleanup(() => (timer.constructor.prototype.unref = unref))

  const cache = new TTLCache({
    max: 10,
    ttl: 10,
  })

  const cacheWithTimer = cache as unknown as {
    timer: NodeJS.Timeout | undefined
  }
  cache.set('a', 'b', { ttl: 1e9 })
  assert.equal(typeof cacheWithTimer.timer, 'object')
  cache.clear()
  assert.equal(cacheWithTimer.timer, undefined)

  cache.set('a', 'b', { ttl: 1e9 })
  assert.equal(typeof cacheWithTimer.timer, 'object')
  cache.delete('a')
  assert.equal(cacheWithTimer.timer, undefined)
})
