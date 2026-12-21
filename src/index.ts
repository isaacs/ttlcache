// A simple TTL cache with max capacity option, ms resolution,
// autopurge, and reasonably optimized performance
// Relies on the fact that integer Object keys are kept sorted,
// and managed very efficiently by V8.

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

/** Reason why an entry is disposed */
export type DisposeReason = 'set' | 'delete' | 'stale' | 'evict'

/** Function to call when an entry is disposed */
export type DisposeFunction<K, V> = (
  val: V,
  key: K,
  reason: DisposeReason,
) => unknown

const TIMER_MAX: TimeInMilliseconds = 2 ** 31 - 1

export type TimeInMilliseconds = number

/** A time to live, in ms or as a `Temporal.Duration` */
export type TTL = TimeInMilliseconds | Temporal.Duration

// Only use the total() method, so that this works on platforms that
// do not have the Temporal global.
const toMs = (ttl: TTL | undefined): number | undefined =>
  typeof ttl === 'object' && ttl !== null ? ttl.total('milliseconds') : ttl

/** Options for the {@link TTLCache} class */
export type TTLCacheOptions<K, V> = {
  /** the maximum number of items to store in the cache */
  max?: number
  /**
   * time to store items, in ms or as a `Temporal.Duration`. Must be a
   * positive integer number of ms, or Infinity.
   */
  ttl?: TTL
  /** Update the remaining TTL when getting items */
  updateAgeOnGet?: boolean
  /**
   * Check the remaining age when getting items. Note that if this is not
   * set, then it's possible to get expired items that have not yet been
   * preemptively purged.
   */
  checkAgeOnGet?: boolean
  /** Update the remaining TTL when checking for an item's presence */
  updateAgeOnHas?: boolean
  /**
   * Check the remaining age when checking for an items presence. Note that if
   * this is not set, then expired items will return `true` if they have not yet
   * been preemptively purged.
   */
  checkAgeOnHas?: boolean
  /** do not update the TTL when setting a new value for an existing key */
  noUpdateTTL?: boolean
  /** A function to call when an item is removed from the cache */
  dispose?: DisposeFunction<K, V>
  /** Do not call `dispose` when setting an existing key to a new value */
  noDisposeOnSet?: boolean
}

/** Options for the set function */
export type SetOptions<K, V> = Pick<
  TTLCacheOptions<K, V>,
  'ttl' | 'noUpdateTTL' | 'noDisposeOnSet'
>

/** Options for the get function */
export type GetOptions<K, V> = Pick<
  TTLCacheOptions<K, V>,
  'updateAgeOnGet' | 'ttl' | 'checkAgeOnGet'
>

/** Options for the has function */
export type HasOptions<K, V> = Pick<
  TTLCacheOptions<K, V>,
  'updateAgeOnHas' | 'ttl' | 'checkAgeOnHas'
>

/** The TTLCache class */
export class TTLCache<K = unknown, V = unknown> {
  expirations: Record<number, K[]> = Object.create(null)
  data = new Map<K, V>()
  expirationMap = new Map<K, number>()
  ttl?: number
  max: number
  updateAgeOnGet: boolean
  updateAgeOnHas: boolean
  noUpdateTTL: boolean
  noDisposeOnSet: boolean
  checkAgeOnGet: boolean
  checkAgeOnHas: boolean
  dispose: DisposeFunction<K, V>
  timer?: ReturnType<typeof setTimeout>
  timerExpiration?: number
  immortalKeys = new Set<K>()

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

    this.timer = undefined
    this.timerExpiration = undefined
  }

  setTimer(expiration: number, ttl: number) {
    if (this.timerExpiration && this.timerExpiration < expiration) {
      return
    }

    if (this.timer) {
      clearTimeout(this.timer)
    }

    const t = setTimeout(
      () => {
        this.timer = undefined
        this.timerExpiration = undefined
        this.purgeStale()
        for (const exp in this.expirations) {
          const e = Number(exp)
          this.setTimer(e, e - now())
          break
        }
      },
      Math.min(TIMER_MAX, Math.max(0, ttl)),
    )

    // affordance for non-node envs
    if (t.unref) t.unref()

    this.timerExpiration = expiration
    this.timer = t
  }

  /**
   * hang onto the timer so we can clearTimeout if all items
   * are deleted. Platforms without Timer.unref() hang otherwise.
   */
  cancelTimer() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timerExpiration = undefined
      this.timer = undefined
    }
  }

  /**
   * @deprecated Use {@link cancelTimer} (no "s")
   */
  cancelTimers() {
    process.emitWarning(
      'TTLCache.cancelTimers has been renamed to ' +
        'TTLCache.cancelTimer (no "s"), and will be removed in the next ' +
        'major version update',
    )
    return this.cancelTimer()
  }

  clear() {
    const entries =
      this.dispose !== TTLCache.prototype.dispose ? [...this] : []
    this.data.clear()
    this.expirationMap.clear()
    this.immortalKeys.clear()
    // no need for any purging now
    this.cancelTimer()
    this.expirations = Object.create(null)
    for (const [key, val] of entries) {
      this.dispose(val, key, 'delete')
    }
  }

  setTTL(key: K, ttlOpt: TTL | undefined = this.ttl) {
    const ttl = toMs(ttlOpt)
    if (ttl !== undefined && !isPosIntOrInf(ttl)) {
      throw new TypeError('ttl must be positive integer or Infinity')
    }
    // A missing key has no TTL to set. With no ttl given and no
    // default, keep the current expiration.
    if (ttl === undefined || !this.data.has(key)) {
      return
    }
    const current = this.expirationMap.get(key)
    if (current !== undefined) {
      // remove from the expirations list, so it isn't purged
      const exp = this.expirations[current]
      if (!exp || exp.length <= 1) {
        delete this.expirations[current]
      } else {
        this.expirations[current] = exp.filter(k => k !== key)
      }
    }

    if (ttl !== Infinity) {
      this.immortalKeys.delete(key)
      const expiration = Math.floor(now() + ttl)
      this.expirationMap.set(key, expiration)
      if (!this.expirations[expiration]) {
        this.expirations[expiration] = []
        this.setTimer(expiration, ttl)
      }
      this.expirations[expiration].push(key)
    } else {
      this.immortalKeys.add(key)
      this.expirationMap.set(key, Infinity)
    }
  }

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
    if (this.expirationMap.has(key)) {
      if (!noUpdateTTL) {
        this.setTTL(key, ttl)
      }
      // has old value
      const oldValue = this.data.get(key)
      const disp = !noDisposeOnSet && this.data.has(key)
      if (oldValue !== val) {
        this.data.set(key, val)
        if (disp) {
          this.dispose(oldValue as V, key, 'set')
        }
      }
    } else {
      this.data.set(key, val)
      this.setTTL(key, ttl)
    }

    while (this.size > this.max) {
      this.purgeToCapacity()
    }

    return this
  }

  has(
    key: K,
    {
      checkAgeOnHas = this.checkAgeOnHas,
      ttl = this.ttl,
      updateAgeOnHas = this.updateAgeOnHas,
    }: HasOptions<K, V> = {},
  ) {
    if (this.data.has(key)) {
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

  getRemainingTTL(key: K) {
    const expiration = this.expirationMap.get(key)
    return expiration === Infinity
      ? expiration
      : expiration !== undefined
        ? Math.max(0, Math.ceil(expiration - now()))
        : 0
  }

  get(
    key: K,
    {
      updateAgeOnGet = this.updateAgeOnGet,
      ttl = this.ttl,
      checkAgeOnGet = this.checkAgeOnGet,
    }: GetOptions<K, V> = {},
  ) {
    const val = this.data.get(key)
    if (checkAgeOnGet && this.getRemainingTTL(key) === 0) {
      this.delete(key)
      return undefined
    }
    if (updateAgeOnGet && this.data.has(key)) {
      this.setTTL(key, ttl)
    }
    return val
  }

  delete(key: K) {
    const current = this.expirationMap.get(key)
    if (current !== undefined) {
      const value = this.data.get(key) as V
      this.data.delete(key)
      this.expirationMap.delete(key)
      this.immortalKeys.delete(key)
      const exp = this.expirations[current]
      if (exp) {
        if (exp.length <= 1) {
          delete this.expirations[current]
        } else {
          this.expirations[current] = exp.filter(k => k !== key)
        }
      }
      this.dispose(value, key, 'delete')
      if (this.size === 0) {
        this.cancelTimer()
      }
      return true
    }
    return false
  }

  purgeToCapacity() {
    for (const exp in this.expirations) {
      const keys = this.expirations[exp] as K[]
      if (this.size - keys.length >= this.max) {
        delete this.expirations[exp]
        const entries: [K, V][] = []
        for (const key of keys) {
          entries.push([key, this.data.get(key) as V])
          this.data.delete(key)
          this.expirationMap.delete(key)
        }
        for (const [key, val] of entries) {
          this.dispose(val, key, 'evict')
        }
      } else {
        const s = this.size - this.max
        const entries: [K, V][] = []
        for (const key of keys.splice(0, s)) {
          entries.push([key, this.data.get(key) as V])
          this.data.delete(key)
          this.expirationMap.delete(key)
        }
        for (const [key, val] of entries) {
          this.dispose(val, key, 'evict')
        }
        return
      }
    }

    // only immortal entries are left, so evict the oldest of those
    let s = this.size - this.max
    const entries: [K, V][] = []
    for (const key of this.immortalKeys) {
      if (s-- <= 0) break
      entries.push([key, this.data.get(key) as V])
      this.data.delete(key)
      this.expirationMap.delete(key)
      this.immortalKeys.delete(key)
    }
    for (const [key, val] of entries) {
      this.dispose(val, key, 'evict')
    }
  }

  get size() {
    return this.data.size
  }

  purgeStale() {
    const n = Math.ceil(now())
    for (const exp in this.expirations) {
      if (exp === 'Infinity' || Number(exp) > n) {
        return
      }

      // mysterious need for a guard here?
      // https://github.com/isaacs/ttlcache/issues/26
      const keys = [...(this.expirations[exp] || [])]
      const entries: [K, V][] = []
      delete this.expirations[exp]
      for (const key of keys) {
        entries.push([key, this.data.get(key) as V])
        this.data.delete(key)
        this.expirationMap.delete(key)
      }
      for (const [key, val] of entries) {
        this.dispose(val, key, 'stale')
      }
    }
    if (this.size === 0) {
      this.cancelTimer()
    }
  }

  *entries() {
    for (const exp in this.expirations) {
      for (const key of this.expirations[exp] as K[]) {
        yield [key, this.data.get(key)] as [K, V]
      }
    }
    for (const key of this.immortalKeys) {
      yield [key, this.data.get(key)] as [K, V]
    }
  }
  *keys() {
    for (const exp in this.expirations) {
      for (const key of this.expirations[exp] as K[]) {
        yield key
      }
    }
    for (const key of this.immortalKeys) {
      yield key
    }
  }
  *values() {
    for (const exp in this.expirations) {
      for (const key of this.expirations[exp] as K[]) {
        yield this.data.get(key) as V
      }
    }
    for (const key of this.immortalKeys) {
      yield this.data.get(key) as V
    }
  }
  [Symbol.iterator]() {
    return this.entries()
  }
}
