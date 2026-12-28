import { getById, insert, list, patch, upsert } from "@/lib/db/adapter-client"

export type ApplicationStatus = "draft" | "pending_approval" | "approved" | "applied" | "rejected" | "failed"

export interface ApplicationRecord {
  id: string; userId: string; jobId: string; resumeId?: string
  status: ApplicationStatus; appliedAt?: string; notes?: string
}

export interface ApplicationAuditEvent {
  id: string; applicationId: string; eventType: string
  fromStatus?: string; toStatus?: string; metadataJson?: string; createdAt: string
}

// Escritas em pares via adapter sequencial idempotente (ids no cliente).
async function logAuditEvent(applicationId: string, eventType: string, fromStatus?: string, toStatus?: string, metadata?: Record<string, unknown>) {
  const eventId = crypto.randomUUID()
  await insert("events", {
    id: eventId, application_id: applicationId, event_type: eventType,
    from_status: fromStatus || null, to_status: toStatus || null,
    metadata_json: metadata ? JSON.stringify(metadata) : null,
  })
  return eventId
}

export async function createApplicationDraft(userId: string, jobId: string, resumeId?: string, notes?: string): Promise<ApplicationRecord> {
  const { row: record } = await upsert("applications", {
    id: crypto.randomUUID(), user_id: userId, job_id: jobId,
    resume_id: resumeId || null, status: "draft", notes: notes || null,
  }, ["user_id", "job_id"], { updateCols: ["resume_id", "notes"] })
  await logAuditEvent(record.id as string, "DRAFT_CREATED", undefined, "draft", { resumeId, notes })
  return {
    id: record.id as string, userId: record.user_id as string,
    jobId: record.job_id as string, resumeId: record.resume_id as string,
    status: record.status as ApplicationStatus, notes: record.notes as string,
  }
}

export async function submitForApproval(applicationId: string): Promise<boolean> {
  const app = await getById("applications", applicationId)
  if (!app || app.status !== "draft") return false
  await patch("applications", applicationId, { status: "pending_approval" })
  await logAuditEvent(applicationId, "APPROVAL_REQUESTED", "draft", "pending_approval")
  return true
}

export async function confirmAndApply(applicationId: string, confirmedUserId: string): Promise<boolean> {
  const app = await getById("applications", applicationId)
  if (!app || app.user_id !== confirmedUserId) return false
  if (app.status !== "pending_approval" && app.status !== "draft") return false
  const appliedAt = new Date().toISOString()
  await patch("applications", applicationId, { status: "applied", applied_at: appliedAt })
  await logAuditEvent(applicationId, "SUBMITTED", app.status as string, "applied", { confirmedBy: confirmedUserId, appliedAt })
  await patch("jobs", app.job_id as string, { status: "applied" })
  return true
}

export async function getApplicationHistory(applicationId: string): Promise<ApplicationAuditEvent[]> {
  const rows = await list("events", {
    filters: [{ col: "application_id", op: "eq", value: applicationId }],
    order: "created_at", dir: "asc",
  })
  return rows.map((r: any) => ({
    id: r.id, applicationId: r.application_id, eventType: r.event_type,
    fromStatus: r.from_status, toStatus: r.to_status,
    metadataJson: r.metadata_json, createdAt: r.created_at,
  }))
}
