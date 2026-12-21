## 3.0

- Keep entries in expiration order when an expiration time is
  `2**32 - 1` ms or more. This happened with a TTL over about 49.7
  days, in a process that ran for longer than that, and whenever
  the `Date.now()` fallback was in use.
- The internal fields `expirations`, `data`, `expirationMap`,
  `immortalKeys`, `timer`, and `timerExpiration`, and the internal
  methods `setTimer()` and `purgeToCapacity()`, are now private.
- Remove the deprecated `cancelTimers()` method. Use
  `cancelTimer()`.
- Accept a `Temporal.Duration` as a `ttl`. The type definitions
  now need the `Temporal` types of TypeScript.
- `setTTL()`, `get()`, and `has()` throw a `TypeError` for a
  `ttl` that is not a positive integer or `Infinity`.
- `setTTL()` does nothing for a key that is not in the cache.
- With no default `ttl`, an age update with no `ttl` given keeps
  the current expiration. It used to make the entry immortal.
- When the cache is over `max` and only immortal entries are left,
  evict the oldest of them. `set()` used to loop forever.
- `get()` with `updateAgeOnGet` no longer makes an entry for a
  missing key.
- `clear()` removes immortal entries from iteration.

## 2.1

- Add `updateAgeOnHas` and `checkAgeOnHas` options to match
  corresponding `get()` options.
- Include items with `Infinity` expirations in iterations like
  `entries()`, `keys()`, `values()`.

## 2.0

- refactor as hybrid typescript module (changes export)
- Blue Oak license

## 1.4

- add checkAgeOnGet option
- Guard against expiration list going missing

## 1.3.0

- make cache.cancelTimer a public method
- Reduce memory usage by only creating one timer

## 1.2

- Add support for immortality
- ensure dispose() only happens after full removal
- Clear timeouts so we don't rely on only unref()
- fix error when deleting immortal entries

## 1.1

- Add `setTTL(key, ttl)`
- avoid off-by-1ms purge failures

## 1.0

- Initial release
