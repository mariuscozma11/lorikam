import { Metadata } from "next"

import { getTeams } from "@lib/data/teams"
import TeamAvatar from "@modules/layout/components/team-avatar"

export const metadata: Metadata = {
  title: "Lorikam Club",
}

export default async function LorikamClubPage() {
  const clubs = (await getTeams()).filter((team) => team.logo)

  return (
    <section className="content-container py-10 small:py-16">
      <h1 className="text-3xl font-semibold text-ui-fg-base">Lorikam Club</h1>
      {clubs.length > 0 ? (
        <ul
          aria-label="Cluburi partenere"
          className="mt-8 grid grid-cols-2 gap-4 xsmall:grid-cols-3 small:grid-cols-4 medium:grid-cols-5"
        >
          {clubs.map((club) => (
            <li
              key={club.id}
              className="flex flex-col items-center gap-3 rounded-lg border border-ui-border-base p-4 text-center"
            >
              <TeamAvatar
                team={club}
                className="h-20 w-20 xsmall:h-24 xsmall:w-24"
              />
              <span className="text-sm font-medium text-ui-fg-base">
                {club.name}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-6 text-ui-fg-subtle">Nu sunt sigle de club disponibile.</p>
      )}
    </section>
  )
}
