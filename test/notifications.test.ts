// Naming a colleague, the bell, on the built Worker. The mail about what stays
// unread is in notifications-mail.test.ts.
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { mentionAt, mentionedIn } from "../lib/mentions.ts"
import { addUser, call, owner, rows } from "./harness.ts"
import { act, deliver, last, mail } from "./mails.ts"

type User = { id: string; cookie: string }
let me: User, sam: User, viewer: User
beforeAll(async () => {
  me = await owner()
  sam = await addUser("sam@example.com", "member")
  viewer = await addUser("watcher@example.com", "viewer")
  await act("/mailboxes?create", { address: "support@example.com", inboundAddress: "support@in.example.com", name: "Support", signature: "" }, me.cookie)
})
beforeEach(() => rows("DELETE FROM notifications"))

const conversation = async (subject: string) => {
  await deliver(mail({ subject }))
  return (await last()).conversation_id as string
}
const bell = async (user: User) => (await call("/api/notifications", { cookie: user.cookie })).body
const kinds = async (user: User) => (await bell(user)).items.map((n: any) => [n.kind, n.who, n.unread])

describe("a note", () => {
  it("tells the colleagues it names, not the writer or a viewer", async () => {
    const id = await conversation("Named")
    await act(`/inbox/${id}?note`, { text: "@Sam, can you look? cc @owner @watcher sam@example.com" }, me.cookie)
    expect(await bell(sam)).toMatchObject({ unread: 1, items: [{ kind: "mention", who: "owner", subject: "Named", href: `/inbox/${id}`, unread: true }] })
    expect((await bell(me)).items).toEqual([])
    expect(await rows("SELECT id FROM notifications")).toHaveLength(1)
  })

  it("finds whole names only, the longest first", () => {
    const people = [{ id: "1", name: "Sam" }, { id: "2", name: "Sam Smit" }, { id: "3", name: "Zoë (IT)" }, { id: "4", name: "sam smit" }]
    expect(mentionedIn("hi @sam smit, and @Zoë (IT).", people)).toEqual(["2", "4", "3"])
    expect(mentionedIn("(@Sam) @Samuel me@Sam", people)).toEqual(["1"])
    expect(mentionedIn("@", [])).toEqual([])
    expect(mentionAt("ask @sm", 7, people)).toEqual({ from: 4, people: [people[1], people[3]] })
    expect(mentionAt("mail a@s", 8, people)).toBeNull()
  })
})

describe("a conversation", () => {
  it("tells who gets it, and them alone when the customer answers", async () => {
    const id = await conversation("Given")
    await act(`/inbox/${id}?assign`, { assigneeId: sam.id }, me.cookie)
    await act(`/inbox/${id}?assign`, { assigneeId: sam.id }, me.cookie)
    expect(await kinds(sam)).toEqual([["assigned", "owner", true]])

    for (const o of [{}, {}, { headers: ["Auto-Submitted: auto-replied"] }]) await deliver(mail({ subject: "Re: Given", ...o }))
    // Two answers while it is unread are one line; an out-of-office mail is none.
    expect(await kinds(sam)).toEqual([["answer", "Ada", true], ["assigned", "owner", true]])
    expect(await kinds(me)).toEqual([])

    await act(`/inbox/${id}?assign`, { assigneeId: me.id }, me.cookie)
    expect(await kinds(me)).toEqual([])
  })

  it("given by a rule counts too, and a rule's note can name someone", async () => {
    await act("/rules?create", { name: "Heat", trigger: "new", match: "all", last: false, conditions: [{ field: "subject", op: "contains", value: "heatwave" }], actions: [{ type: "assign", value: sam.id }, { type: "note", value: "@owner please check" }] }, me.cookie)
    await conversation("heatwave")
    expect(await kinds(sam)).toEqual([["assigned", null, true]])
    expect(await kinds(me)).toEqual([["mention", null, true]])
  })
})

describe("the bell", () => {
  it("is read per conversation or all at once, and only the reader's own", async () => {
    const [one, two] = [await conversation("One"), await conversation("Two")]
    for (const id of [one, two]) await act(`/inbox/${id}?note`, { text: "@sam" }, me.cookie)
    await act(`/inbox/${one}?note`, { text: "@owner" }, sam.cookie)
    expect((await act("/api/notifications", { read: one }, sam.cookie)).body.unread).toBe(1)
    expect((await bell(me)).unread).toBe(1)
    expect((await act("/api/notifications", { read: true, mail: false }, sam.cookie)).body).toMatchObject({ unread: 0, mail: false })
    expect(await bell(me)).toMatchObject({ unread: 1, mail: true })
  })

  it("is not for viewers or anyone signed out", async () => {
    expect((await call("/api/notifications", { cookie: viewer.cookie })).status).toBe(403)
    expect((await act("/api/notifications", { read: true }, viewer.cookie)).status).toBe(403)
    expect((await call("/api/notifications")).status).toBe(401)
    expect((await call("/inbox", { cookie: viewer.cookie })).text).not.toContain("Notifications")
    expect((await call("/inbox", { cookie: sam.cookie })).text).toContain("Notifications")
  })
})
