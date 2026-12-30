"use client"

import { usePathname } from "next/navigation"
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"

type CountUpdate = { pathname: string; count: number }
const CartCountContext = createContext<{
  pendingCount: number | null
  publishCount: (count: number) => void
  acknowledgeCount: (count: number) => void
} | null>(null)

export function CartCountProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [update, setUpdate] = useState<CountUpdate | null>(null)

  useEffect(() => {
    setUpdate(current => current?.pathname === pathname ? current : null)
  }, [pathname])

  const publishCount = useCallback((count: number) => {
    if (window.location.pathname === pathname) setUpdate({ pathname, count })
  }, [pathname])

  const acknowledgeCount = useCallback((count: number) => {
    setUpdate(current => current?.pathname === pathname && current.count === count ? null : current)
  }, [pathname])

  const pendingCount = update?.pathname === pathname ? update.count : null
  const context = useMemo(() => ({ pendingCount, publishCount, acknowledgeCount }),
    [pendingCount, publishCount, acknowledgeCount])

  return <CartCountContext.Provider value={context}>{children}</CartCountContext.Provider>
}

export const useCartCount = () => useContext(CartCountContext)
