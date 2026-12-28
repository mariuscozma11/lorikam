import { z } from "@medusajs/framework/zod"

const utc = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{3})?Z$/
const date = /^\d{4}-\d{2}-\d{2}$/
function validDate(value: string) {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value.slice(0, 10)
}

export function stageCutoff(env = process.env) {
  if (env.LRK_WEBSITE_STAGE_EMAIL_ENABLED !== "true") return
  const value = env.LRK_WEBSITE_STAGE_EMAIL_START_AT ?? ""
  if (utc.test(value) && validDate(value)) return new Date(value)
}

const sequence = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const stage = z.enum(["validated", "production", "packing", "ready", "completed", "cancelled"])
const event = z.object({
  eventId: z.string().regex(/^[a-f0-9]{64}$/),
  externalId: z.string().regex(/^order_[a-zA-Z0-9_]{1,110}$/),
  sequence: sequence.min(1),
  stage,
  occurredAt: z.string().regex(utc).refine(validDate),
  handoffMethod: z.enum(["pickup", "delivery"]),
  dueDate: z.string().regex(date).refine(validDate).optional(),
}).refine(value => value.stage !== "cancelled" || value.dueDate === undefined)
const page = z.object({
  version: z.literal(1),
  events: z.array(event).max(50),
  nextCursor: sequence,
  hasMore: z.boolean(),
})

export type StageEvent = z.infer<typeof event>
export type LrkStage = z.infer<typeof stage>

export function parseStagePage(payload: unknown, after: number) {
  const result = page.safeParse(payload)
  if (!result.success) throw new Error("stage_page_invalid")
  const data = result.data
  let cursor = after
  for (const entry of data.events) {
    if (entry.sequence <= cursor) throw new Error("stage_sequence_invalid")
    cursor = entry.sequence
  }
  if (data.nextCursor !== cursor || (data.hasMore && !data.events.length)) {
    throw new Error("stage_cursor_invalid")
  }
  return data
}

const rank = {
  "Plasată": 0, "Validată": 1, "În producție": 2, "În ambalare": 3,
  "Gata de livrare": 4, "Gata de ridicare": 4, "Finalizată": 5, "Anulată": 6,
}
const stageRank = { validated: 1, production: 2, packing: 3, ready: 4, completed: 5, cancelled: 6 }

export function stageDisposition(entry: Pick<StageEvent, "stage" | "handoffMethod">, progress: {
  status: string
  handoffMethod?: string | null
  stages: { label: string; state: string }[]
}) {
  const current = rank[progress.status as keyof typeof rank]
  if (current === undefined || progress.stages.filter(step => step.state === "current").length !== 1 ||
      !progress.stages.some(step => step.state === "current" && step.label === progress.status)) {
    return "inconsistent"
  }
  if (current > stageRank[entry.stage]) return "obsolete"
  if (current < stageRank[entry.stage]) return "wait"
  if (progress.handoffMethod !== entry.handoffMethod ||
      (entry.stage === "ready" && progress.status !== (entry.handoffMethod === "pickup" ? "Gata de ridicare" : "Gata de livrare"))) {
    return "inconsistent"
  }
  return "send"
}
