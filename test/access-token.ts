// A fake Cloudflare Access team: tokens signed here, and its keys served on
// 127.0.0.1, so no request leaves the machine.
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll } from "vitest"

const RSA = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }
const makeKeys = () => crypto.subtle.generateKey(RSA, true, ["sign", "verify"]) as Promise<CryptoKeyPair>
const keys = await makeKeys()
/** Another team's keys. */
export const strangers = await makeKeys()
const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey)
const certs = createServer((req, res) => {
  res.statusCode = req.url === "/cdn-cgi/access/certs" ? 200 : 404
  res.setHeader("content-type", "application/json")
  res.end(JSON.stringify({ keys: [{ ...jwk, kid: "key-1", alg: "RS256", use: "sig" }] }))
})
await new Promise<void>((resolve) => certs.listen(0, "127.0.0.1", resolve))
afterAll(() => certs.close())

export const AUD = "test-aud"
export const ISSUER = `http://127.0.0.1:${(certs.address() as AddressInfo).port}`

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")

/** Access's token for a user, as Access signs it; `claims` and `key` break it. */
export const token = async (email: string, claims: object = {}, key = keys.privateKey) => {
  const now = Math.floor(Date.now() / 1000)
  const signed = `${part({ alg: "RS256", kid: "key-1", typ: "JWT" })}.${part({ aud: [AUD], iss: ISSUER, sub: email, email, iat: now, nbf: now, exp: now + 600, type: "app", ...claims })}`
  return `${signed}.${Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signed))).toString("base64url")}`
}

export const withToken = (jwt: string) => ({ headers: { "cf-access-jwt-assertion": jwt } })
export const as = async (email: string) => withToken(await token(email))
