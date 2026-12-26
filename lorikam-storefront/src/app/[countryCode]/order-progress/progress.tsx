
"use client"

import { guestWebsiteProgress, type WebsiteProgress } from "@lib/data/lrk-orders"
import OrderProgress from "@modules/order/components/website-progress"
import { useEffect, useState } from "react"

export default function GuestProgress() {
  const [progress, setProgress] = useState<WebsiteProgress | null | undefined>()
  useEffect(() => {
    const token = window.location.hash.slice(1)
    if (!token) {
      setProgress(null)
      return
    }
    void guestWebsiteProgress(token).then(setProgress).catch(() => setProgress(null))
  }, [])
  if (progress === undefined) return <p>Se încarcă progresul comenzii…</p>
  if (!progress) return <p>Acest link nu este disponibil sau a expirat.</p>
  return <OrderProgress progress={progress} />
}
