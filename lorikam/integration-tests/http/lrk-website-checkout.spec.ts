
import { createServer } from "node:http"
import { measureCheckout } from "../support/measure-checkout"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils"
import { updateProductsWorkflow, updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows"
import seedStore from "../../src/scripts/seed"
import { syncLrkCatalog } from "../../src/integrations/lrk-catalog/sync"
import { lrkClient } from "../../src/integrations/lrk-website/client"
import { guestToken } from "../../src/integrations/lrk-website/guest"
import { orderFromCart } from "../../src/integrations/lrk-website/order"
import { pg, settleCheckout, table, type CheckoutRow } from "../../src/integrations/lrk-website/outbox"
import { runStage } from "../../src/integrations/lrk-website/worker"
import type { StripeIntent } from "../../src/integrations/lrk-website/stripe"

const mockIntents = new Map<string, StripeIntent & { client_secret: string }>()
const mockCaptures: string[] = []
const mockTrace: string[] = []
const mockStripeCustomers: string[] = []

jest.mock("@medusajs/payment-stripe/dist/services/stripe-provider", () => {
  const actual = jest.requireActual("@medusajs/payment-stripe/dist/services/stripe-provider")
  const StripeProvider = actual.default ?? actual
  class SimulatedStripeProvider extends StripeProvider {
    constructor(...args: unknown[]) {
      super(...args)
      this.stripe_ = {
        customers: {
          create: async (customer: { email: string }) => {
            mockStripeCustomers.push(customer.email)
            return { ...customer, id: "cus_stripe_synthetic_" + mockStripeCustomers.length }
          },
        },
        paymentIntents: {
          create: async (input: StripeIntent) => {
            const id = "pi_roadmap_" + (mockIntents.size + 1)
            const data = { ...input, id, status: "requires_payment_method", amount_capturable: 0,
              amount_received: 0, client_secret: id + "_secret_synthetic" }
            mockIntents.set(id, data)
            return structuredClone(data)
          },
          retrieve: async (id: string) => structuredClone(mockIntents.get(id)),
          update: async (id: string, input: Partial<StripeIntent>) => {
            const data = mockIntents.get(id)!
            Object.assign(data, input)
            return structuredClone(data)
          },
          capture: async (id: string) => {
            const data = mockIntents.get(id)!
            if (data.status !== "requires_capture") throw new Error("Intent not capturable")
            mockCaptures.push(id)
            mockTrace.push("stripe-capture")
            Object.assign(data, { status: "succeeded", amount_received: data.amount, amount_capturable: 0 })
            return structuredClone(data)
          },
          cancel: async (id: string) => {
            const data = mockIntents.get(id)!
            data.status = "canceled"
            return structuredClone(data)
          },
        },
      }
    }
  }
  return { __esModule: true, default: SimulatedStripeProvider }
})

const fakeToken = "synthetic-website-test-token-1234567890"
const version = "1".repeat(64)
const catalog = { revision: "synthetic-1", listings: [{
  id: "synthetic_website", type: "product", title: "Produs sintetic", published: true,
  variants: [{ id: version, productId: "qa_product", code: "QA", model: "Tricou", gender: "Unisex",
    color: "Alb", size: "M", material: "", contentVersion: version, personalizationFields: ["name"] }],
}]}
const address = { first_name: "Client", last_name: "QA", address_1: "Strada QA 10", city: "Timișoara",
  province: "Timiș", postal_code: "300001", country_code: "ro", phone: "0700000000" }

jest.setTimeout(180_000)
process.env.STRIPE_API_KEY = "sk_test_only_synthetic_roadmap"
process.env.LRK_WEBSITE_CHECKOUT_ENABLED = "true"
process.env.JWT_SECRET = "synthetic-jwt-key-for-medusa-website-http-test"

medusaIntegrationTestRunner({
  inApp: true,
  testSuite: ({ api, getContainer }) => {
    it.each([
      { account: false, label: "places a guest order through the Store API and captures only after simulated LRK acceptance" },
      { account: true, label: "checks out as an authenticated customer and limits progress to the order owner" },
      { account: false, label: "does not capture an authorization when LRK rejects the order", rejectImport: true },
    ])("$label", async scenario => {
      const { account } = scenario
      const rejectImport = "rejectImport" in scenario && scenario.rejectImport
      mockIntents.clear()
      mockCaptures.length = 0
      mockTrace.length = 0
      mockStripeCustomers.length = 0
      const imports = new Map<string, any>()
      const refundEvents = new Map<string, number>()
      const importRequests: unknown[] = []
      const progressReads: string[] = []
      const remote = createServer(async (req, res) => {
        if (req.headers.authorization !== "Bearer " + fakeToken) { res.writeHead(401).end(); return }
        const requestUrl = new URL(req.url!, "http://127.0.0.1")
        const path = requestUrl.pathname.split("/").at(-1)
        res.setHeader("Content-Type", "application/json")
        if (path === "catalog") { res.end(JSON.stringify(catalog)); return }
        if (path === "capabilities") { res.end(JSON.stringify({ version: 2, features: ["billing", "invoice", "refunds"] })); return }
        if (path === "progress") {
          progressReads.push(requestUrl.searchParams.get("externalId") ?? "")
          res.end(JSON.stringify({ status: "Plasată", stages: [{ label: "Plasată", state: "current" }] }))
          return
        }
        if (path === "invoice" && imports.has(requestUrl.searchParams.get("externalId") ?? "")) {
          res.end(JSON.stringify({ invoice: { id: "inv_synthetic", series: "LRK", number: 42, revision: 1 } }))
          return
        }
        if (path === "pdf" && imports.has(requestUrl.searchParams.get("externalId") ?? "") &&
            requestUrl.searchParams.get("invoiceId") === "inv_synthetic" && requestUrl.searchParams.get("revision") === "1") {
          res.setHeader("Content-Type", "application/pdf")
          res.end("%PDF-1.7 synthetic")
          return
        }
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const entry = JSON.parse(Buffer.concat(chunks).toString())
        if (path === "orders") {
          importRequests.push(entry)
          if (rejectImport) { res.writeHead(409).end("{}"); return }
          mockTrace.push("lrk-import")
          const existed = imports.has(entry.externalId)
          imports.set(entry.externalId, entry)
          res.writeHead(existed ? 200 : 201).end(JSON.stringify({
            id: "lrk_synthetic", externalId: entry.externalId, payment: entry.payment,
          }))
          return
        }
        if (path === "refunds") {
          const previous = refundEvents.get(entry.eventId)
          if (previous !== undefined && previous !== entry.amountCents) { res.writeHead(409).end("{}"); return }
          refundEvents.set(entry.eventId, entry.amountCents)
          res.end("{}")
          return
        }
        if (path === "payment") {
          mockTrace.push("lrk-" + entry.status)
          res.end("{}")
          return
        }
        res.writeHead(404).end("{}")
      })
      await new Promise<void>(resolve => remote.listen(0, "127.0.0.1", resolve))
      const bind = remote.address()
      if (!bind || typeof bind === "string") throw new Error("No simulated LRK listener address")
      const origin = "http://127.0.0.1:" + bind.port
      process.env.LRK_MANAGEMENT_URL = origin
      process.env.LRK_WEBSITE_INTEGRATION_TOKEN = fakeToken
      try {
        const container = getContainer()
        await seedStore({ container, args: [] })
        const db = pg(container)
        const measure = measureCheckout(db, rejectImport ? "refusal" : account ? "account" : "guest")
        const [region] = await container.resolve(Modules.REGION).listRegions({ currency_code: "ron" })
        const [key] = await container.resolve(Modules.API_KEY).listApiKeys({ type: "publishable" })
        const taxProvider = await db("tax_provider").where({ id: "tp_system" }).first("id")
        if (!taxProvider) throw new Error("Missing Medusa system tax provider for the checkout fixture")
        const [taxRegion] = await db("tax_region").where({ country_code: "ro" })
          .update({ provider_id: taxProvider.id }).returning("id")
        await container.resolve(Modules.TAX).createTaxRates({
          tax_region_id: taxRegion.id, name: "TVA 21% QA", code: "QA21", rate: 21, is_default: true,
        })
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.REGION]: { region_id: region.id }, [Modules.PAYMENT]: { payment_provider_id: "pp_stripe_stripe" },
        })
        const publicHeaders = { "x-publishable-api-key": key.token }
        const createAccount = async (email: string) => {
          const credentials = { email, password: "synthetic-website-account" }
          const registration = await api.post("/auth/customer/emailpass/register", credentials)
          const { data: { customer } } = await api.post("/store/customers", {
            email, first_name: address.first_name, last_name: address.last_name,
          }, { headers: { ...publicHeaders, Authorization: "Bearer " + registration.data.token } })
          const login = await api.post("/auth/customer/emailpass", credentials)
          return { customer, headers: { ...publicHeaders, Authorization: "Bearer " + login.data.token } }
        }
        const signedIn = account ? await createAccount("checkout-owner@example.test") : undefined
        const headers = signedIn?.headers ?? publicHeaders
        const post = async (url: string, body: unknown) => {
          try { return await api.post(url, body, { headers }) }
          catch (error: any) {
            if (error.response?.status >= 500) throw new Error(url + ": " + JSON.stringify(error.response.data), { cause: error })
            throw error
          }
        }
        const get = (url: string) => api.get(url, { headers })
        const imported = await syncLrkCatalog(container)
        const product = await container.resolve(Modules.PRODUCT).retrieveProduct(imported.products[0].id, { relations: ["variants"] })
        await updateProductVariantsWorkflow(container).run({ input: { product_variants: [
          { id: product.variants[0].id, prices: [{ currency_code: "ron", amount: 80 }] },
        ] } })
        await updateProductsWorkflow(container).run({ input: { products: [{ id: product.id, status: ProductStatus.PUBLISHED }] } })
        const seeded = await post("/store/carts", {
          region_id: region.id, items: [{ variant_id: product.variants[0].id, quantity: 1 }],
        })
        expect(seeded.data.cart.items[0].metadata.lrk_website.listingId).toBe("synthetic_website")
        const { data: { cart } } = await post("/store/carts", {
          region_id: region.id, ...(signedIn ? {} : { email: "guest@example.test" }),
          billing_address: { ...address, phone: "" }, shipping_address: { ...address, phone: "" },
        })
        if (signedIn) {
          expect(cart.customer.id).toBe(signedIn.customer.id)
          expect(cart.email).toBe(signedIn.customer.email)
        }
        const itemResult = await post("/store/carts/" + cart.id + "/line-items", {
          variant_id: product.variants[0].id, quantity: 1,
          metadata: { lrk_website: { listingId: "forged" }, customizations: { name: "QA" } },
        })
        expect(itemResult.data.cart.items[0].metadata.lrk_website).toMatchObject({
          listingId: "synthetic_website", contentVersion: version, personalization: { name: "QA" },
        })
        const shippingType = await db("shipping_option_type").where({ code: "standard" }).first("id")
        if (!shippingType) throw new Error("Missing seeded shipping type")
        await db("shipping_option_type").where({ id: shippingType.id }).update({ code: "pickup" })
        const delivery = await get("/store/shipping-options?cart_id=" + cart.id)
        expect(delivery.data.shipping_options.length).toBeGreaterThan(0)
        const option = delivery.data.shipping_options[0]
        expect(option.type.code).toBe("pickup")
        expect(option.service_zone.fulfillment_set.type).toBe("shipping")
        await post("/store/carts/" + cart.id + "/shipping-methods", { option_id: option.id, data: { lorikam_handoff: "delivery" } })
        const selected = await db("cart_shipping_method").where({ cart_id: cart.id }).first("data")
        expect(selected?.data?.lorikam_handoff).toBe("pickup")
        const collection = await post("/store/payment-collections", { cart_id: cart.id })
        const sessions = "/store/payment-collections/" + collection.data.payment_collection.id + "/payment-sessions"
        await expect(post(sessions, { provider_id: "pp_system_default" })).rejects.toMatchObject({ response: { status: 400 } })
        await expect(post(sessions, { provider_id: "pp_stripe_stripe" })).rejects.toMatchObject({ response: { status: 400 } })
        expect(mockIntents.size).toBe(0)
        await post("/store/carts/" + cart.id, { shipping_address: { ...address, phone: "0712 abc 678" } })
        await expect(post(sessions, { provider_id: "pp_stripe_stripe" })).rejects.toMatchObject({ response: { status: 400 } })
        expect(mockIntents.size).toBe(0)
        await post("/store/carts/" + cart.id, { shipping_address: { ...address, phone: "+40 712 345 678" } })
        await post(sessions, { provider_id: "pp_stripe_stripe" })
        expect((await measure("verify", () => post("/store/lrk-checkout/carts/" + cart.id + "/verify", {}))).data.ready).toBe(true)
        if (signedIn) expect(mockStripeCustomers).toEqual([signedIn.customer.email])
        const [intent] = [...mockIntents.values()]
        expect(intent).toMatchObject({ currency: "ron", capture_method: "manual", payment_method_types: ["card"] })
        intent.status = "requires_capture"
        intent.amount_capturable = intent.amount
        const completion = await measure("complete", () => post("/store/carts/" + cart.id + "/complete", {}))
        expect(completion.data.type).toBe("order")
        const id = completion.data.order.id
        if (signedIn) {
          expect((await db("order").where({ id }).first("customer_id"))?.customer_id).toBe(signedIn.customer.id)
        }
        expect(mockCaptures).toHaveLength(0)
        const stored = await db<CheckoutRow>(table).where({ id: cart.id }).first()
        if (!stored) throw new Error("No checkout snapshot")
        const linked = await orderFromCart(container, cart.id, intent.id)
        expect(linked?.payload).toMatchObject({ externalId: id, payment: { status: "authorized", reference: intent.id } })
        if (signedIn) expect(linked?.hasAccount).toBe(true)
        const fakeStripe = { intent: async (ref: string) => structuredClone(mockIntents.get(ref)!), refunds: async () => [] }
        const management = lrkClient({ origin, token: fakeToken })
        if (signedIn) {
          // A client can lose the successful HTTP response and repeat completion.
          const replay = await post("/store/carts/" + cart.id + "/complete", {})
          expect(replay.data.order.id).toBe(id)
          expect(await db("order_cart").where({ cart_id: cart.id }).pluck("order_id")).toEqual([id])
          expect(mockIntents.size).toBe(1)
          expect(mockCaptures).toHaveLength(0)
        }
        // Re-read the same checkout document between steps, as the worker does after a restart.
        for (const stage of ["waiting_order", "import", "import", "capture", "paid"] as const) {
          const pending = await db<CheckoutRow>(table).where({ id: cart.id }).first()
          expect(pending?.stage).toBe(stage)
          const sending = stage === "import" && pending?.processor?.importAttempted
          if (sending && signedIn) {
            // LRK accepted, but the worker stopped before persisting the receipt.
            const lost = await runStage(container, pending!, management, fakeStripe)
            expect(lost.stage).toBe("capture")
            expect(mockCaptures).toHaveLength(0)
            expect(await db<CheckoutRow>(table).where({ id: cart.id }).first()).toEqual(pending)
          }
          const change = await measure(sending ? "import-send" : stage, () => runStage(container, pending!, management, fakeStripe))
          await settleCheckout(db, pending!, change)
          if (sending && rejectImport) {
            expect(change).toMatchObject({ stage: "cancel", incident: "lrk_order_refused_409" })
            expect(importRequests).toHaveLength(1)
            expect(imports.size).toBe(0)
            expect(mockCaptures).toHaveLength(0)
            expect(intent.status).toBe("requires_capture")
            return
          }
        }
        expect(imports.size).toBe(1)
        expect(importRequests).toHaveLength(signedIn ? 2 : 1)
        if (signedIn) expect(importRequests[1]).toEqual(importRequests[0])
        expect(mockTrace).toEqual([...(signedIn ? ["lrk-import"] : []), "lrk-import", "stripe-capture", "lrk-paid"])
        expect(mockCaptures).toEqual([intent.id])
        expect(imports.get(id)).toMatchObject({
          buyer: { phone: "+40 712 345 678" }, delivery: { method: "pickup" },
          billing: { kind: "person", legalName: "Client QA" }, amounts: { currency: "RON", totalCents: intent.amount,
            itemsCents: 9680, shippingCents: 2420, taxCents: 2100, discountCents: 0 },
          items: [{ quantity: 1, totalCents: 9680, personalization: { name: "QA" } }],
        })
        expect(imports.get(id).delivery.address).toBeUndefined()
        const paid = await db<CheckoutRow>(table).where({ id: cart.id }).first()
        if (signedIn) {
          expect(imports.get(id).buyer.email).toBe(signedIn.customer.email)
          expect(paid).toMatchObject({
            order_id: id, stage: "confirmation", processor: { imported: true, hasAccount: true },
            guest_nonce: null, guest_expires_at: null,
          })
          expect(guestToken(paid!)).toBeUndefined()
          const notifications = jest.spyOn(container.resolve(Modules.NOTIFICATION), "createNotifications")
          const storefront = process.env.STOREFRONT_URL
          process.env.STOREFRONT_URL = "https://shop.example.test"
          try {
            for (let confirmation = 0; confirmation < 2; confirmation++) {
              const pending = await db<CheckoutRow>(table).where({ id: cart.id }).first()
              expect(pending?.stage).toBe("confirmation")
              await settleCheckout(db, pending!, await runStage(container, pending!, management, fakeStripe))
            }
            const sent = notifications.mock.calls
              .flatMap(([value]) => Array.isArray(value) ? value : [value])
              .filter(notification => notification.template === "order-placed")
            expect(sent).toHaveLength(1)
            expect(sent[0]).toMatchObject({
              to: signedIn.customer.email,
              channel: "email",
              data: { progress_url: "https://shop.example.test/ro/account/orders/details/" + id },
            })
            expect(await db<CheckoutRow>(table).where({ id: cart.id }).first()).toMatchObject({
              stage: "monitor", processor: { hasAccount: true, confirmationSent: true },
              guest_nonce: null, guest_expires_at: null,
            })
          } finally {
            notifications.mockRestore()
            if (storefront === undefined) delete process.env.STOREFRONT_URL
            else process.env.STOREFRONT_URL = storefront
          }
          const other = await createAccount("checkout-other@example.test")
          const progressPath = "/store/lrk-orders/" + id
          await expect(api.get(progressPath, { headers: publicHeaders })).rejects.toMatchObject({ response: { status: 401 } })
          await expect(api.get(progressPath, { headers: other.headers })).rejects.toMatchObject({ response: { status: 404 } })
          await expect(api.post("/store/lrk-orders/guest-progress", { token: id + "." + "a".repeat(43) }, {
            headers: publicHeaders,
          })).rejects.toMatchObject({ response: { status: 404 } })
          expect(progressReads).toEqual([])
          const ownerProgress = await get(progressPath)
          expect(ownerProgress.headers["cache-control"]).toBe("private, no-store")
          expect(ownerProgress.data.progress).toMatchObject({ status: "Plasată", stages: [{ label: "Plasată", state: "current" }] })
          expect(progressReads).toEqual([id])
          return
        }
        expect(paid).toMatchObject({ order_id: id, stage: "confirmation", processor: { imported: true, hasAccount: false } })
        expect(paid?.guest_nonce).toBeTruthy()
        await expect(get("/store/lrk-orders/" + id + "/invoice")).rejects.toMatchObject({ response: { status: 401 } })
        const progressUrl = "/store/lrk-orders/guest-progress"
        const token = guestToken(paid!)
        expect((await post(progressUrl, { token })).data.progress.status).toBe("Plasată")


        const auth = container.resolve(Modules.AUTH)
        const password = "synthetic-website-operator"
        const authenticate = async (actorType: "user" | "customer", actor: { id: string; email: string }) => {
          const credentials = { email: actor.email, password }
          const result = await auth.register("emailpass", { body: credentials, actor_type: actorType })
          expect(result.success).toBe(true)
          await auth.updateAuthIdentities({ id: result.authIdentity!.id, app_metadata: { [actorType + "_id"]: actor.id } })
          const login = await api.post("/auth/" + actorType + "/emailpass", credentials)
          return { ...headers, Authorization: "Bearer " + login.data.token }
        }
        const staff = await container.resolve(Modules.USER).createUsers({ email: "operator@example.test" })
        const staffHeaders = await authenticate("user", { id: staff.id, email: staff.email })
        const adminPath = "/admin/lrk-website/orders/" + id
        expect((await api.get(adminPath, { headers: staffHeaders })).data.guestLinkActive).toBe(true)
        await expect(api.post(adminPath + "/revoke-progress", {})).rejects.toMatchObject({ response: { status: 401 } })
        expect((await api.post(adminPath + "/revoke-progress", {}, { headers: staffHeaders })).status).toBe(204)
        await expect(post(progressUrl, { token })).rejects.toMatchObject({ response: { status: 404 } })
        expect((await api.get(adminPath, { headers: staffHeaders })).data.guestLinkActive).toBe(false)

        const customer = container.resolve(Modules.CUSTOMER)
        const owner = await customer.createCustomers({ email: "owner@example.test", has_account: true })
        const other = await customer.createCustomers({ email: "other@example.test", has_account: true })
        // Reassign the fixture to a known customer to test the account-download path separately from guest access.
        await db("order").where({ id }).update({ customer_id: owner.id })
        const ownerHeaders = await authenticate("customer", { id: owner.id, email: owner.email! })
        const otherHeaders = await authenticate("customer", { id: other.id, email: other.email! })
        const pdfUrl = "/store/lrk-orders/" + id + "/invoice"
        await expect(api.get(pdfUrl, { headers: otherHeaders })).rejects.toMatchObject({ response: { status: 404 } })
        const ownerDocument = await api.get(pdfUrl, { headers: ownerHeaders, responseType: "arraybuffer" })
        expect(ownerDocument.headers["cache-control"]).toBe("private, no-store")
        expect(ownerDocument.headers["content-type"]).toBe("application/pdf")
        expect(Buffer.from(ownerDocument.data).subarray(0, 5).toString()).toBe("%PDF-")
        // Simulate two successful installments before the first confirmation.
        // The guest fixture has already exercised revocation and document access.
        const installments = [
          { id: "re_w1_b", currency: "ron", status: "succeeded", amount: intent.amount - 5000, created: 2 },
          { id: "re_w1_a", currency: "ron", status: "succeeded", amount: 5000, created: 1 },
        ]
        const refundedStripe = { ...fakeStripe, refunds: async () => installments }
        for (const phase of ["mark", "refund", "replay"] as const) {
          const current = await db<CheckoutRow>(table).where({ id: cart.id }).first()
          expect(current?.stage).toBe(phase === "replay" ? "monitor" : "confirmation")
          const change = await measure(phase, () => runStage(container, current!, management, refundedStripe))
          await settleCheckout(db, current!, change)
          if (phase !== "mark") {
            expect(change.processor?.terminalStatus).toBe("refunded")
            expect(change.processor?.confirmationSent).not.toBe(true)
            expect(change.processor?.confirmationAttempts).toBeUndefined()
            expect(refundEvents.size).toBe(2)
            expect([...refundEvents.values()].reduce((a, b) => a + b, 0)).toBe(intent.amount)
          }
        }
        expect(mockCaptures).toEqual([intent.id])
      } finally {
        remote.closeAllConnections()
        await new Promise<void>(resolve => remote.close(() => resolve()))
      }
    })
  },
})
