import { getById, insert, list, patch, query } from "@/lib/db/adapter-client"

export interface FunnelMetrics {
  totalJobsDiscovered: number; totalApplications: number; totalApplied: number
  totalInterviews: number; totalOffers: number; totalRejected: number
  responseRatePct: number; interviewConversionRatePct: number
  offerConversionRatePct: number; averageResponseTimeDays: number
}

export async function recordApplicationOutcome(
  applicationId: string,
  newStatus: "interview" | "rejected" | "offer",
  notes?: string
): Promise<boolean> {
  const app = await getById("applications", applicationId)
  if (!app) return false
  const prevStatus = app.status as string
  await patch("applications", applicationId, {
    status: newStatus, ...(notes ? { notes } : {}),
  })
  await insert("events", {
    id: crypto.randomUUID(), application_id: applicationId,
    event_type: "OUTCOME_UPDATED", from_status: prevStatus,
    to_status: newStatus, metadata_json: JSON.stringify({ notes }),
  })
  if (newStatus === "interview" || newStatus === "offer") {
    await patch("jobs", app.job_id as string, { status: newStatus })
  }
  return true
}

export async function computeFunnelAnalytics(userId: string): Promise<FunnelMetrics> {
  const { total: totalJobs } = await query("jobs", { limit: 1 })
  const apps = await list("applications", {
    filters: [{ col: "user_id", op: "eq", value: userId }],
  }) as any[]

  const totalApplications = apps.length
  const totalApplied = apps.filter((a) => ["applied","interview","offer","rejected"].includes(a.status)).length
  const totalInterviews = apps.filter((a) => a.status === "interview" || a.status === "offer").length
  const totalOffers = apps.filter((a) => a.status === "offer").length
  const totalRejected = apps.filter((a) => a.status === "rejected").length
  const responsesCount = totalInterviews + totalOffers + totalRejected
  const responseRatePct = totalApplied > 0 ? Math.round((responsesCount / totalApplied) * 100) : 0
  const interviewConversionRatePct = totalApplied > 0 ? Math.round((totalInterviews / totalApplied) * 100) : 0
  const offerConversionRatePct = totalInterviews > 0 ? Math.round((totalOffers / totalInterviews) * 100) : 0

  // Primeiro OUTCOME_UPDATED por application, numa query so (era N+1).
  let totalDaysSum = 0, measuredCount = 0
  const applied = apps.filter((a) => a.applied_at)
  if (applied.length > 0) {
    const events = await list("events", {
      filters: [
        { col: "application_id", op: "in", value: applied.map((a) => a.id) },
        { col: "event_type", op: "eq", value: "OUTCOME_UPDATED" },
      ],
      order: "created_at", dir: "asc",
    }) as any[]
    const firstByApp = new Map<string, string>()
    for (const e of events) if (!firstByApp.has(e.application_id)) firstByApp.set(e.application_id, e.created_at)
    for (const app of applied) {
      const firstResponse = firstByApp.get(app.id)
      if (firstResponse) {
        const diffDays = Math.max(0, (new Date(firstResponse).getTime() - new Date(app.applied_at).getTime()) / 86400000)
        totalDaysSum += diffDays; measuredCount++
      }
    }
  }

  return {
    totalJobsDiscovered: totalJobs, totalApplications, totalApplied,
    totalInterviews, totalOffers, totalRejected, responseRatePct,
    interviewConversionRatePct, offerConversionRatePct,
    averageResponseTimeDays: measuredCount > 0 ? Number((totalDaysSum / measuredCount).toFixed(1)) : 0,
  }
}
