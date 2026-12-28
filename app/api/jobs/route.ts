import { NextResponse } from "next/server"
import crypto from "node:crypto"
import { first, insert, list, patch, remove } from "@/lib/db/adapter-client"
import { requireSession } from "@/lib/auth/server"

function canonicalJobUrl(input: string): string {
  try {
    const url = new URL(input)
    url.hash = ""
    url.hostname = url.hostname.toLowerCase()

    const tracking = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "from",
      "fromage",
      "advn",
      "vjs",
      "xkcb",
      "tk",
    ]

    for (const key of tracking) {
      url.searchParams.delete(key)
    }

    url.searchParams.sort()

    return url.toString()
  } catch {
    return input.trim().replace(/#.*$/, "").toLowerCase()
  }
}

function parseList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v
  if (typeof v === "string" && v) { try { return JSON.parse(v) } catch { return [] } }
  return []
}

async function findDuplicate(url: string, contentHash: string) {
  return (await first("jobs", [{ col: "source_url", op: "eq", value: url }]))
    ?? (await first("jobs", [{ col: "content_hash", op: "eq", value: contentHash }]))
}

function jobRow(body: any, incomingUrl: string, company: string, title: string, contentHash: string) {
  return {
    id: body.id || crypto.randomUUID(),
    external_id: body.external_id || null,
    source: body.source || "manual",
    source_url: incomingUrl || body.url || "",
    company, title,
    location: body.location || null,
    work_mode: body.work_mode || null,
    description: body.description || null,
    salary_text: body.salary || body.salary_text || null,
    published_at: body.date || new Date().toISOString(),
    content_hash: contentHash,
    status: "discovered", fit: "unrated",
    score: null, strengths: null, gaps: null, reasoning: null,
  }
}

export async function GET() {
  const unauthorized = await requireSession()
  if (unauthorized) return unauthorized
  try {
    const rows = await list("jobs", { order: "discovered_at", dir: "desc" }) as any[]
    const jobs = rows.map((r) => ({
      id: r.id, external_id: r.external_id, source: r.source,
      url: r.source_url, company: r.company, title: r.title,
      location: r.location, work_mode: r.work_mode,
      description: r.description, salary: r.salary_text,
      status: r.status, fit: r.fit, score: r.score,
      strengths: parseList(r.strengths), gaps: parseList(r.gaps),
      reasoning: r.reasoning, date: r.published_at || r.discovered_at,
    }))
    return NextResponse.json({ jobs, total: jobs.length })
  } catch (error) {
    return NextResponse.json({ error: "Falha ao consultar vagas" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const unauthorized = await requireSession()
  if (unauthorized) return unauthorized
  try {
    const body = await request.json()

    if (body.action === "add") {
      const incomingUrl = typeof body.url === "string" ? canonicalJobUrl(body.url) : ""
      const company = body.company || "Desconhecida"
      const title = body.title || "Vaga Sem Título"
      const contentHash = crypto.createHash("sha256").update(`${company}:${title}:${incomingUrl}`).digest("hex")
      if (incomingUrl) {
        const duplicate = await findDuplicate(incomingUrl, contentHash)
        if (duplicate) return NextResponse.json({ success: true, duplicate: true, job: duplicate })
      }
      const row = jobRow(body, incomingUrl, company, title, contentHash)
      await insert("jobs", row)
      return NextResponse.json({ success: true, duplicate: false, id: row.id })
    }

    if (body.action === "bulk_add" && Array.isArray(body.jobs)) {
      const insertedIds: string[] = []
      let duplicateCount = 0
      // Sequencial idempotente: dedup por source_url/content_hash antes
      // de cada insert; retry do lote inteiro nao duplica.
      for (const job of body.jobs) {
        const incomingUrl = typeof job.url === "string" ? canonicalJobUrl(job.url) : ""
        const company = job.company || "Desconhecida"
        const title = job.title || "Vaga Sem Título"
        const contentHash = crypto.createHash("sha256").update(`${company}:${title}:${incomingUrl}`).digest("hex")
        if (incomingUrl && (await findDuplicate(incomingUrl, contentHash))) {
          duplicateCount++
          continue
        }
        const row = jobRow(job, incomingUrl, company, title, contentHash)
        await insert("jobs", row)
        insertedIds.push(row.id)
      }
      return NextResponse.json({ success: true, insertedCount: insertedIds.length, duplicateCount, ids: insertedIds })
    }

    if (body.action === "update") {
      const { id, updates } = body
      if (!id || !updates) return NextResponse.json({ error: "ID e updates são obrigatórios" }, { status: 400 })
      const changes: Record<string, unknown> = {}
      for (const k of ["status", "fit", "score", "reasoning", "title", "company"]) {
        if (updates[k] !== undefined) changes[k] = updates[k]
      }
      if (updates.strengths !== undefined) changes.strengths = JSON.stringify(updates.strengths)
      if (updates.gaps !== undefined) changes.gaps = JSON.stringify(updates.gaps)
      if (Object.keys(changes).length > 0) await patch("jobs", id, changes)
      return NextResponse.json({ success: true })
    }

    if (body.action === "delete") {
      await remove("jobs", body.id)
      return NextResponse.json({ success: true })
    }

    return NextResponse.json({ error: "Ação inválida" }, { status: 400 })
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 })
  }
}
