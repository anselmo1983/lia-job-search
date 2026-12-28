import { NextResponse } from "next/server"
import crypto from "node:crypto"
import { first, insert, list, upsert } from "@/lib/db/adapter-client"
import { requireSession, getServerSession } from "@/lib/auth/server"

export async function POST(request: Request) {
  const unauthorized = await requireSession()
  if (unauthorized) return unauthorized
  try {
    const session = await getServerSession()
    const userId = session?.user?.id || "local-user"
    const { company, role, status = "applied", notes, date } = await request.json()

    let jobRow = await first("jobs", [
      { col: "company", op: "eq", value: company },
      { col: "title", op: "eq", value: role },
    ])
    if (!jobRow) {
      jobRow = await insert("jobs", {
        id: crypto.randomUUID(), source: "manual", source_url: "",
        company, title: role,
        content_hash: crypto.createHash("sha256").update(`${company}:${role}:${Date.now()}`).digest("hex"),
        status: "applied",
      })
    }

    // Upsert por (user_id, job_id); evento usa o id REAL da linha (o
    // codigo SQLite gravava evento com id novo mesmo no conflito).
    const { row: app } = await upsert("applications", {
      id: crypto.randomUUID(), user_id: userId, job_id: jobRow.id,
      status, source: "manual", notes: notes || null,
      applied_at: date || new Date().toISOString(),
    }, ["user_id", "job_id"], { updateCols: ["status", "notes"] })
    await insert("events", {
      id: crypto.randomUUID(), application_id: app.id,
      event_type: "CREATED", from_status: null, to_status: status,
      metadata_json: JSON.stringify({ company, role, notes }),
    })
    return NextResponse.json({ success: true, id: app.id })
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 })
  }
}

export async function GET() {
  const unauthorized = await requireSession()
  if (unauthorized) return unauthorized
  try {
    await getServerSession()
    const [apps, jobs] = await Promise.all([
      list("applications", {
        filters: [{ col: "deleted_at", op: "is_null" }],
        order: "created_at", dir: "desc",
      }) as Promise<any[]>,
      list("jobs") as Promise<any[]>,
    ])
    const jobById = new Map(jobs.map((j) => [j.id, j]))
    const applications = apps.map((a) => {
      const j = jobById.get(a.job_id)
      return {
        id: a.id, status: a.status, notes: a.notes, date: a.created_at,
        company: j?.company ?? null, role: j?.title ?? null,
        fit_rating: j?.fit ?? null,
      }
    })
    return NextResponse.json({ applications })
  } catch {
    return NextResponse.json({ applications: [] })
  }
}
