// A simple TTL cache with max capacity option, ms resolution,
// autopurge, and reasonably optimized performance
// Relies on the fact that integer Object keys below 2**32 - 1 are
// kept sorted, and managed very efficiently by V8.

//oxlint-disable eslint/guard-for-in
const perf =
  typeof performance === 'object' &&
  performance &&
  typeof performance.now === 'function'
    ? performance
    : Date

const now = () => perf.now()
const isPosInt = (n: unknown): n is number =>
  !!n && n === Math.floor(n as number) && n > 0 && isFinite(n)
const isPosIntOrInf = (n: unknown): n is number =>
  n === Infinity || isPosInt(n)

/**
 * The reason that an item was removed from the cache.
 *
 * - `'set'`: a new value replaced it
 * - `'delete'`: {@link TTLCache#delete} or {@link TTLCache#clear} removed it
 * - `'stale'`: its TTL expired
 * - `'evict'`: the cache was over {@link TTLCacheOptions.max}
 */
export type DisposeReason = 'set' | 'delete' | 'stale' | 'evict'

/**
 * A function that is called when an item is removed from the cache.
 *
 * It is called after the item is fully removed, so it is safe to add
 * the item again at that point. However, a `set()` of the same key when
 * `reason` is `'set'` can recurse forever, unless that `set()` has the
 * `noDisposeOnSet` option.
 */
export type DisposeFunction<K, V> = (
  val: V,
  key: K,
  reason: DisposeReason,
) => unknown

const TIMER_MAX: TimeInMilliseconds = 2 ** 31 - 1

/**
 * A number of milliseconds
 */
export type TimeInMilliseconds = number

/** A time to live, in ms or as a `Temporal.Duration` */
export type TTL = TimeInMilliseconds | Temporal.Duration

// Only use the total() method, so that this works on platforms that
// do not have the Temporal global.
const toMs = (ttl: TTL | undefined): number | undefined =>
  typeof ttl === 'object' && ttl !== null ? ttl.total('milliseconds') : ttl

/**
 * Options for the {@link TTLCache} constructor
 */
export type TTLCacheOptions<K, V> = {
  /**
   * The maximum number of items to store in the cache. Must be a
   * positive integer or `Infinity`.
   *
   * When the cache is over this limit, the items that expire soonest
   * are evicted. Items that do not expire are evicted last, oldest
   * first.
   *
   * @default Infinity
   */
  max?: number
  /**
   * The time to store items, in ms or as a `Temporal.Duration`. Must be
   * a positive integer number of ms, or `Infinity`.
   *
   * If this is not set in the constructor, then each `set()` call must
   * give a `ttl`.
   *
   * An item with a `ttl` of `Infinity` does not expire. If `max` is
   * not set, then such items stay until they are deleted, and enough
   * of them will use all available memory.
   */
  ttl?: TTL
  /**
   * Start the TTL of an item again each time that `get()` returns it.
   *
   * This can act like a least-recently-used cache. If you use it that
   * way, consider [`lru-cache`](http://npm.im/lru-cache), which is
   * much more optimized for that case.
   *
   * @default false
   */
  updateAgeOnGet?: boolean
  /**
   * Check the remaining age when getting items. An item that is past
   * its TTL is deleted, and `get()` returns `undefined`.
   *
   * Note that if this is not set, then it's possible to get expired
   * items that have not yet been preemptively purged, because the timer
   * has not fired yet.
   *
   * @default false
   */
  checkAgeOnGet?: boolean
  /**
   * Start the TTL of an item again each time that `has()` finds it.
   *
   * @default false
   */
  updateAgeOnHas?: boolean
  /**
   * Check the remaining age when checking for an item's presence. An
   * item that is past its TTL is deleted, and `has()` returns `false`.
   *
   * Note that if this is not set, then expired items will return `true`
   * if they have not yet been preemptively purged.
   *
   * @default false
   */
  checkAgeOnHas?: boolean
  /**
   * Do not update the TTL when setting a new value for an existing key.
   *
   * The TTL is always updated if the item is expired, since that is
   * treated as a new `set()`.
   *
   * @default false
   */
  noUpdateTTL?: boolean
  /**
   * A function to call with `(value, key, reason)` when an item is
   * removed from the cache. See {@link DisposeFunction} and
   * {@link DisposeReason}.
   */
  dispose?: DisposeFunction<K, V>
  /**
   * Do not call `dispose` when setting an existing key to a new value.
   *
   * @default false
   */
  noDisposeOnSet?: boolean
}

/**
 * Options for {@link TTLCache#set}. Each one defaults to the value that
 * was set in the constructor.
 */
export type SetOptions<K, V> = Pick<
  TTLCacheOptions<K, V>,
  'ttl' | 'noUpdateTTL' | 'noDisposeOnSet'
>

/**
 * Options for {@link TTLCache#get}. Each one defaults to the value that
 * was set in the constructor.
 */
export type GetOptions<K, V> = Pick<
  TTLCacheOptions<K, V>,
  'updateAgeOnGet' | 'ttl' | 'checkAgeOnGet'
>

/**
 * Options for {@link TTLCache#has}. Each one defaults to the value that
 * was set in the constructor.
 */
export type HasOptions<K, V> = Pick<
  TTLCacheOptions<K, V>,
  'updateAgeOnHas' | 'ttl' | 'checkAgeOnHas'
>

// Integer object keys are only kept sorted below 2**32 - 1. An
// expiration time can be larger than that, so each one is split
// into a high part and a low part, which are both in that range.
const SPLIT = 2 ** 31

const isEmpty = (o: object) => {
  for (const _ in o) return false
  return true
}

/**
 * A cache where each item expires after a time to live (TTL).
 *
 * Items are stored in the order that they expire, and are removed by a
 * timer when their TTL is over. If {@link TTLCacheOptions.max} is set,
 * then the items that expire soonest are evicted when the cache is over
 * capacity.
 *
 * @example
 * ```ts
 * const cache = new TTLCache<string, number>({ max: 10000, ttl: 1000 })
 * cache.set('a', 1)
 * cache.get('a') // 1
 * // 1 second later
 * cache.get('a') // undefined
 * ```
 */
export class TTLCache<K = unknown, V = unknown> {
  /**
   * The default TTL in ms, if one was set. See {@link TTLCacheOptions.ttl}
   */
  ttl?: number
  /**
   * The maximum number of items to store. See {@link TTLCacheOptions.max}
   */
  max: number
  /**
   * See {@link TTLCacheOptions.updateAgeOnGet}
   */
  updateAgeOnGet: boolean
  /**
   * See {@link TTLCacheOptions.updateAgeOnHas}
   */
  updateAgeOnHas: boolean
  /**
   * See {@link TTLCacheOptions.noUpdateTTL}
   */
  noUpdateTTL: boolean
  /**
   * See {@link TTLCacheOptions.noDisposeOnSet}
   */
  noDisposeOnSet: boolean
  /**
   * See {@link TTLCacheOptions.checkAgeOnGet}
   */
  checkAgeOnGet: boolean
  /**
   * See {@link TTLCacheOptions.checkAgeOnHas}
   */
  checkAgeOnHas: boolean
  /**
   * The function that is called when an item is removed from the cache.
   * Set this in the constructor options.
   */
  dispose: DisposeFunction<K, V>

  // high part of expiration => low part of expiration => keys
  #expirations: Record<number, Record<number, K[]>> = Object.create(null)
  #data = new Map<K, V>()
  #expirationMap = new Map<K, number>()
  #immortalKeys = new Set<K>()
  #timer?: ReturnType<typeof setTimeout>
  #timerExpiration?: number

  /**
   * @throws TypeError if `ttl` or `max` is not a positive integer or
   * `Infinity`, or if `dispose` is not a function
   */
  constructor({
    max = Infinity,
    ttl,
    updateAgeOnGet = false,
    checkAgeOnGet = false,
    updateAgeOnHas = false,
    checkAgeOnHas = false,
    noUpdateTTL = false,
    dispose,
    noDisposeOnSet = false,
  }: TTLCacheOptions<K, V> = {}) {
    ttl = toMs(ttl)
    if (ttl !== undefined && !isPosIntOrInf(ttl)) {
      throw new TypeError(
        'ttl must be positive integer or Infinity if set',
      )
    }
    if (!isPosIntOrInf(max)) {
      throw new TypeError('max must be positive integer or Infinity')
    }
    this.ttl = ttl
    this.max = max
    this.updateAgeOnGet = !!updateAgeOnGet
    this.checkAgeOnGet = !!checkAgeOnGet
    this.updateAgeOnHas = !!updateAgeOnHas
    this.checkAgeOnHas = !!checkAgeOnHas
    this.noUpdateTTL = !!noUpdateTTL
    this.noDisposeOnSet = !!noDisposeOnSet
    if (dispose !== undefined) {
      if (typeof dispose !== 'function') {
        throw new TypeError('dispose must be function if set')
      }
      this.dispose = dispose
    } else {
      this.dispose = (_, __, ___) => {}
    }
  }

  #setTimer(expiration: number, ttl: number) {
    if (this.#timerExpiration && this.#timerExpiration < expiration) {
      return
    }

    if (this.#timer) {
      clearTimeout(this.#timer)
    }

    const t = setTimeout(
      () => {
        this.#timer = undefined
        this.#timerExpiration = undefined
        this.purgeStale()
        const e = this.#firstExpiration()
        if (e !== undefined) {
          this.#setTimer(e, e - now())
        }
      },
      Math.min(TIMER_MAX, Math.max(0, ttl)),
    )

    // affordance for non-node envs
    if (t.unref) t.unref()

    this.#timerExpiration = expiration
    this.#timer = t
  }

  #firstExpiration() {
    for (const hi in this.#expirations) {
      for (const lo in this.#expirations[hi]) {
        return Number(hi) * SPLIT + Number(lo)
      }
    }
  }

  // remove a key from the list of keys that expire at a given time
  #unlist(key: K, expiration: number) {
    const hi = Math.floor(expiration / SPLIT)
    const lo = expiration % SPLIT
    const lows = this.#expirations[hi] as Record<number, K[]>
    const keys = lows[lo] as K[]
    if (keys.length > 1) {
      lows[lo] = keys.filter(k => k !== key)
      return
    }
    delete lows[lo]
    if (isEmpty(lows)) {
      delete this.#expirations[hi]
    }
  }

  // remove entries that are already out of the expiration lists
  #remove(keys: Iterable<K>, reason: DisposeReason) {
    const entries: [K, V][] = []
    for (const key of keys) {
      entries.push([key, this.#data.get(key) as V])
      this.#data.delete(key)
      this.#expirationMap.delete(key)
    }
    for (const [key, val] of entries) {
      this.dispose(val, key, reason)
    }
  }

  /**
   * Clear the internal timer, and stop the automatic removal of items
   * when their TTL expires.
   *
   * This allows the process to exit normally on platforms where the
   * timer does not have an `unref()` method. The timer starts again
   * the next time that an item with a new expiration time is set.
   */
  cancelTimer() {
    if (this.#timer) {
      clearTimeout(this.#timer)
      this.#timerExpiration = undefined
      this.#timer = undefined
    }
  }

  /**
   * Delete all items from the cache. Calls `dispose` for each one with
   * the reason `'delete'`.
   */
  clear() {
    const entries =
      this.dispose !== TTLCache.prototype.dispose ? [...this] : []
    this.#data.clear()
    this.#expirationMap.clear()
    this.#immortalKeys.clear()
    // no need for any purging now
    this.cancelTimer()
    this.#expirations = Object.create(null)
    for (const [key, val] of entries) {
      this.dispose(val, key, 'delete')
    }
  }

  /**
   * Set the TTL of an item, counted from now. The default is the `ttl`
   * that was set in the constructor.
   *
   * Does nothing if the key is not in the cache, or if no `ttl` is
   * given and the cache has no default.
   *
   * @throws TypeError if `ttl` is not a positive integer or `Infinity`
   */
  setTTL(key: K, ttlOpt: TTL | undefined = this.ttl) {
    const ttl = toMs(ttlOpt)
    if (ttl !== undefined && !isPosIntOrInf(ttl)) {
      throw new TypeError('ttl must be positive integer or Infinity')
    }
    // A missing key has no TTL to set. With no ttl given and no
    // default, keep the current expiration.
    if (ttl === undefined || !this.#data.has(key)) {
      return
    }
    const current = this.#expirationMap.get(key)
    if (current !== undefined && current !== Infinity) {
      // remove from the expirations list, so it isn't purged
      this.#unlist(key, current)
    }

    if (ttl !== Infinity) {
      this.#immortalKeys.delete(key)
      const expiration = Math.floor(now() + ttl)
      this.#expirationMap.set(key, expiration)
      const hi = Math.floor(expiration / SPLIT)
      const lo = expiration % SPLIT
      const lows = (this.#expirations[hi] ??= Object.create(
        null,
      ) as Record<number, K[]>)
      const keys = lows[lo]
      if (keys) {
        keys.push(key)
      } else {
        lows[lo] = [key]
        this.#setTimer(expiration, ttl)
      }
    } else {
      // Re-adding moves an already-immortal key to the end, so a
      // refreshed entry is not the oldest when evicting to capacity
      this.#immortalKeys.delete(key)
      this.#immortalKeys.add(key)
      this.#expirationMap.set(key, Infinity)
    }
  }

  /**
   * Store a value in the cache.
   *
   * If the cache is then over `max`, the items that expire soonest are
   * evicted.
   *
   * @returns the cache object
   * @throws TypeError if `ttl` is not a positive integer or `Infinity`,
   * or if no `ttl` is given and the cache has no default
   */
  set(
    key: K,
    val: V,
    {
      ttl: ttlOpt = this.ttl,
      noUpdateTTL = this.noUpdateTTL,
      noDisposeOnSet = this.noDisposeOnSet,
    }: SetOptions<K, V> = {},
  ) {
    const ttl = toMs(ttlOpt)
    if (!isPosIntOrInf(ttl)) {
      throw new TypeError('ttl must be positive integer or Infinity')
    }
    if (this.#expirationMap.has(key)) {
      // an expired item is treated as a new set(), so its ttl is
      // updated even when noUpdateTTL is set
      if (!noUpdateTTL || this.getRemainingTTL(key) === 0) {
        this.setTTL(key, ttl)
      }
      // has old value
      const oldValue = this.#data.get(key)
      const disp = !noDisposeOnSet && this.#data.has(key)
      if (oldValue !== val) {
        this.#data.set(key, val)
        if (disp) {
          this.dispose(oldValue as V, key, 'set')
        }
      }
    } else {
      this.#data.set(key, val)
      this.setTTL(key, ttl)
    }

    while (this.size > this.max) {
      this.#purgeToCapacity()
    }

    return this
  }

  /**
   * Return `true` if the key is in the cache.
   *
   * With `updateAgeOnHas`, the TTL of the item starts again. With
   * `checkAgeOnHas`, an item that is past its TTL is deleted, and the
   * result is `false`.
   */
  has(
    key: K,
    {
      checkAgeOnHas = this.checkAgeOnHas,
      ttl = this.ttl,
      updateAgeOnHas = this.updateAgeOnHas,
    }: HasOptions<K, V> = {},
  ) {
    if (this.#data.has(key)) {
      if (checkAgeOnHas && this.getRemainingTTL(key) === 0) {
        this.delete(key)
        return false
      }
      if (updateAgeOnHas) {
        this.setTTL(key, ttl)
      }
      return true
    }
    return false
  }

  /**
   * Return the number of ms before an item expires.
   *
   * Returns `0` if the key is not in the cache or is already expired,
   * and `Infinity` if the item does not expire.
   */
  getRemainingTTL(key: K) {
    const expiration = this.#expirationMap.get(key)
    return expiration === Infinity
      ? expiration
      : expiration !== undefined
        ? Math.max(0, Math.ceil(expiration - now()))
        : 0
  }

  /**
   * Get the value of an item. Returns `undefined` if the key is not in
   * the cache.
   *
   * With `updateAgeOnGet`, the TTL of the item starts again. With
   * `checkAgeOnGet`, an item that is past its TTL is deleted, and the
   * result is `undefined`.
   */
  get(
    key: K,
    {
      updateAgeOnGet = this.updateAgeOnGet,
      ttl = this.ttl,
      checkAgeOnGet = this.checkAgeOnGet,
    }: GetOptions<K, V> = {},
  ) {
    const val = this.#data.get(key)
    if (checkAgeOnGet && this.getRemainingTTL(key) === 0) {
      this.delete(key)
      return undefined
    }
    if (updateAgeOnGet && this.#data.has(key)) {
      this.setTTL(key, ttl)
    }
    return val
  }

  /**
   * Remove an item from the cache. Calls `dispose` with the reason
   * `'delete'`.
   *
   * @returns `true` if the key was in the cache
   */
  delete(key: K) {
    const current = this.#expirationMap.get(key)
    if (current !== undefined) {
      const value = this.#data.get(key) as V
      this.#data.delete(key)
      this.#expirationMap.delete(key)
      this.#immortalKeys.delete(key)
      if (current !== Infinity) {
        this.#unlist(key, current)
      }
      this.dispose(value, key, 'delete')
      if (this.size === 0) {
        this.cancelTimer()
      }
      return true
    }
    return false
  }

  #purgeToCapacity() {
    const expirations = this.#expirations
    for (const hi in expirations) {
      const lows = expirations[hi] as Record<number, K[]>
      for (const lo in lows) {
        const over = this.size - this.max
        if (over <= 0) {
          return
        }
        const keys = lows[lo] as K[]
        if (keys.length <= over) {
          delete lows[lo]
          this.#remove(keys, 'evict')
        } else {
          this.#remove(keys.splice(0, over), 'evict')
        }
      }
      // dispose() can move the last key, which makes a new object
      if (expirations[hi] === lows && isEmpty(lows)) {
        delete expirations[hi]
      }
    }

    // only immortal entries are left, so evict the oldest of those
    let over = this.size - this.max
    const keys: K[] = []
    for (const key of this.#immortalKeys) {
      if (over-- <= 0) break
      keys.push(key)
      this.#immortalKeys.delete(key)
    }
    this.#remove(keys, 'evict')
  }

  /**
   * The number of items in the cache
   */
  get size() {
    return this.#data.size
  }

  /**
   * Remove all items that are past their TTL. Calls `dispose` for each
   * one with the reason `'stale'`.
   *
   * The internal timer calls this, so it is not usually necessary to call
   * it. A subclass can override it to act after each purge.
   */
  purgeStale() {
    const n = Math.ceil(now())
    const expirations = this.#expirations
    for (const hi in expirations) {
      const lows = expirations[hi] as Record<number, K[]>
      const base = Number(hi) * SPLIT
      for (const lo in lows) {
        if (base + Number(lo) > n) {
          return
        }
        const keys = lows[lo] as K[]
        delete lows[lo]
        this.#remove(keys, 'stale')
        // dispose() can call clear(), which makes a new object
        if (this.#expirations !== expirations) {
          return
        }
      }
      // dispose() can move the last key, which makes a new object
      if (expirations[hi] === lows && isEmpty(lows)) {
        delete expirations[hi]
      }
    }
    if (this.size === 0) {
      this.cancelTimer()
    }
  }

  /**
   * Walk each `[key, value]` pair, from the soonest expiration to the
   * latest. Items that expire at the same time are in the order that they
   * were set. Items that do not expire are last.
   */
  *entries() {
    for (const key of this.keys()) {
      yield [key, this.#data.get(key)] as [K, V]
    }
  }
  /**
   * Walk each key, from the soonest expiration to the latest. Items that
   * do not expire are last.
   */
  *keys() {
    for (const hi in this.#expirations) {
      const lows = this.#expirations[hi] as Record<number, K[]>
      for (const lo in lows) {
        yield* lows[lo] as K[]
      }
    }
    yield* this.#immortalKeys
  }
  /**
   * Walk each value, from the soonest expiration to the latest. Items
   * that do not expire are last.
   */
  *values() {
    for (const key of this.keys()) {
      yield this.#data.get(key) as V
    }
  }
  /**
   * The default iteration of the cache. The same as
   * {@link TTLCache#entries}.
   */
  [Symbol.iterator]() {
    return this.entries()
  }
}
