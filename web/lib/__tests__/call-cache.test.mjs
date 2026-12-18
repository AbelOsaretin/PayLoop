import test from "node:test";
import assert from "node:assert/strict";
import { createCallCache } from "../call-cache.ts";

test("concurrent identical reads for the same key produce one load", async () => {
  let calls = 0;
  const cache = createCallCache(1000);
  const load = async () => {
    calls += 1;
    return "value";
  };

  const [a, b, c] = await Promise.all([
    cache.get("k1", load),
    cache.get("k1", load),
    cache.get("k1", load),
  ]);

  assert.equal(a, "value");
  assert.equal(b, "value");
  assert.equal(c, "value");
  assert.equal(calls, 1);
});

test("different keys load independently", async () => {
  const calls = [];
  const cache = createCallCache(1000);
  const load = (key) => async () => {
    calls.push(key);
    return key;
  };

  const [a, b] = await Promise.all([
    cache.get("k1", load("k1")),
    cache.get("k2", load("k2")),
  ]);

  assert.equal(a, "k1");
  assert.equal(b, "k2");
  assert.deepEqual(calls.sort(), ["k1", "k2"]);
});

test("a cached value is reused until the TTL elapses, then reloaded", async () => {
  let now = 0;
  let calls = 0;
  const cache = createCallCache(30, () => now);
  const load = async () => ++calls;

  assert.equal(await cache.get("k1", load), 1);
  now += 29;
  assert.equal(await cache.get("k1", load), 1);
  now += 2;
  assert.equal(await cache.get("k1", load), 2);
});

test("invalidate(key) forces the next read for that key to reload", async () => {
  let calls = 0;
  const cache = createCallCache(1000);
  const load = async () => ++calls;

  assert.equal(await cache.get("k1", load), 1);
  assert.equal(await cache.get("k1", load), 1);

  cache.invalidate("k1");
  assert.equal(await cache.get("k1", load), 2);
});

test("invalidate(key) does not affect other keys", async () => {
  let calls = 0;
  const cache = createCallCache(1000);
  const load = async () => ++calls;

  await cache.get("k1", load);
  await cache.get("k2", load);

  cache.invalidate("k1");

  assert.equal(await cache.get("k1", load), 3);
  assert.equal(await cache.get("k2", load), 2);
});

test("clear() forces every key to reload", async () => {
  let calls = 0;
  const cache = createCallCache(1000);
  const load = async () => ++calls;

  await cache.get("k1", load);
  await cache.get("k2", load);

  cache.clear();

  assert.equal(await cache.get("k1", load), 3);
  assert.equal(await cache.get("k2", load), 4);
});

test("a failed load evicts the entry so the next call retries immediately", async () => {
  const cache = createCallCache(1000);
  let attempts = 0;
  const failing = async () => {
    attempts += 1;
    throw new Error("offline");
  };

  await assert.rejects(cache.get("k1", failing), /offline/);
  await assert.rejects(cache.get("k1", failing), /offline/);
  assert.equal(attempts, 2);
});

test("concurrent callers for a failing key share the same rejection", async () => {
  const cache = createCallCache(1000);
  let attempts = 0;
  const failing = async () => {
    attempts += 1;
    throw new Error("offline");
  };

  const results = await Promise.allSettled([
    cache.get("k1", failing),
    cache.get("k1", failing),
  ]);

  assert.equal(attempts, 1);
  assert.equal(results[0].status, "rejected");
  assert.equal(results[1].status, "rejected");
});
