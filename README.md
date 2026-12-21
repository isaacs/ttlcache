# @isaacs/ttlcache

The time-based use-recency-unaware cousin of
[`lru-cache`](http://npm.im/lru-cache)

## Usage

Essentially, this is the same API as
[`lru-cache`](http://npm.im/lru-cache), but it does not do LRU tracking,
and is bound primarily by time, rather than space. Since entries are not
purged based on recency of use, it can save a lot of extra work managing
linked lists, mapping keys to pointers, and so on.

TTLs are millisecond granularity.

If a capacity limit is set, then the soonest-expiring items are purged
first, to bring it down to the size limit.

Iteration is in order from soonest expiring until latest expiring.

If multiple items are expiring in the same ms, then the soonest-added
items are considered "older" for purposes of iterating and purging down to
capacity.

A TTL _must_ be set for every entry, which can be defaulted in the
constructor.

Custom size calculation is not supported. Max capacity is simply the count
of items in the cache.

```js
import { TTLCache } from '@isaacs/ttlcache'
const cache = new TTLCache({ max: 10000, ttl: 1000 })

// set some value
cache.set(1, 2)

// 999 ms later
cache.has(1) // returns true
cache.get(1) // returns 2

// 1000 ms later
cache.get(1) // returns undefined
cache.has(1) // returns false
```

## Caveat Regarding Timers and Graceful Exits

On Node.js, this module uses the `Timeout.unref()` method to
prevent its internal `setTimeout` calls from keeping the process
running indefinitely. However, on other systems such as Deno,
where the `setTimeout` method does not return an object with an
`unref()` method, the process will stay open as long as any
unexpired entry exists in the cache.

You may call `cache.cancelTimer()` to clear the timeout and
allow the process to exit normally. Be advised that canceling the
timer in this way will of course prevent anything from expiring.

## API

The API docs are at <https://isaacs.github.io/ttlcache/>.

## Algorithm

The cache uses two `Map` objects. The first maps item keys to their
expiration time, and the second maps item keys to their values. Then, a
null-prototype object uses the expiration time as keys, with the value
being an array of all the keys expiring at that time.

This leverages a few important features of modern JavaScript engines for
fairly good performance:

- `Map` objects are highly optimized for referring to arbitrary values by
  arbitrary keys.
- Objects with solely integer-numeric keys are iterated in sorted numeric
  order rather than insertion order, and insertions in the middle of the
  key ordering are still very fast. This is true of all modern JS engines
  tested at the time of this module's creation, but most particularly V8
  (the engine in Node.js).

The sorted order only holds for integer keys below `2**32 - 1`. An
expiration time in ms can be larger than that, so the object has two
levels. The first level key is the expiration time divided by
`2**31`, and the second level key is the remainder.

When it is time to prune, we can always walk the null-prototype object in
iteration order, deleting items until we come to the first key greater than
the current time.

Thus, the `start` time doesn't need to be tracked, only the expiration
time. When an item age is updated (either explicitly on `get()`, or by
setting to a new value), it is deleted and re-inserted.

The data structures, the timer, and the methods that manage them are
private, and cannot be reached from outside the class.

## Immortality Hazards

It is possible to set a TTL of `Infinity`, in which case an item
will never expire. As it does not expire, its TTL is not
tracked, and `getRemainingTTL()` will return `Infinity` for that
key.

If you do this, then the item will never expire. If `max` is set,
then immortal items are evicted only when no other items are left
to evict, oldest first. With no `max`, create enough immortal
values, and the cache will grow to consume all available memory.
If find yourself doing this, it's _probably_
better to use a different data structure, such as a `Map` or
plain old object to store values, as it will have better
performance and the hazards will be more obvious.
