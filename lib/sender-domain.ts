// The company behind an address, for its website's icon. Used by the pages and
// by lib/site-icon.ts.

/** Mail everyone can get: its website says nothing about who writes. */
const everyones =
  /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|pm|gmx|web|mail|zoho|fastmail|hey|tuta|tutanota|yandex|t-online|freenet|orange|free|wanadoo|laposte|ziggo|kpnmail|kpnplanet|planet|hetnet|xs4all|home|casema|quicknet|chello|upcmail|telfort|tele2|solcon|zeelandnet|online|caiway|telenet|skynet|proximus|btinternet)\.[a-z]{2,3}(?:\.[a-z]{2})?$/

/** A name on the public internet: no address in numbers, no local name. */
export const isPublicHost = (host: string) =>
  host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(host) && !/\.(?:local|localhost|internal|intranet|lan|home|corp|arpa|test|example|invalid|onion)$/.test(host)

/** The domain of a company's address; null for a personal one. */
export const companyDomain = (email: string | null | undefined) => {
  const domain = email?.split("@")[1]?.replace(/>$/, "").trim().toLowerCase()
  return domain && isPublicHost(domain) && !everyones.test(domain) ? domain : null
}

/** "co.uk" and the like: names are sold under these, so they are nobody's own. */
const shared = /^(?:co|com|org|net|gov|gob|ac|edu)\.[a-z]{2}$/

/** The names a mail domain can be known by, itself first: mail.park.nl, then park.nl. */
export const domainAndParents = (domain: string) => {
  const parts = domain.split(".")
  return parts.slice(0, -1).map((_, i) => parts.slice(i).join(".")).filter((name) => !shared.test(name))
}

/** The domain in what someone typed or an import holds: "https://www.park.nl/nl" is park.nl. Null when it is no company's. */
export const typedDomain = (text: string) => {
  const domain = companyDomain(`x@${text.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "").replace(/^.*@/, "")}`)
  return domain && !shared.test(domain) ? domain : null
}

/** Written by a machine: nobody's company to keep. */
export const isMachine = (email: string) => /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?)\b/i.test(email)
