import { useRef, useSyncExternalStore } from "react"

type Store<T> = { getState: () => T; subscribe: (fn: () => void) => () => void }

/** Subscribes a component to a controller store (see src/core/store.js). */
export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState)
}

/** Keep unchanged scalar selections from rerendering the surrounding page on byte progress. */
export function useStoreValue<T,V>(store:Store<T>, select:(state:T)=>V):V {
  const selector=useRef(select);selector.current=select
  const snapshot=()=>selector.current(store.getState())
  return useSyncExternalStore(store.subscribe,snapshot,snapshot)
}
