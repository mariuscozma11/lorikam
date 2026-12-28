
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { websiteOrderAccess } from "@lib/util/lrk-website"
import { pickupLocation } from "@lib/util/checkout-handoff"
import GuestProgress from "./progress"

export const metadata: Metadata = {
  title: "Progresul comenzii",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

export const dynamic = "force-dynamic"

export default function GuestOrderProgressPage() {
  if (!websiteOrderAccess()) notFound()
  return <div className="content-container py-12"><GuestProgress location={pickupLocation()} /></div>
}
