import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from './api'

export interface AsyncState<T> {
  data: T | undefined
  error: Error | undefined
  loading: boolean
  reload: () => void
}

interface Settled<T> {
  key: string
  error?: Error
  data?: T
}

// Runs an async loader whenever deps change. Keeps the last good data while a reload is in flight.
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [tick, setTick] = useState(0)
  const [settled, setSettled] = useState<Settled<T>>()
  const [data, setData] = useState<T>()
  const loaderRef = useRef(loader)
  const key = `${JSON.stringify(deps)}#${tick}`

  useEffect(() => {
    loaderRef.current = loader
  })

  useEffect(() => {
    const ctrl = new AbortController()
    loaderRef.current()
      .then((value) => {
        if (ctrl.signal.aborted) return
        setData(value)
        setSettled({ key, data: value })
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return
        setSettled({ key, error: e instanceof Error ? e : new Error('Request failed.') })
      })
    return () => ctrl.abort()
  }, [key])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  const current = settled?.key === key
  return { data, error: current ? settled.error : undefined, loading: !current, reload }
}

export function errorMessage(e: unknown): string {
  return e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong.'
}
