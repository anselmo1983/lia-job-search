// Adapter fake em memoria p/ testes (refactor 2026-12-27): implementa o
// contrato do adapter CT223 (query/upsert/transition/CRUD) sem Supabase.
import { createServer } from "node:http"

type Row = Record<string, any>
const RESOURCES = ["jobs","history","profile","resumes","compiled","versions","applications","events","interviews","agent-runs"]

export async function startFakeAdapter() {
  const store: Record<string, Row[]> = Object.fromEntries(RESOURCES.map((r) => [r, []]))
  const now = () => new Date().toISOString()
  const match = (row: Row, f: any) => {
    const v = row[f.col]
    switch (f.op) {
      case "eq": return v === f.value
      case "neq": return v !== f.value
      case "in": return Array.isArray(f.value) && f.value.includes(v)
      case "gte": return v >= f.value
      case "lte": return v <= f.value
      case "gt": return v > f.value
      case "lt": return v < f.value
      case "is_null": return v === null || v === undefined
      case "ilike": return String(v ?? "").toLowerCase().includes(String(f.value).replace(/%/g, "").toLowerCase())
      default: return false
    }
  }
  const server = createServer((req, res) => {
    let raw = ""
    req.on("data", (c) => (raw += c))
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {}
      const send = (code: number, data: unknown) => {
        res.writeHead(code, { "Content-Type": "application/json" })
        res.end(JSON.stringify(data))
      }
      const parts = (req.url || "/").split("/").filter(Boolean).map(decodeURIComponent)
      if (req.method === "POST" && parts[0] === "query") {
        let rows = store[body.resource].filter((r) => (body.filters || []).every((f: any) => match(r, f)))
        const total = rows.length
        const dir = body.dir === "desc" ? -1 : 1
        rows = rows.map((r, i) => [r, i] as const).sort((a, b) => ((a[0][body.order] < b[0][body.order] ? -1 : a[0][body.order] > b[0][body.order] ? 1 : 0) * dir) || (a[1] - b[1]) * dir).map(([r]) => r)
        return send(200, { rows: rows.slice(body.offset || 0, (body.offset || 0) + (body.limit ?? 1000)), total })
      }
      if (req.method === "POST" && parts[0] === "jobs" && parts[1] === "transition") {
        const job = store.jobs.find((j) => j.id === body.job_id)
        if (!job) return send(404, { error: "job not found" })
        if (body.expected_from && job.status !== body.expected_from && job.status !== body.to_status)
          return send(409, { error: "expected_from divergente" })
        const dup = body.history_id && store.history.find((h) => h.id === body.history_id)
        if (dup || job.status === body.to_status)
          return send(200, { job, history: dup ?? null, changed: false, idempotent: true })
        const history = { id: body.history_id || `hist_${Math.random()}`, job_id: job.id, from_status: job.status, to_status: body.to_status, actor: body.actor || "user", notes: body.notes ?? null, created_at: now() }
        job.status = body.to_status; job.updated_at = now()
        store.history.push(history)
        return send(200, { job, history, changed: true, idempotent: false })
      }
      const [resource, id] = parts
      if (!RESOURCES.includes(resource)) return send(404, { error: "resource desconhecido" })
      const rows = store[resource]
      if (req.method === "POST" && id === "upsert") {
        const existing = rows.find((r) => body.conflict.every((c: string) => r[c] === body.row[c]))
        if (existing) {
          if (body.on_conflict === "nothing") return send(200, { row: existing, action: "existing" })
          for (const c of body.update_cols || Object.keys(body.row)) if (c !== "id") existing[c] = body.row[c]
          existing.updated_at = now()
          return send(200, { row: existing, action: "updated" })
        }
        const row = { created_at: now(), updated_at: now(), ...body.row }
        rows.push(row)
        return send(200, { row, action: "inserted" })
      }
      if (req.method === "POST" && !id) {
        if (rows.some((r) => r.id === body.id)) return send(409, { error: "unique" })
        const row = { created_at: now(), updated_at: now(), ...body }
        rows.push(row)
        return send(201, row)
      }
      const idx = rows.findIndex((r) => r.id === id)
      if (idx === -1) return send(404, { error: "not found" })
      if (req.method === "GET") return send(200, rows[idx])
      if (req.method === "PATCH") { Object.assign(rows[idx], body, { updated_at: now() }); return send(200, rows[idx]) }
      if (req.method === "DELETE") { rows.splice(idx, 1); return send(200, { deleted: true }) }
      return send(405, { error: "method" })
    })
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const port = (server.address() as any).port
  process.env.LJS_ADAPTER_URL = `http://127.0.0.1:${port}`
  return { store, close: () => server.close() }
}
