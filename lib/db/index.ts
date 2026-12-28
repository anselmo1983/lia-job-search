import fs from "node:fs"
import path from "node:path"
import Database from "better-sqlite3"
import { dataPath } from "@/lib/runtime/data-directory"

/**
 * SQLite local SOMENTE para auth (better-auth: user/session/account/
 * verification). Refactor 2026-12-27: o dominio (jobs, profile,
 * applications, ...) vive no Supabase CT238 via lib/db/adapter-client.ts
 * (adapter CT223). Senha/sessoes nao migram. Mesmo arquivo lia.db de
 * producao: tabelas de dominio antigas ficam como rollback congelado,
 * nenhum codigo as le ou escreve. DDL so garante as tabelas de auth.
 */
const DB_PATH = dataPath("database", "lia.db")

function ensureDbDir(dbPath: string): void {
  try {
    const dir = path.dirname(dbPath)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  } catch {}
}

export const dbPath = DB_PATH

let instance: Database.Database | null = null

export function getAuthDb(): Database.Database {
  if (instance) return instance
  ensureDbDir(DB_PATH)
  const db = new Database(DB_PATH)
  db.pragma("journal_mode = WAL")
  db.pragma("busy_timeout = 5000")
  db.pragma("foreign_keys = ON")
  db.exec(`
    CREATE TABLE IF NOT EXISTS user (
      id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE, emailVerified INTEGER NOT NULL DEFAULT 0,
      image TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session (
      id TEXT PRIMARY KEY NOT NULL, expiresAt INTEGER NOT NULL,
      token TEXT NOT NULL UNIQUE, createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL, ipAddress TEXT, userAgent TEXT,
      userId TEXT NOT NULL REFERENCES user (id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS account (
      id TEXT PRIMARY KEY NOT NULL, accountId TEXT NOT NULL,
      providerId TEXT NOT NULL,
      userId TEXT NOT NULL REFERENCES user (id) ON DELETE CASCADE,
      accessToken TEXT, refreshToken TEXT, idToken TEXT,
      accessTokenExpiresAt INTEGER, refreshTokenExpiresAt INTEGER,
      scope TEXT, password TEXT,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verification (
      id TEXT PRIMARY KEY NOT NULL, identifier TEXT NOT NULL,
      value TEXT NOT NULL, expiresAt INTEGER NOT NULL,
      createdAt INTEGER, updatedAt INTEGER
    );
  `)
  instance = db
  return instance
}
