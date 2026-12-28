import { NextResponse } from "next/server"
import { list } from "@/lib/db/adapter-client"
import { getCandidateProfile } from "@/lib/db/profile-sync"
import { analyzeCandidateSkillGapsWithAI } from "@/lib/services/upskill-service"

export async function GET() {
  try {
    const profile = await getCandidateProfile()
    if (!profile) {
      return NextResponse.json(
        { error: "Perfil do candidato não encontrado para análise de upskilling" },
        { status: 400 }
      )
    }

    const jobs = await list("jobs") as Array<{ title: string; company: string; description: string }>

    const upskillReport = await analyzeCandidateSkillGapsWithAI(profile, jobs)

    return NextResponse.json({
      success: true,
      upskillReport,
    })
  } catch (error: any) {
    return NextResponse.json(
      { error: "Falha ao gerar relatório de upskilling", details: error?.message },
      { status: 500 }
    )
  }
}
