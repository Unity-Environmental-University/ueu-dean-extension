import { isRecord } from "../values"
import { courseIdFor, sameRecord } from "../content/identity"
import type { Request } from "../grading"

export async function verifyOffering(
  input: Request,
  currentUrl: () => Promise<string | undefined>,
  read: (host: string, path: string) => Promise<unknown>,
) {
  const { origin, offeringId } = input
  const changed = new Error("Course offering changed or could not be verified. Reopen the offering.")
  if (!origin || !offeringId) throw changed
  const checkUrl = async () => {
    const url = new URL(await currentUrl() || "about:blank")
    const match = url.pathname.match(/^\/lightning\/r\/(CourseOffering|hed__Course_Offering__c)\/([a-zA-Z0-9]+)\/view\/?$/)
    if (url.origin !== origin || url.protocol !== "https:" || !/\.(salesforce|force)\.com$/.test(url.hostname) ||
        !match || match[2] !== offeringId) throw changed
    return url.host
  }
  const host = await checkUrl()
  const record = await read(host, "/sobjects/CourseOffering/" + offeringId)
  if (!isRecord(record) || typeof record.Id !== "string" || !sameRecord(record.Id, offeringId) ||
      courseIdFor(record) !== String(input.course)) throw changed
  await checkUrl()
}
