import { useSyncExternalStore } from "react";

/** A small observable value, readable from React and from plain code. */
export function createStore<T extends object>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const get = () => value;
  return {
    get,
    subscribe,
    set(change: Partial<T>) {
      value = { ...value, ...change };
      listeners.forEach((listener) => listener());
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

export type Store<T extends object> = ReturnType<typeof createStore<T>>;
