import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, getToken, setToken, setUnauthorizedHandler } from './api'
import { signInWithWallet } from './wallet'
import type { AuthResult, User } from './api'

interface AuthState {
  user: User | null
  loading: boolean
  signIn: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(() => getToken() !== null)

  // Restore the session from a saved token. An invalid token is cleared by the API client.
  useEffect(() => {
    if (!getToken()) return
    let active = true
    api.me()
      .then((me) => active && setUser(me.kind === 'user' ? me.user : null))
      .catch(() => active && setUser(null))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [])

  // Any 401 on a later request signs the user out.
  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null))
    return () => setUnauthorizedHandler(undefined)
  }, [])

  const accept = useCallback((result: AuthResult) => {
    setToken(result.token)
    setUser(result.user)
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      signIn: () =>
        signInWithWallet(async (address, sign) => {
          const challenge = await api.authNonce(address)
          const signature = await sign(challenge.message)
          accept(await api.authVerify({ nonce: challenge.nonce, signature }))
        }),
      signOut: async () => {
        try {
          await api.logout()
        } catch {
          // The token may already be invalid. Clear it locally either way.
        }
        setToken(null)
        setUser(null)
      },
    }),
    [user, loading, accept],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

export function useUser(): User {
  const { user } = useAuth()
  if (!user) throw new Error('useUser requires a signed-in user')
  return user
}
