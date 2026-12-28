// Refactor 2026-12-27: domínio no Supabase CT238 via adapter CT223.
// Unica camada que fala com o adapter CT223 (172.17.0.1:3101, claim
// svc:lia-job-search no adapter; o app nao ve credencial nenhuma).
// Borda de tipos: PG devolve jsonb objeto / boolean / timestamptz ISO;
// o app (legado SQLite) espera *_json string / is_active 0|1 / data string.
// normalizeRow converte na leitura; a escrita passa como o app ja produz
// (adapter aceita *_json string e is_active 0|1). Colunas seguem snake_case,
// como todo o codigo atual ja usa — sem conversao camel que criaria drift.

// Lido a cada chamada: testes apontam p/ adapter fake sem reimportar.
function base(): string {
  return process.env.LJS_ADAPTER_URL ?? "http://172.17.0.1:3101";
}

export type Resource =
  | "jobs" | "history" | "profile" | "resumes" | "compiled" | "versions"
  | "applications" | "events" | "interviews" | "agent-runs";

export type Row = Record<string, unknown>;
export type Filter = {
  col: string;
  op: "eq" | "neq" | "in" | "gte" | "lte" | "gt" | "lt" | "is_null" | "ilike";
  value?: unknown;
};

export class AdapterError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "AdapterError";
  }
}

const JSON_COLS = new Set([
  "structured_json", "document_json", "patch_json", "snapshot_json",
  "metadata_json", "prep_guide_json",
]);

export function normalizeRow<T extends Row>(row: T): T {
  const out: Row = { ...row };
  for (const col of JSON_COLS) {
    if (col in out && out[col] !== null && typeof out[col] !== "string") {
      out[col] = JSON.stringify(out[col]);
    }
  }
  if (typeof out.is_active === "boolean") out.is_active = out.is_active ? 1 : 0;
  // resumes: PG guarda storage_path; app legado le storage_filename
  if ("storage_path" in out && !("storage_filename" in out)) {
    out.storage_filename = out.storage_path;
  }
  return out as T;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base() + path, {
    method,
    cache: "no-store",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | { error?: string }
    | T
    | null;
  if (!res.ok) {
    throw new AdapterError(
      res.status,
      (data as { error?: string } | null)?.error ?? `adapter ${res.status}`,
    );
  }
  return data as T;
}

export async function query<T extends Row = Row>(
  resource: Resource,
  opts: {
    filters?: Filter[];
    order?: string;
    dir?: "asc" | "desc";
    limit?: number;
    offset?: number;
  } = {},
): Promise<{ rows: T[]; total: number }> {
  const data = await call<{ rows: T[]; total: number }>("POST", "/query", {
    resource,
    filters: opts.filters ?? [],
    order: opts.order ?? "id",
    dir: opts.dir ?? "asc",
    limit: opts.limit ?? 1000,
    offset: opts.offset ?? 0,
  });
  return { rows: data.rows.map((r) => normalizeRow(r)), total: data.total };
}

export async function list<T extends Row = Row>(
  resource: Resource,
  opts: Parameters<typeof query>[1] = {},
): Promise<T[]> {
  return (await query<T>(resource, opts)).rows;
}

export async function getById<T extends Row = Row>(
  resource: Resource,
  id: string,
): Promise<T | null> {
  try {
    return normalizeRow(await call<T>("GET", `/${resource}/${encodeURIComponent(id)}`));
  } catch (e) {
    if (e instanceof AdapterError && e.status === 404) return null;
    throw e;
  }
}

export async function insert<T extends Row = Row>(
  resource: Resource,
  row: Row,
): Promise<T> {
  return normalizeRow(await call<T>("POST", `/${resource}`, row));
}

export async function upsert<T extends Row = Row>(
  resource: Resource,
  row: Row,
  conflict: string[],
  opts: { onConflict?: "update" | "nothing"; updateCols?: string[] } = {},
): Promise<{ row: T; action: "inserted" | "updated" | "existing" }> {
  const data = await call<{ row: T; action: "inserted" | "updated" | "existing" }>(
    "POST",
    `/${resource}/upsert`,
    {
      row,
      conflict,
      on_conflict: opts.onConflict ?? "update",
      ...(opts.updateCols ? { update_cols: opts.updateCols } : {}),
    },
  );
  return { row: normalizeRow(data.row), action: data.action };
}

export async function patch<T extends Row = Row>(
  resource: Resource,
  id: string,
  changes: Row,
): Promise<T | null> {
  try {
    return normalizeRow(
      await call<T>("PATCH", `/${resource}/${encodeURIComponent(id)}`, changes),
    );
  } catch (e) {
    if (e instanceof AdapterError && e.status === 404) return null;
    throw e;
  }
}

export async function remove(resource: Resource, id: string): Promise<boolean> {
  try {
    await call("DELETE", `/${resource}/${encodeURIComponent(id)}`);
    return true;
  } catch (e) {
    if (e instanceof AdapterError && e.status === 404) return false;
    throw e;
  }
}

export async function jobTransition(input: {
  jobId: string;
  toStatus: string;
  actor?: string;
  notes?: string;
  historyId?: string;
  expectedFrom?: string;
}): Promise<{ job: Row; history: Row | null; changed: boolean; idempotent: boolean }> {
  const data = await call<{
    job: Row; history: Row | null; changed: boolean; idempotent: boolean;
  }>("POST", "/jobs/transition", {
    job_id: input.jobId,
    to_status: input.toStatus,
    actor: input.actor,
    notes: input.notes,
    history_id: input.historyId,
    expected_from: input.expectedFrom,
  });
  return { ...data, job: normalizeRow(data.job) };
}

/** Primeira linha de uma query filtrada, ou null. */
export async function first<T extends Row = Row>(
  resource: Resource,
  filters: Filter[],
  opts: { order?: string; dir?: "asc" | "desc" } = {},
): Promise<T | null> {
  const { rows } = await query<T>(resource, { filters, ...opts, limit: 1 });
  return rows[0] ?? null;
}
