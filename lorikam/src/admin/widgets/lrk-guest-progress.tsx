
import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types"
import { Button, Container, Heading, Text, toast, usePrompt } from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { sdk } from "../lib/sdk"

function LrkGuestProgress({ data: order }: DetailWidgetProps<AdminOrder>) {
  const confirm = usePrompt()
  const cache = useQueryClient()
  const key = ["lrk-guest-progress", order.id]
  const path = "/admin/lrk-website/orders/" + encodeURIComponent(order.id)
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => sdk.client.fetch<{ guestLinkActive: boolean }>(path).catch(error => {
      if (error?.status === 404) return null
      throw error
    }),
  })
  const revoke = useMutation({
    mutationFn: () => sdk.client.fetch(path + "/revoke-progress", { method: "POST" }),
    onSuccess: () => cache.invalidateQueries({ queryKey: key }),
    onError: () => toast.error("Linkul nu a putut fi revocat."),
  })
  if (!data) return null
  return (
    <Container>
      <Heading level="h2">Progres comandă pentru invitat</Heading>
      {data.guestLinkActive ? (
        <Button variant="secondary" isLoading={revoke.isPending} onClick={async () => {
          if (await confirm({ title: "Revoci linkul?", description: "Linkul trimis invitatului nu va mai permite accesul la progres." })) {
            revoke.mutate()
          }
        }}>Revocă linkul</Button>
      ) : <Text>Linkul este inactiv.</Text>}
    </Container>
  )
}

export const config = defineWidgetConfig({ zone: "order.details.after" })
export default LrkGuestProgress
