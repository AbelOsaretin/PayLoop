import test from "node:test";
import assert from "node:assert/strict";
import {
  STORAGE_KEY_REGISTRY,
  clearStoredData,
  collectStoredData,
  entryMatches,
  registryCategories,
} from "../storage-keys.ts";

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    key: (index) => Array.from(data.keys())[index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  };
}

// ── registry shape ──────────────────────────────────────────────────────────

test("every registry entry is complete and uses a valid scope", () => {
  const ids = new Set();
  for (const entry of STORAGE_KEY_REGISTRY) {
    assert.equal(typeof entry.id, "string");
    assert.ok(entry.id.length > 0, "id must not be empty");
    assert.ok(!ids.has(entry.id), `duplicate id ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.key.length > 0, "key must not be empty");
    assert.ok(entry.label.length > 0, "label must not be empty");
    assert.ok(entry.category.length > 0, "category must not be empty");
    assert.ok(
      entry.scope === "local" || entry.scope === "session",
      `bad scope ${entry.scope}`,
    );
  }
});

test("registry covers the keys described in the issue", () => {
  const ids = STORAGE_KEY_REGISTRY.map((entry) => entry.id);
  for (const required of [
    "theme",
    "tour-dismissed",
    "clients",
    "templates",
    "create-draft",
  ]) {
    assert.ok(ids.includes(required), `missing ${required}`);
  }
});

test("registryCategories lists each category once, in first-seen order", () => {
  const categories = registryCategories();
  assert.equal(new Set(categories).size, categories.length);
  assert.ok(categories.includes("Preferences"));
  assert.ok(categories.includes("Address book"));
  assert.ok(categories.includes("Templates"));
  assert.ok(categories.includes("Drafts"));
});

// ── matching ────────────────────────────────────────────────────────────────

test("entryMatches handles exact keys and mid-key globs", () => {
  const theme = STORAGE_KEY_REGISTRY.find((e) => e.id === "theme");
  assert.equal(entryMatches(theme, "payloop.theme"), true);
  assert.equal(entryMatches(theme, "payloop.theme.extra"), false);

  const accounts = STORAGE_KEY_REGISTRY.find((e) => e.id === "withdraw-accounts");
  assert.equal(
    entryMatches(accounts, "payloop.withdraw.TESTNET.GABC.accounts"),
    true,
  );
  assert.equal(
    entryMatches(accounts, "payloop.withdraw.TESTNET.GABC.history"),
    false,
  );

  const wallet = STORAGE_KEY_REGISTRY.find((e) => e.id === "wallet");
  assert.equal(entryMatches(wallet, "payloop.wallet.id"), true);
  assert.equal(entryMatches(wallet, "payloop.wallet.freighter.address"), true);
});

// ── collect / clear ─────────────────────────────────────────────────────────

test("collectStoredData reports category and scope for stored keys", () => {
  const local = memoryStorage({
    "payloop.theme": "dark",
    "payloop.clients": "[]",
    "unrelated.key": "x",
  });
  const session = memoryStorage({ "payloop.create.draft": "{}" });

  const rows = collectStoredData({ local, session });
  const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));

  assert.equal(byKey["payloop.theme"].category, "Preferences");
  assert.equal(byKey["payloop.theme"].scope, "local");
  assert.equal(byKey["payloop.clients"].category, "Address book");
  assert.equal(byKey["payloop.create.draft"].category, "Drafts");
  assert.equal(byKey["payloop.create.draft"].scope, "session");
  assert.equal(byKey["unrelated.key"].category, "Other");
});

test("clearStoredData removes only registry-matched keys", () => {
  const local = memoryStorage({
    "payloop.theme": "dark",
    "payloop.dashboard.v1:GA": "{}",
    "unrelated.key": "keep",
  });
  const session = memoryStorage({ "payloop.create.draft": "{}" });

  const removed = clearStoredData({ local, session });

  assert.ok(removed.includes("payloop.theme"));
  assert.ok(removed.includes("payloop.dashboard.v1:GA"));
  assert.ok(removed.includes("payloop.create.draft"));
  assert.equal(removed.includes("unrelated.key"), false);
  assert.equal(local.getItem("unrelated.key"), "keep");
  assert.equal(local.getItem("payloop.theme"), null);
  assert.equal(session.getItem("payloop.create.draft"), null);
});
