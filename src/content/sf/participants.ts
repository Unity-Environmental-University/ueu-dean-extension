/**
 * Course offering participant lookup.
 * Telos: Link participants to verified Salesforce records.
 * Arete: Read relationship metadata and check both sides of each Person Account link.
 */
import type { FieldInfo, SoqlResult } from "./api"
import { canvasId, sameRecord } from "../identity"

export interface Participant {
  ParticipantContactId: string
  Canvas_Enrollment_ID__c?: string | number | null
  Contact: { Name?: string; Canvas_User_ID__c?: string | null; AccountId?: string | null }
}

interface SchemaReader {
  describeObject: (type: string) => Promise<Map<string, FieldInfo>>
  sfQuery: <T>(query: string) => Promise<SoqlResult<T>>
}

function reference(fields: Map<string, FieldInfo>, names: string[], targets: string[]) {
  const matches = names.filter(name => {
    const field = fields.get(name.toLowerCase())
    return field?.name === name && field.referenceTo?.some(target => targets.includes(target))
  })
  if (matches.length !== 1) throw new Error("Participant relationship unavailable or ambiguous")
  return matches[0]
}

function quoted(id: string) {
  if (!/^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(id)) throw new Error("Invalid Salesforce record ID")
  return "'" + id + "'"
}

/** Resolve foreign keys from describe. Avoid relying on a guessed relationship traversal. */
export async function participants(offering: string, reader: SchemaReader): Promise<Participant[]> {
  const fields = await reader.describeObject("CourseOfferingParticipant")
  const course = reference(fields, ["CourseOfferingId", "hed__Course_Offering__c", "Course_Offering__c"],
    ["CourseOffering", "hed__Course_Offering__c"])
  const contact = reference(fields, ["ParticipantContactId", "hed__Contact__c", "ContactId", "Contact__c"], ["Contact"])
  const enrollment = fields.get("canvas_enrollment_id__c")?.name === "Canvas_Enrollment_ID__c" ? ", Canvas_Enrollment_ID__c" : ""
  const result = await reader.sfQuery<Record<string, unknown> & Pick<Participant, "Canvas_Enrollment_ID__c">>(
    `SELECT ${contact}${enrollment} FROM CourseOfferingParticipant WHERE ${course} = ${quoted(offering)}`)
  const links = result.records.map(row => {
    const id = row[contact]
    if (typeof id !== "string" || !id) throw new Error("Participant contacts unavailable")
    return { ParticipantContactId: id, Canvas_Enrollment_ID__c: row.Canvas_Enrollment_ID__c }
  })
  const ids = [...new Set(links.map(link => link.ParticipantContactId))]
  const contacts = new Map<string, Participant["Contact"]>()
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100)
    const rows = await reader.sfQuery<{
      Id: string; Name: string; Canvas_User_ID__c: string; AccountId: string
    }>(`SELECT Id, Name, Canvas_User_ID__c, AccountId FROM Contact WHERE Id IN (${batch.map(quoted).join(",")})`)
    if (rows.records.length !== batch.length || new Set(rows.records.map(c => c.Id)).size !== batch.length)
      throw new Error("Incomplete or duplicate Contact records")
    const accounts = [...new Set(rows.records.map(row => row.AccountId).filter(Boolean))]
    const verified = new Set<string>()
    if (accounts.length) {
      try {
        const people = await reader.sfQuery<{Id:string; PersonContactId:string; Canvas_User_ID__pc:string}>(
          `SELECT Id, PersonContactId, Canvas_User_ID__pc FROM Account WHERE Id IN (${accounts.map(quoted).join(",")})`)
        for (const person of people.records) {
          const row = rows.records.find(c => c.AccountId === person.Id && c.Id === person.PersonContactId)
          const user = canvasId(row?.Canvas_User_ID__c, "user")
          if (row && user && user === canvasId(person.Canvas_User_ID__pc, "user")) verified.add(row.Id)
        }
      } catch {
        verified.clear()
      }
    }
    for (const row of rows.records) {
      const id = batch.find(id => sameRecord(id, row.Id))
      if (id) contacts.set(id, { ...row, AccountId: verified.has(row.Id) ? row.AccountId : null })
    }
  }
  return links.map(link => {
    const person = contacts.get(link.ParticipantContactId)
    if (!person) throw new Error("Incomplete participant list")
    return { ...link, Contact: person }
  })
}
