const accountOrderPath = /^\/[a-z]{2}\/account\/orders\/details\/order_[A-Za-z0-9_-]{1,120}$/

export function safeAccountOrderPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  return accountOrderPath.exec(value)?.[0] === value ? value : undefined
}

export function accountOrderPathFor(countryCode: string, id: string) {
  return safeAccountOrderPath(`/${countryCode}/account/orders/details/${id}`)
}
