import { AdapterError, first, getById, insert, list, patch, remove, upsert } from "@/lib/db/adapter-client"
import {
  ResumeDocument,
  ResumeDocumentSchema,
  ResumeVersion,
  ResumeVersionSchema,
  JsonPatchOperation,
} from "@/lib/db/resume-schema"

// Refactor 2026-12-27: compiled/versions via adapter. Escritas em pares
// (resume+version) sao sequenciais idempotentes: ids gerados no cliente,
// retry apos falha no meio nao duplica (upsert nothing / 409 ignorado).

async function insertVersionIgnoreDup(v: ResumeVersion): Promise<void> {
  try {
    await insert("versions", {
      id: v.id, resume_id: v.resumeId, version_number: v.versionNumber,
      patch_json: JSON.stringify(v.patch), snapshot_json: JSON.stringify(v.snapshot),
      author: v.author, change_summary: v.changeSummary, created_at: v.createdAt,
    })
  } catch (e) {
    if (!(e instanceof AdapterError && e.status === 409)) throw e
  }
}

export async function createCompiledResume(
  userId: string,
  doc: ResumeDocument,
  author = "user",
  changeSummary = "Initial compile"
): Promise<{ resume: ResumeDocument; version: ResumeVersion }> {
  const validDoc = ResumeDocumentSchema.parse(doc)
  const initialVersion: ResumeVersion = {
    id: crypto.randomUUID(), resumeId: validDoc.id, versionNumber: 1,
    patch: [], snapshot: validDoc, author, changeSummary,
    createdAt: new Date().toISOString(),
  }
  await upsert("compiled", {
    id: validDoc.id, user_id: userId, job_id: validDoc.jobId || null,
    title: validDoc.title, current_version: 1,
    document_json: JSON.stringify(validDoc),
  }, ["id"], { onConflict: "nothing" })
  await insertVersionIgnoreDup(initialVersion)
  return { resume: validDoc, version: initialVersion }
}

export async function getCompiledResume(id: string): Promise<ResumeDocument | null> {
  const row = await getById("compiled", id)
  if (!row?.document_json) return null
  return ResumeDocumentSchema.parse(JSON.parse(row.document_json as string))
}

export async function listCompiledResumes(userId: string): Promise<Array<{
  id: string; title: string; jobId?: string; currentVersion: number; updatedAt: string
}>> {
  const rows = await list("compiled", {
    filters: [{ col: "user_id", op: "eq", value: userId }],
    order: "updated_at", dir: "desc",
  })
  return rows.map((r: any) => ({
    id: r.id, title: r.title, jobId: r.job_id || undefined,
    currentVersion: r.current_version, updatedAt: r.updated_at,
  }))
}

export async function updateCompiledResumeWithPatch(
  id: string,
  patchOps: JsonPatchOperation[],
  newDoc: ResumeDocument,
  author = "user",
  changeSummary = "Updated resume"
): Promise<ResumeVersion | null> {
  const current = await getById("compiled", id)
  if (!current) return null
  const validDoc = ResumeDocumentSchema.parse({ ...newDoc, id, updatedAt: new Date().toISOString() })
  const nextVersionNumber = (current.current_version as number) + 1
  const newVersion: ResumeVersion = {
    id: crypto.randomUUID(), resumeId: id, versionNumber: nextVersionNumber,
    patch: patchOps, snapshot: validDoc, author, changeSummary,
    createdAt: new Date().toISOString(),
  }
  // Version primeiro (idempotente), depois o ponteiro current_version:
  // falha no meio deixa versao orfa consultavel, nunca ponteiro sem snapshot.
  await insertVersionIgnoreDup(newVersion)
  await patch("compiled", id, {
    title: validDoc.title, current_version: nextVersionNumber,
    document_json: JSON.stringify(validDoc),
  })
  return newVersion
}

export async function listResumeVersions(resumeId: string): Promise<ResumeVersion[]> {
  const rows = await list("versions", {
    filters: [{ col: "resume_id", op: "eq", value: resumeId }],
    order: "version_number", dir: "desc",
  })
  return rows.map((r: any) =>
    ResumeVersionSchema.parse({
      id: r.id, resumeId: r.resume_id, versionNumber: r.version_number,
      patch: JSON.parse(r.patch_json || "[]"),
      snapshot: JSON.parse(r.snapshot_json),
      author: r.author, changeSummary: r.change_summary, createdAt: r.created_at,
    })
  )
}

export async function rollbackResumeToVersion(
  resumeId: string, targetVersionNumber: number, author = "user"
): Promise<ResumeVersion | null> {
  const target = await first("versions", [
    { col: "resume_id", op: "eq", value: resumeId },
    { col: "version_number", op: "eq", value: targetVersionNumber },
  ])
  if (!target) return null
  const restoredDoc = ResumeDocumentSchema.parse(JSON.parse(target.snapshot_json as string))
  return updateCompiledResumeWithPatch(
    resumeId, [{ op: "replace", path: "", value: restoredDoc }],
    restoredDoc, author, `Rollback para versão ${targetVersionNumber}`
  )
}

export async function deleteCompiledResume(id: string): Promise<boolean> {
  return remove("compiled", id)
}
