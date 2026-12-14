# Governança, arquitetura e evidências — Lia Job Search

Índice público para continuidade deste fork. Não reproduz dados de candidatos, configuração privada ou procedimentos de produção.

| Área do padrão | Fonte ou estado |
|---|---|
| Produto, proposta e escopo | [Visão e fluxo](../README.md#what-this-is). Mudanças de produto devem ser aprovadas e rastreadas em PR; não há roadmap independente comprovado nesta revisão. |
| Operação e instruções de agentes | [Instruções canônicas](../AGENTS.md) e [início rápido](../README.md#quick-start). Não duplique regras do agente. |
| Arquitetura e orquestração | [Fluxo de candidatura](../README.md#how-apply-works), [estrutura de arquivos](../README.md#file-structure) e [painel Web](../README.md#web-dashboard-nextjs-ui). |
| Engenharia, upstream e releases | [Atualização do fork](../README.md#staying-up-to-date) e [licença](../LICENSE). Preserve atribuição e registre as revisões local e upstream separadamente. Versão aprovada em produção: não verificada nesta revisão. |
| Segurança, controle e testes | [CI](../.github/workflows/ci.yml): lints, proteções de permissões e testes de fixtures. Não equivale a validação real de portais nem a homologação de produção. |
| Fontes e decisões | Use referências versionadas e registre decisões no PR correspondente. Crie ADR para nova decisão arquitetural aprovada, não para inventar histórico. |

## Critérios de continuidade

- Antes de atualizar o fork: registrar origem e SHA de base; reconciliar customizações sem sobrescrevê-las; revisar diferenças de permissão e dados; executar o CI.
- Use exclusivamente fixtures sintéticas para demonstração. Dados pessoais, credenciais, CVs e artefatos de candidatura individuais não pertencem ao repositório público.
- Não trate descoberta, aprovação de rascunho, envio real e resposta como o mesmo estado. Não envie candidaturas durante validação documental.
- Para release ou rollback: vincular SHA, job de CI e artefato anterior quando identificado. Quando não houver evidência, registrar `NÃO VERIFICADO`. Não criar manifestos ou checksums vazios.
