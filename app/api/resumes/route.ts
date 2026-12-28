import { NextResponse } from "next/server"
import { getServerSession } from "@/lib/auth/server"
import { getById } from "@/lib/db/adapter-client"
import { getProfileRow } from "@/lib/db/profile-sync"
import { CandidateProfileSchema } from "@/lib/db/profile-schema"
import { createCompiledResume, listCompiledResumes } from "@/lib/db/resume-repository"
import { compileResumeDocument } from "@/lib/services/resume-compiler"

export async function GET() {
  try {
    const session = await getServerSession()
    const userId = session?.user?.id || "local-user"

    const resumes = await listCompiledResumes(userId)
    return NextResponse.json({ resumes })
  } catch (error: any) {
    return NextResponse.json(
      { error: "Falha ao listar currículos compilados", details: error?.message },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const session = await getServerSession()
    const userId = session?.user?.id || "local-user"

    const body = await request.json().catch(() => ({}))
    const { jobId, customTitle } = body

    // Obter perfil do usuário
    const profileRow = await getProfileRow(userId)

    if (!profileRow || !profileRow.structured_json) {
      return NextResponse.json(
        { error: "Perfil do candidato não encontrado. Preencha o perfil antes de compilar." },
        { status: 400 }
      )
    }

    const rawProfile = JSON.parse(profileRow.structured_json)
    const profile = CandidateProfileSchema.parse(rawProfile)

    // Se um jobId for fornecido, buscar contexto da vaga
    let targetJob = undefined
    if (jobId) {
      const jobRow = await getById("jobs", jobId) as any

      if (jobRow) {
        targetJob = {
          id: jobRow.id,
          title: jobRow.title,
          company: jobRow.company,
          description: jobRow.description,
        }
      }
    }

    // Compilar ResumeDocument
    const compiledDoc = compileResumeDocument(profile, targetJob)
    if (customTitle) {
      compiledDoc.title = customTitle
    }

    // Salvar no repositório
    const result = await createCompiledResume(
      userId,
      compiledDoc,
      session?.user?.email || "user",
      jobId ? `Compilado para vaga ${targetJob?.title}` : "Compilação canônica inicial"
    )

    return NextResponse.json({
      success: true,
      resume: result.resume,
      version: result.version,
    })
  } catch (error: any) {
    return NextResponse.json(
      { error: "Falha ao compilar currículo", details: error?.message },
      { status: 500 }
    )
  }
}
