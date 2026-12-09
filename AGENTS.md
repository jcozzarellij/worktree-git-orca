## Agent skills

### Issue tracker

Los issues se gestionan en GitHub Issues de jcozzarellij/worktree-git-orca (con `gh`). Ver `docs/agents/issue-tracker.md`.

### Triage labels

Vocabulario por defecto: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. Ver `docs/agents/triage-labels.md`.

### Domain docs

Contexto único: un `GLOSSARY.md` en la raíz más `docs/adr/`. Ver `docs/agents/domain.md`.

## Plugin de Orca (`plugin/`)

API, gotchas de Windows y atajos reservados por Orca: `docs/orca-plugin/api.md`. Tests: `docs/orca-plugin/testing.md`. Verificar en el Orca real: `docs/orca-plugin/dev-loop.md`. Gate de cada cambio: `npm run check` (lo ejecuta el hook `.githooks/pre-commit`).

## Commits y PRs

Los mensajes de commit y las descripciones de PR terminan en el propio mensaje: sin `Co-Authored-By`, "Generated with Claude" ni ninguna otra autoría o coautoría de Claude/Anthropic.
