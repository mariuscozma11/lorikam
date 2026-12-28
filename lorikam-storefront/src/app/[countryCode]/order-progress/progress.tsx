
"use client"

import { guestWebsiteProgress, type WebsiteProgress } from "@lib/data/lrk-orders"
import OrderProgress from "@modules/order/components/website-progress"
import type { pickupLocation } from "@lib/util/checkout-handoff"
import { useEffect, useRef, useState } from "react"

export default function GuestProgress({ location }: { location: ReturnType<typeof pickupLocation> }) {
  const [progress, setProgress] = useState<WebsiteProgress | null | undefined>()
  const activeToken = useRef("")
  useEffect(() => {
    const key = "lorikam:guest-order-progress"
    let request = 0

    const loadProgress = async () => {
      const current = ++request
      const fragment = window.location.hash.slice(1)
      if (fragment) window.history.replaceState(window.history.state, "", window.location.pathname)
      let token = fragment || activeToken.current
      try {
        if (fragment) window.sessionStorage.setItem(key, fragment)
        else if (!token) token = window.sessionStorage.getItem(key) ?? ""
      } catch {
        // The private link still works when browser storage is disabled.
      }
      activeToken.current = token
      if (!token) {
        setProgress(null)
        return
      }
      setProgress(undefined)
      const result = await guestWebsiteProgress(token).catch(() => null)
      if (current !== request) return
      if (!result) {
        activeToken.current = ""
        try {
          window.sessionStorage.removeItem(key)
        } catch {}
      }
      setProgress(result)
    }

    const onHashChange = () => { void loadProgress() }
    onHashChange()
    window.addEventListener("hashchange", onHashChange)
    return () => {
      request++
      window.removeEventListener("hashchange", onHashChange)
    }
  }, [])
  if (progress === undefined) return <p>Se încarcă progresul comenzii…</p>
  if (!progress) return <p>Acest link nu este disponibil sau a expirat.</p>
  return <OrderProgress progress={progress} location={location} />
}
