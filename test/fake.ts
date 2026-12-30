// Cloudflare's mail sending, Claude, Intercom, Front and Zendesk on localhost.
// Intercom and Front both have /conversations: the token tells them apart,
// which also proves each gets its own.
import { createServer, type IncomingMessage, type Server } from "node:http"
import type { AddressInfo } from "node:net"

export interface Request {
  method: string
  path: string
  auth: string
  body: any
}

let server: Server | undefined
export const fake = {
  requests: [] as Request[],
  /** The next sends to be refused, with Cloudflare's error; sent when empty. */
  sendErrors: [] as { code?: string; message: string }[],
  /** Claude's next answers. */
  aiAnswers: [] as ((request: any) => { status?: number; body: unknown })[],
  /** JSON per "METHOD token path"; what a tool's API answers. */
  answer: (_request: Request): { status: number; body?: unknown; headers?: Record<string, string> } | undefined => undefined,
  sent: () => fake.requests.filter((r) => r.path === "/send-mail").map((r) => r.body),
  url: "",
  start: async () => {
    server = createServer((req, res) => {
      void read(req).then((body) => {
        const request: Request = { method: req.method!, path: req.url!, auth: req.headers.authorization ?? "", body }
        fake.requests.push(request)
        const reply = request.path === "/send-mail" ? sendMail() : request.path === "/ai" ? { status: 200, ...fake.aiAnswers.shift()!(body) } : (fake.answer(request) ?? { status: 404 })
        res.writeHead(reply.status, { "content-type": "application/json", ...(reply as { headers?: Record<string, string> }).headers })
        res.end(reply.body === undefined ? undefined : JSON.stringify(reply.body))
      })
    })
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve))
    return (fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  },
  stop: () => server?.close(),
}

let n = 0
const sendMail = () => {
  const error = fake.sendErrors.shift()
  return error ? { status: 400, body: error } : { status: 200, body: { messageId: `<sent-${++n}@example.com>` } }
}

const read = async (req: IncomingMessage) => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString()
  return text ? (JSON.parse(text) as unknown) : null
}
