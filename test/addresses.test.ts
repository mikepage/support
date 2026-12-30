// The address we show, next to the one mail really goes to (lib/mail/threading.ts).
import { expect, it } from "vitest"
import { plainAddress } from "../lib/mail/threading.ts"

it("shows an address without our thread token, and leaves every other address alone", () => {
  expect(plainAddress("inbound+t_60d053a6310b845bf1642d3e@support.example.com")).toBe("inbound@support.example.com")
  for (const address of ["paige@customer.example", "paige+news@customer.example", "paige+t_60d0@customer.example"]) expect(plainAddress(address)).toBe(address)
})
