
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Button, Container, Heading, Text, Table, toast, usePrompt } from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { sdk } from "../../lib/sdk"

type Incident = { id: string; order_id: string | null; stage: string; attempts: number; incident: string; canResume: boolean }

export default function LrkIncidents() {
  const confirm = usePrompt()
  const cache = useQueryClient()
  const key = ["lrk-website-incidents"]
  const retry = useMutation({
    mutationFn: (id: string) => sdk.client.fetch("/admin/lrk-website/checkouts/" + encodeURIComponent(id) + "/resume", { method: "POST" }),
    onSuccess: () => cache.invalidateQueries({ queryKey: key }),
    onError: () => toast.error("Incidentul nu a putut fi reluat."),
  })
  const { data, isLoading, isError } = useQuery({
    queryKey: key,
    queryFn: () => sdk.client.fetch<{ incidents: Incident[] }>("/admin/lrk-website"),
  })
  return (
    <Container>
      <Heading>Incidente comenzi Website</Heading>
      {isLoading && <Text>Se încarcă…</Text>}
      {isError && <Text>Incidentele nu sunt disponibile.</Text>}
      {!isLoading && !isError && !data?.incidents.length && <Text>Niciun incident.</Text>}
      {!!data?.incidents.length && (
        <Table>
          <Table.Header><Table.Row><Table.HeaderCell>Comandă sau coș</Table.HeaderCell>
            <Table.HeaderCell>Stare</Table.HeaderCell><Table.HeaderCell>Încercări</Table.HeaderCell>
            <Table.HeaderCell>Incident</Table.HeaderCell><Table.HeaderCell>Acțiuni</Table.HeaderCell></Table.Row></Table.Header>
          <Table.Body>{data.incidents.map(row => (
            <Table.Row key={row.id}><Table.Cell>{row.order_id ?? row.id}</Table.Cell>
              <Table.Cell>{row.stage}</Table.Cell><Table.Cell>{row.attempts}</Table.Cell>
              <Table.Cell>{row.incident}</Table.Cell>
              <Table.Cell>{row.canResume && <Button variant="secondary" size="small" disabled={retry.isPending} onClick={async () => {
                if (await confirm({ title: "Reiei comanda?", description: "Comanda va continua din etapa salvată. Confirmă că ai remediat incidentul." })) {
                  retry.mutate(row.id)
                }
              }}>Reia</Button>}</Table.Cell>
            </Table.Row>
          ))}</Table.Body>
        </Table>
      )}
    </Container>
  )
}

export const config = defineRouteConfig({ label: "Incidente Website" })
