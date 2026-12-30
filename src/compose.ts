// The new mail someone is writing, kept in this browser tab (pages/inbox/new.tsx).
export const draftKey = "compose"
export interface Draft {
  mailboxId: string
  to: string
  cc: string[]
  bcc: string[]
  subject: string
  text: string
  /** With the mailbox's signature. */
  signed: boolean
}
