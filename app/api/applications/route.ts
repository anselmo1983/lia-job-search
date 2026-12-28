import { NextResponse } from "next/server"
import crypto from "node:crypto"
import { first, getById, insert, list, patch } from "@/lib/db/adapter-client"
import { requireSession, getServerSession } from "@/lib/auth/server"

// Refactor 2026-12-27: adapter sequencial idempotente; join em memoria.

export async function GET() {
  const unauthorized = await requireSession()
  if (unauthorized) return unauthorized
  try {
    const session = await getServerSession()
    if (!session?.user?.id) return NextResponse.json({ error: "Sessão inválida" }, { status: 401 })
    const [apps, jobs, resumes] = await Promise.all([
      list("applications", {
        filters: [
          { col: "user_id", op: "eq", value: session.user.id },
          { col: "deleted_at", op: "is_null" },
        ],
        order: "created_at", dir: "desc",
      }) as Promise<any[]>,
      list("jobs") as Promise<any[]>,
      list("resumes") as Promise<any[]>,
    ])
    const jobById = new Map(jobs.map((j) => [j.id, j]))
    const resumeById = new Map(resumes.map((r) => [r.id, r]))
    const applications = apps.map((a) => ({
      ...a,
      job_title: jobById.get(a.job_id)?.title ?? null,
      job_company: jobById.get(a.job_id)?.company ?? null,
      resume_name: a.resume_id ? resumeById.get(a.resume_id)?.original_filename ?? null : null,
    }))
    return NextResponse.json({ applications })
  } catch (error) {
    return NextResponse.json({ error: "Falha ao consultar candidaturas" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const unauthorized = await requireSession()
  if (unauthorized) return unauthorized
  try {
    const session = await getServerSession()
    if (!session?.user?.id) return NextResponse.json({ error: "Sessão inválida" }, { status: 401 })
    const { job_id, resume_id, status = "draft", notes, source } = await request.json()
    if (!job_id) return NextResponse.json({ error: "job_id é obrigatório" }, { status: 400 })

    const existing = await first("applications", [
      { col: "user_id", op: "eq", value: session.user.id },
      { col: "job_id", op: "eq", value: job_id },
      { col: "deleted_at", op: "is_null" },
    ])
    if (existing) {
      return NextResponse.json({ error: "Já existe uma candidatura cadastrada para esta vaga", id: existing.id }, { status: 409 })
    }

    const id = crypto.randomUUID()
    await insert("applications", {
      id, user_id: session.user.id, job_id, resume_id: resume_id || null,
      status, source: source || "manual", notes: notes || null,
      applied_at: status === "applied" ? new Date().toISOString() : null,
    })
    await insert("events", {
      id: crypto.randomUUID(), application_id: id, event_type: "CREATED",
      from_status: null, to_status: status,
      metadata_json: JSON.stringify({ created_by: session.user.id, source }),
    })
    return NextResponse.json({ success: true, id })
  } catch (error) {
    return NextResponse.json({ error: "Falha ao criar candidatura" }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const unauthorized = await requireSession()
  if (unauthorized) return unauthorized
  try {
    const session = await getServerSession()
    if (!session?.user?.id) return NextResponse.json({ error: "Sessão inválida" }, { status: 401 })
    const { id, status, notes, resume_id } = await request.json()
    if (!id) return NextResponse.json({ error: "ID é obrigatório" }, { status: 400 })

    const current: any = await getById("applications", id)
    if (!current || current.user_id !== session.user.id || current.deleted_at) {
      return NextResponse.json({ error: "Candidatura não encontrada" }, { status: 404 })
    }

    const changes: Record<string, unknown> = {}
    if (status && status !== current.status) {
      changes.status = status
      if (status === "applied" && !current.applied_at) changes.applied_at = new Date().toISOString()
    }
    if (notes !== undefined) changes.notes = notes
    if (resume_id !== undefined) changes.resume_id = resume_id
    if (Object.keys(changes).length > 0) await patch("applications", id, changes)

    if (status && status !== current.status) {
      await insert("events", {
        id: crypto.randomUUID(), application_id: id, event_type: "STATUS_CHANGE",
        from_status: current.status, to_status: status,
        metadata_json: JSON.stringify({ updated_by: session.user.id }),
      })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json({ error: "Falha ao atualizar candidatura" }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const unauthorized = await requireSession()
  if (unauthorized) return unauthorized
  try {
    const session = await getServerSession()
    if (!session?.user?.id) return NextResponse.json({ error: "Sessão inválida" }, { status: 401 })
    const id = new URL(request.url).searchParams.get("id")
    if (!id) return NextResponse.json({ error: "ID é obrigatório" }, { status: 400 })

    const current: any = await getById("applications", id)
    if (current && current.user_id === session.user.id && !current.deleted_at) {
      await patch("applications", id, { deleted_at: new Date().toISOString() })
      await insert("events", {
        id: crypto.randomUUID(), application_id: id, event_type: "DELETED",
        from_status: null, to_status: "deleted",
        metadata_json: JSON.stringify({ deleted_by: session.user.id }),
      })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json({ error: "Falha ao remover candidatura" }, { status: 500 })
  }
}
