export function getSafeSessionStorageItem(key: string): string | null {
  try {
    return typeof window === "undefined"
      ? null
      : window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setSafeSessionStorageItem(key: string, value: string): void {
  try {
    if (typeof window !== "undefined")
      window.sessionStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
}

export function removeSafeSessionStorageItem(key: string): void {
  try {
    if (typeof window !== "undefined") window.sessionStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
}

export function getSafeLocalStorageItem(key: string): string | null {
  try {
    return typeof window === "undefined"
      ? null
      : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setSafeLocalStorageItem(key: string, value: string): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
  } catch {
    // Storage can be full or unavailable.
  }
}

export function removeSafeLocalStorageByPrefix(prefix: string): void {
  try {
    if (typeof window === "undefined") return;
    const store = window.localStorage;
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
    for (const key of keys) {
      if (key?.startsWith(prefix)) store.removeItem(key);
    }
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
}

export function removeSafeLocalStorageItem(key: string): void {
  try {
    if (typeof window !== "undefined") window.localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
}
