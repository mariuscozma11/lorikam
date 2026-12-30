"use client"

import { usePathname } from "next/navigation"
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"

type CountUpdate = { pathname: string; count: number | null }
const CartCountContext = createContext<{
  pendingUpdate: CountUpdate | null
  publishCount: (count: number | null) => void
  acknowledgeCount: (count: number) => void
} | null>(null)

export function CartCountProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [update, setUpdate] = useState<CountUpdate | null>(null)

  useEffect(() => {
    setUpdate(current => current?.pathname === pathname ? current : null)
  }, [pathname])

  const publishCount = useCallback((count: number | null) => {
    if (window.location.pathname === pathname) setUpdate({ pathname, count })
  }, [pathname])

  const acknowledgeCount = useCallback((count: number | null) => {
    setUpdate(current => current?.pathname === pathname && current.count === count ? null : current)
  }, [pathname])

  const pendingUpdate = update?.pathname === pathname ? update : null
  const context = useMemo(() => ({ pendingUpdate, publishCount, acknowledgeCount }),
    [pendingUpdate, publishCount, acknowledgeCount])

  return <CartCountContext.Provider value={context}>{children}</CartCountContext.Provider>
}

export const useCartCount = () => useContext(CartCountContext)
