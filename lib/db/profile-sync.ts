import fs from "node:fs"
import path from "node:path"
import { first, list, upsert } from "@/lib/db/adapter-client"
import { dataPath } from "@/lib/runtime/data-directory"
import { CandidateProfile, CandidateProfileSchema } from "@/lib/db/profile-schema"

function renderClaudeMdSection(profile: CandidateProfile): string {
  const { identity, targetPreferences, preferences, constraints, skills, experiences, projects, education, certifications } = profile

  const languagesText = identity.languages.map((l) => `${l.language} (${l.level})`).join(", ") || "N/A"
  const primarySkills = skills.primary.join(", ") || "N/A"
  const secondarySkills = skills.secondary.join(", ") || "N/A"
  const domainSkills = skills.domains.join(", ") || "N/A"
  const toolsSkills = skills.tools.join(", ") || "N/A"

  const eduLines = education.length > 0
    ? education.map((e) => `- **${e.degree} em ${e.field}** (${e.startYear}-${e.endYear}) - ${e.institution}${e.thesis ? `\n  - Tese: "${e.thesis}"` : ""}`).join("\n")
    : "- N/A"

  const expLines = experiences.length > 0
    ? experiences.map((exp) => {
        const bullets = exp.highlights.map((h) => `  - ${h}`).join("\n")
        return `- **${exp.role}** (${exp.startDate} - ${exp.endDate}) - **${exp.company}** (${exp.location})\n${bullets}`
      }).join("\n")
    : "- N/A"

  const projLines = (projects && projects.length > 0)
    ? projects.map((p) => {
        const stack = p.techStack.length > 0 ? ` [${p.techStack.join(", ")}]` : ""
        const bullets = p.highlights.map((h) => `  - ${h}`).join("\n")
        return `- **${p.name}** (${p.role || "Projeto"})${stack}\n  ${p.description}\n${bullets}`
      }).join("\n")
    : "- N/A"

  const certLines = certifications && certifications.length > 0
    ? certifications.map((c) => `- **${c.name}**${c.hours ? ` - ${c.hours}h` : ""} - concluído em ${c.completedDate}`).join("\n")
    : "- N/A"

  const evidenceSkillLines = (skills.evidences && skills.evidences.length > 0)
    ? skills.evidences.map((e) => {
        const ev = e.evidence.length > 0 ? `: ${e.evidence.join("; ")}` : ""
        const ver = e.verified ? " [verificado]" : ""
        return `- **${e.skill}**${e.proficiency ? ` (${e.proficiency})` : ""}${ver}${ev}`
      }).join("\n")
    : "- N/A"

  const energizingLines = (preferences.energizingActivities && preferences.energizingActivities.length > 0)
    ? preferences.energizingActivities.map((a) => `- ${a}`).join("\n")
    : "- N/A"

  const drainingLines = (preferences.drainingActivities && preferences.drainingActivities.length > 0)
    ? preferences.drainingActivities.map((a) => `- ${a}`).join("\n")
    : "- N/A"

  const transferableLines = (preferences.transferableSkills && preferences.transferableSkills.length > 0)
    ? preferences.transferableSkills.map((t) => `- ${t}`).join("\n")
    : "- N/A"

  const sectorsLines = targetPreferences.targetSectors.length > 0
    ? targetPreferences.targetSectors.map((s) => `- ${s}`).join("\n")
    : "- N/A"

  const dealbreakerLines = (constraints.dealbreakers.length > 0 ? constraints.dealbreakers : targetPreferences.dealbreakers).length > 0
    ? (constraints.dealbreakers.length > 0 ? constraints.dealbreakers : targetPreferences.dealbreakers).map((d) => `- ${d}`).join("\n")
    : "- N/A"

  return `## Candidate Profile

### Identity
- **Name:** ${identity.fullName}
- **Location:** ${identity.location || "N/A"} (${constraints.commute || targetPreferences.commuteConstraints || "Sem restrições"})
- **Email:** ${identity.email}
- **Phone:** ${identity.phone || "N/A"}
- **Languages:** ${languagesText}
- **Status:** ${identity.employmentStatus}
- **Notice Period:** ${constraints.noticePeriod || "Imediato"}
- **LinkedIn headline:** "${identity.headline || "N/A"}"
- **LinkedIn:** ${identity.linkedinUrl || "N/A"}
- **GitHub:** ${identity.githubUrl || "N/A"}

### Summary
${identity.summary || "N/A"}

### Education
${eduLines}

### Professional Experience
${expLines}

### Key Projects
${projLines}

### Technical Skills & Evidence
- **Primary:** ${primarySkills}
- **Secondary:** ${secondarySkills}
- **Domain:** ${domainSkills}
- **Software:** ${toolsSkills}
- **Verified Evidences:**
${evidenceSkillLines}

### Transferable Skills
${transferableLines}

### Energizing Activities
${energizingLines}

### Draining Activities
${drainingLines}

### Certifications
${certLines}

### Target Sectors
${sectorsLines}

### Deal-breakers & Constraints
${dealbreakerLines}`
}

function updateFileSection(filePath: string, newSection: string): void {
  if (!fs.existsSync(filePath)) return

  try {
    const content = fs.readFileSync(filePath, "utf-8")
    const marker = "## Candidate Profile"

    if (content.includes(marker)) {
      const parts = content.split(marker)
      // Preserva o que veio antes do "## Candidate Profile"
      const prefix = parts[0]
      // Procura a próxima seção de nível 2 (## Repo Structure ou similar)
      const remainder = parts[1]
      const nextHeaderIdx = remainder.search(/^##\s+(?!Candidate Profile)/m)

      let suffix = ""
      if (nextHeaderIdx !== -1) {
        suffix = "\n\n" + remainder.slice(nextHeaderIdx)
      }

      const updated = `${prefix.trimEnd()}\n\n${newSection}${suffix}`
      fs.writeFileSync(filePath, updated, "utf-8")
    } else {
      // Se a tag não existia, insere após o cabeçalho
      const updated = `${content.trimEnd()}\n\n${newSection}\n`
      fs.writeFileSync(filePath, updated, "utf-8")
    }
  } catch (err) {
    console.error(`Falha ao sincronizar arquivo ${filePath}:`, err)
  }
}

export async function syncCandidateProfile(userId: string, rawProfile: unknown): Promise<CandidateProfile> {
  const profile = CandidateProfileSchema.parse(rawProfile)
  const structuredJson = JSON.stringify(profile, null, 2)
  const summary = profile.identity.summary || `${profile.identity.fullName} - ${profile.identity.headline}`

  // 1. Upsert no Supabase via adapter (conflito em user_id, id estavel)
  await upsert("profile", {
    id: crypto.randomUUID(),
    user_id: userId,
    full_name: profile.identity.fullName,
    email: profile.identity.email,
    phone: profile.identity.phone,
    location: profile.identity.location,
    headline: profile.identity.headline,
    summary,
    linkedin_url: profile.identity.linkedinUrl,
    github_url: profile.identity.githubUrl,
    structured_json: structuredJson,
  }, ["user_id"], { updateCols: ["full_name","email","phone","location","headline","summary","linkedin_url","github_url","structured_json"] })

  // 2. Grava JSON em data/profile/profile.json
  try {
    const jsonPath = dataPath("profile", "profile.json")
    const dir = path.dirname(jsonPath)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(jsonPath, structuredJson, "utf-8")
  } catch (err) {
    console.error("Falha ao salvar profile.json:", err)
  }

  // 3. Sincroniza arquivos Markdown (CLAUDE.md e 01-candidate-profile.md)
  const markdownSection = renderClaudeMdSection(profile)
  updateFileSection(path.join(process.cwd(), "CLAUDE.md"), markdownSection)
  updateFileSection(path.join(process.cwd(), ".claude", "skills", "job-application-assistant", "01-candidate-profile.md"), markdownSection)

  return profile
}

/** Perfil mais recente (adapter) com fallback p/ profile.json local. */
export async function getCandidateProfile(): Promise<CandidateProfile | null> {
  try {
    const rows = await list("profile", { order: "updated_at", dir: "desc", limit: 1 })
    const structured = rows[0]?.structured_json
    if (typeof structured === "string" && structured) {
      return CandidateProfileSchema.parse(JSON.parse(structured))
    }
  } catch {}

  try {
    const jsonPath = dataPath("profile", "profile.json")
    if (fs.existsSync(jsonPath)) {
      return CandidateProfileSchema.parse(JSON.parse(fs.readFileSync(jsonPath, "utf-8")))
    }
  } catch {}

  return null
}

/** Linha crua do profile por user_id (rotas que leem structured_json/summary). */
export async function getProfileRow(userId: string): Promise<Record<string, any> | null> {
  return first("profile", [{ col: "user_id", op: "eq", value: userId }])
}
