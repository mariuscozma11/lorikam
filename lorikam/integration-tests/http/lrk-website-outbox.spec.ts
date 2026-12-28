
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { claimCheckout, pg, registerCheckout, resumeCheckout, settleCheckout, table } from "../../src/integrations/lrk-website/outbox"

jest.setTimeout(180_000)

medusaIntegrationTestRunner({
  inApp: true,
  testSuite: ({ getContainer }) => {
    it.each([
      {
        direction: "same cart with different references",
        entries: [{ id: "cart_same", payment_reference: "pi_left" }, { id: "cart_same", payment_reference: "pi_right" }],
        message: "Coșul este deja asociat",
      },
      {
        direction: "same reference with different carts",
        entries: [{ id: "cart_left", payment_reference: "pi_same" }, { id: "cart_right", payment_reference: "pi_same" }],
        message: "Autorizarea este deja asociată",
      },
    ])("preserves one association for concurrent registrations with $direction", async ({ entries, message }) => {
      const container = getContainer()
      const db = pg(container)
      const register = ({ id, payment_reference }: typeof entries[number]) => registerCheckout(container, id, payment_reference)
      const results = await Promise.allSettled(entries.map(register))
      expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1)
      const winnerIndex = results.findIndex(result => result.status === "fulfilled")
      const winner = entries[winnerIndex]
      const loserIndex = 1 - winnerIndex
      expect(results[loserIndex]).toMatchObject({
        status: "rejected",
        reason: { type: "invalid_data", message: expect.stringContaining(message) },
      })
      const associations = () => db(table).whereIn("id", entries.map(entry => entry.id))
        .orWhereIn("payment_reference", entries.map(entry => entry.payment_reference))
        .select("id", "payment_reference", "stage")
      expect(await associations()).toEqual([{ ...winner, stage: "waiting_order" }])
      await db(table).where(winner).update({ stage: "monitor" })
      await Promise.all([register(winner), register(winner)])
      await expect(register(entries[loserIndex])).rejects.toThrow(message)
      expect(await associations()).toEqual([{ ...winner, stage: "monitor" }])
    })

    it("leases each row once, prioritizes new work and recovers after a worker stops", async () => {
      const container = getContainer()
      const db = pg(container)
      await Promise.all([
        registerCheckout(container, "cart_active", "pi_active"),
        registerCheckout(container, "cart_active", "pi_active"),
      ])
      expect(await db(table).where({ id: "cart_active" }).orWhere({ payment_reference: "pi_active" })
        .select("id", "payment_reference", "stage")).toEqual([
        { id: "cart_active", payment_reference: "pi_active", stage: "waiting_order" },
      ])
      await expect(registerCheckout(container, "cart_active", "pi_other")).rejects.toThrow("deja asociat")
      await expect(registerCheckout(container, "cart_other", "pi_active")).rejects.toThrow()
      await registerCheckout(container, "cart_monitor", "pi_monitor")
      await db(table).where({ id: "cart_monitor" }).update({ stage: "monitor", next_attempt_at: new Date(0) })

      const attempts = await Promise.all([claimCheckout(db), claimCheckout(db)])
      const lease = attempts.find(Boolean)!
      expect(attempts.filter(Boolean)).toHaveLength(1)
      expect(lease.id).toBe("cart_active")
      const monitor = await claimCheckout(db, true)
      expect(monitor?.id).toBe("cart_monitor")
      expect(await claimCheckout(db)).toBeUndefined()
      await db(table).where({ id: lease.id }).update({ lease_until: new Date(0) })

      const replacement = await claimCheckout(pg(getContainer()))
      expect(replacement?.id).toBe(lease.id)
      expect(replacement?.lease).not.toBe(lease.lease)
      await settleCheckout(db, lease, { stage: "paid" })
      expect((await db(table).where({ id: lease.id }).first()).stage).toBe("waiting_order")
      await settleCheckout(db, replacement!, { stage: "paid", processor: { imported: true } })
      expect(await db(table).where({ id: lease.id }).first()).toMatchObject({
        stage: "paid", lease: null, processor: { imported: true },
      })
      await db(table).where({ id: lease.id }).update({
        stage: "incident", incident: "temporary", processor: { imported: true, resumeStage: "paid" },
      })
      const restarts = await Promise.all([resumeCheckout(db, lease.id), resumeCheckout(db, lease.id)])
      expect(restarts.sort()).toEqual([false, true])
      expect(await db(table).where({ id: lease.id }).first()).toMatchObject({
        stage: "paid", incident: null, attempts: 0, processor: { imported: true },
      })
      await db(table).where({ id: lease.id }).update({ stage: "rejected" })
      expect(await resumeCheckout(db, lease.id)).toBe(false)
    })
  },
})
