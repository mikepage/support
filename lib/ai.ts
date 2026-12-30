// Claude, through the AI binding and Cloudflare's AI Gateway, paid through
// Cloudflare: no key of our own. For the assistant (lib/assistant.ts) and for
// what a company's website says (lib/company-info.ts).
import { env } from "void/env"

const model = "anthropic/claude-opus-5.6"

export interface Block {
  type: string
  id?: string
  name?: string
  input?: unknown
  text?: string
}
export interface Answer {
  content: Block[]
  stop_reason: string | null
}

/** Throws with a reason that holds nothing of what was asked. */
export const askClaude = async (request: { max_tokens: number; system: string; tools: unknown[]; messages: unknown[]; output_config?: { effort: "low" } }): Promise<Answer> => {
  let result: unknown
  if (env.AI_API_URL) {
    const res = await fetch(env.AI_API_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, ...request }) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    result = await res.json()
  } else {
    // Here, so a test without a Worker can use the stand-in.
    const { env: bindings } = await import("cloudflare:workers")
    const ai = (bindings as { AI?: { run(model: string, input: unknown, options: unknown): Promise<unknown> } }).AI
    if (!ai) throw new Error("no AI binding")
    // Named like the Worker. `collectLog` off: customers' mail isn't kept there.
    result = await ai.run(model, request, { gateway: { id: "support", collectLog: false, skipCache: true } })
  }
  const answer = ((result as { result?: unknown } | null)?.result ?? result) as Partial<Answer> | null
  if (!Array.isArray(answer?.content)) throw new Error("unknown answer format")
  return { content: answer.content, stop_reason: answer.stop_reason ?? null }
}
