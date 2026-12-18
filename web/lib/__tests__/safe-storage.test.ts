import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getSafeSessionStorageItem,
  removeSafeSessionStorageItem,
  setSafeSessionStorageItem,
} from "../safe-storage";

// These helpers run on every page, so they must never throw (#305).

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => (data.has(key) ? data.get(key)! : null),
    key: (index) => Array.from(data.keys())[index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  };
}

function throwingStorage(error: unknown): Storage {
  const fail = () => {
    throw error;
  };
  return {
    length: 0,
    clear: fail,
    getItem: fail,
    key: fail,
    removeItem: fail,
    setItem: fail,
  };
}

function stubWindow(sessionStorage: Storage) {
  vi.stubGlobal("window", { sessionStorage });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("safe-storage with working storage", () => {
  it("round-trips a value through set, get and remove", () => {
    stubWindow(memoryStorage());

    setSafeSessionStorageItem("draft", "hello");
    expect(getSafeSessionStorageItem("draft")).toBe("hello");

    removeSafeSessionStorageItem("draft");
    expect(getSafeSessionStorageItem("draft")).toBeNull();
  });

  it("returns null for a missing key", () => {
    stubWindow(memoryStorage());
    expect(getSafeSessionStorageItem("missing")).toBeNull();
  });
});

describe("safe-storage without a window (server rendering)", () => {
  it("returns null and does nothing instead of throwing", () => {
    expect(typeof window).toBe("undefined");
    expect(getSafeSessionStorageItem("draft")).toBeNull();
    expect(() => setSafeSessionStorageItem("draft", "x")).not.toThrow();
    expect(() => removeSafeSessionStorageItem("draft")).not.toThrow();
  });
});

describe("safe-storage with a throwing storage stub", () => {
  it("never throws when every storage call throws", () => {
    stubWindow(throwingStorage(new Error("storage disabled")));

    expect(getSafeSessionStorageItem("draft")).toBeNull();
    expect(() => setSafeSessionStorageItem("draft", "x")).not.toThrow();
    expect(() => removeSafeSessionStorageItem("draft")).not.toThrow();
  });

  it("never throws when merely accessing sessionStorage throws (blocked cookies)", () => {
    const blocked = {};
    Object.defineProperty(blocked, "sessionStorage", {
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
    vi.stubGlobal("window", blocked);

    expect(getSafeSessionStorageItem("draft")).toBeNull();
    expect(() => setSafeSessionStorageItem("draft", "x")).not.toThrow();
    expect(() => removeSafeSessionStorageItem("draft")).not.toThrow();
  });

  it("swallows non-Error throw values too", () => {
    stubWindow(throwingStorage("boom"));
    expect(getSafeSessionStorageItem("draft")).toBeNull();
    expect(() => setSafeSessionStorageItem("draft", "x")).not.toThrow();
  });
});

describe("safe-storage quota errors", () => {
  it("ignores QuotaExceededError on write and keeps earlier values readable", () => {
    const storage = memoryStorage();
    storage.setItem("existing", "kept");
    storage.setItem = () => {
      throw new DOMException("Storage quota exceeded", "QuotaExceededError");
    };
    stubWindow(storage);

    expect(() => setSafeSessionStorageItem("big", "x".repeat(10_000))).not.toThrow();
    expect(getSafeSessionStorageItem("big")).toBeNull();
    expect(getSafeSessionStorageItem("existing")).toBe("kept");
  });

  it("ignores the legacy Firefox NS_ERROR_DOM_QUOTA_REACHED error", () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new DOMException("Persistent storage maximum size reached", "NS_ERROR_DOM_QUOTA_REACHED");
    };
    stubWindow(storage);

    expect(() => setSafeSessionStorageItem("big", "x")).not.toThrow();
  });
});
