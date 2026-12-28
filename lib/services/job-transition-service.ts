import crypto from "node:crypto"
import { AdapterError, jobTransition, list } from "@/lib/db/adapter-client"

export interface JobStatusTransition {
  jobId: string
  toStatus: string
  actor?: "user" | "agent"
  notes?: string
}

export interface TransitionHistoryItem {
  id: string
  jobId: string
  fromStatus: string | null
  toStatus: string
  actor: string
  notes: string | null
  createdAt: string
}

/** Transicao atomica via RPC app_job_transition (adapter): jobs+history
 *  numa transacao so, idempotente por history_id / ja-no-destino. */
export async function transitionJobStatus(
  jobId: string,
  toStatus: string,
  actor: "user" | "agent" = "user",
  notes?: string
): Promise<{ success: boolean; fromStatus: string | null; toStatus: string }> {
  try {
    const res = await jobTransition({
      jobId, toStatus, actor, notes: notes || undefined,
      historyId: `hist_${crypto.randomUUID()}`,
    })
    const fromStatus = res.changed
      ? ((res.history?.from_status as string | null) ?? null)
      : toStatus
    return { success: true, fromStatus, toStatus }
  } catch (e) {
    if (e instanceof AdapterError && e.status === 404) {
      throw new Error(`Vaga não encontrada com o ID: ${jobId}`)
    }
    throw e
  }
}

export async function transitionJobsInBulk(
  jobIds: string[],
  toStatus: string,
  actor: "user" | "agent" = "user",
  notes?: string
): Promise<{ updatedCount: number }> {
  let updatedCount = 0
  for (const id of jobIds) {
    try {
      const res = await transitionJobStatus(id, toStatus, actor, notes || "Atualização em lote")
      if (res.success && res.fromStatus !== res.toStatus) updatedCount++
    } catch (err) {
      console.error(`Erro ao atualizar status da vaga ${id} em lote:`, err)
    }
  }
  return { updatedCount }
}

export async function getJobTransitionHistory(jobId: string): Promise<TransitionHistoryItem[]> {
  const rows = await list("history", {
    filters: [{ col: "job_id", op: "eq", value: jobId }],
    order: "created_at", dir: "desc",
  })
  return rows.map((r: any) => ({
    id: r.id, jobId: r.job_id, fromStatus: r.from_status,
    toStatus: r.to_status, actor: r.actor, notes: r.notes,
    createdAt: r.created_at,
  }))
}
