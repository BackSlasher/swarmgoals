// Persistent player data (saved code, breakpoints, level progress) goes
// through one small interface, so the backend can be swapped later (Steam
// Cloud, a server) without touching the callers. Values are JSON.
//
// A store never throws: missing, corrupt or unavailable data reads as null,
// and failed writes (quota, storage disabled) are dropped.

export interface JsonStore {
  get<T = unknown>(key: string): T | null;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

/** The localStorage shape (also handy for fakes in tests). */
export interface KeyValueBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** JSON over a string key-value backend such as localStorage. null backend = nothing persists. */
export class KeyValueJsonStore implements JsonStore {
  constructor(private readonly backend: KeyValueBackend | null) {}

  get<T = unknown>(key: string): T | null {
    try {
      const raw = this.backend?.getItem(key);
      return raw === null || raw === undefined ? null : (JSON.parse(raw) as T);
    } catch {
      return null;
    }
  }

  set(key: string, value: unknown): void {
    try {
      this.backend?.setItem(key, JSON.stringify(value));
    } catch {
      /* quota exceeded or storage disabled: keep working without persistence */
    }
  }

  remove(key: string): void {
    try {
      this.backend?.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

/** In-memory store (tests, or when no persistent storage is available). Values are copied. */
export class MemoryStore implements JsonStore {
  readonly data = new Map<string, string>();

  get<T = unknown>(key: string): T | null {
    const raw = this.data.get(key);
    return raw === undefined ? null : (JSON.parse(raw) as T);
  }

  set(key: string, value: unknown): void {
    this.data.set(key, JSON.stringify(value));
  }

  remove(key: string): void {
    this.data.delete(key);
  }
}

function localStorageBackend(): KeyValueBackend | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null; // e.g. storage disabled by privacy settings
  }
}

let defaultStore: JsonStore | null = null;

/** The app-wide store: localStorage in the browser, memory elsewhere. */
export function appStore(): JsonStore {
  if (!defaultStore) {
    const ls = localStorageBackend();
    defaultStore = ls ? new KeyValueJsonStore(ls) : new MemoryStore();
  }
  return defaultStore;
}

/** Plug in another backend (call before the UI starts). */
export function setAppStore(store: JsonStore): void {
  defaultStore = store;
}
