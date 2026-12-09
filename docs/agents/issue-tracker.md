# Issue tracker: GitHub

Los issues y las especificaciones de este repo viven como issues de GitHub. Usa la CLI `gh` para todas las operaciones.

## Convenciones

- **Crear un issue**: `gh issue create --title "..." --body "..."`. Usa un heredoc para cuerpos de varias líneas.
- **Leer un issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **Listar issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` con los filtros `--label` y `--state` que correspondan.
- **Hacer un issue sub-issue de un padre**: `gh issue create --parent <parent> ...`, o `gh issue edit <parent> --add-sub-issue <child>` después (`gh` 2.94+). Con `gh` más antiguo: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (id de base de datos, como en **Bloqueos** más abajo). Sin sub-issues, pon `Part of #<parent>` al inicio del cuerpo del hijo.
- **Bloqueos**: usa las **dependencias nativas de issues** de GitHub, la representación canónica y visible en la interfaz. Añade una relación con `gh issue create --blocked-by <n>,<n> ...` o `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Con `gh` más antiguo: `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, donde `<blocker-db-id>` es el **id de base de datos** numérico del bloqueador (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _no_ el `#number` ni el `node_id`). Donde no haya dependencias disponibles, usa una línea `Blocked by: #<n>, #<n>` al inicio del cuerpo del hijo. Un ticket queda desbloqueado cuando todos sus bloqueadores están cerrados.
- **Contar bloqueadores abiertos**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (solo bloqueadores abiertos; 0 significa que se puede empezar). `gh issue view <n> --json blockedBy` también lista los cerrados, así que fíltralo: `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comentar un issue**: `gh issue comment <number> --body "..."`
- **Añadir / quitar etiquetas**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Cerrar**: publica la explicación con `gh issue comment <number> --body "..."` y luego `gh issue close <number>`. En un issue ya cerrado, `gh issue close --comment` descarta el comentario y aun así termina con código 0.

Deduce el repo a partir de `git remote -v`; `gh` lo hace automáticamente cuando se ejecuta dentro de un clon.

Crea issues solo en el repo propio del usuario. Nunca en `mattpocock/skills` (el repo de donde vienen estos skills) salvo que el usuario sea su dueño. En un fork, `gh` puede apuntar por defecto al repo padre, así que antes del primer `gh issue create` de una sesión comprueba el destino con `gh repo view --json nameWithOwner` y confírmalo con el usuario si no es su repo.

## Pull requests como superficie de triage

**PRs como superficie de solicitudes: no.** _(Cámbialo a `yes` si este repo trata los PRs externos como solicitudes de funcionalidad; `/triage` lee esta opción.)_

Con `yes`, los PRs pasan por las mismas etiquetas y estados que los issues, usando los equivalentes `gh pr`:

- **Leer un PR**: `gh pr view <number>`, luego `gh pr view <number> --comments` (fuera de una TTY, `--comments` imprime solo los comentarios, no el cuerpo) y `gh pr diff <number>` para el diff.
- **Listar PRs externos para triage**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comentar / etiquetar / cerrar**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub comparte una sola numeración entre issues y PRs, así que un `#42` suelto puede ser cualquiera de los dos: resuélvelo con `gh pr view 42` y, si falla, `gh issue view 42`.

## Cuando un skill dice "publish to the issue tracker"

Crea un issue de GitHub.

## Cuando un skill dice "fetch the relevant ticket"

Léelo como en **Leer un issue** arriba.

## Operaciones de wayfinding

Las usa `/wayfinder`. El **mapa** es un único issue con issues **hijos** como tickets.

- **Mapa**: un único issue con la etiqueta `wayfinder:map`, que contiene el cuerpo Notes / Decisions-so-far / Fog. `gh issue create --label wayfinder:map`.
- **Ticket hijo**: un issue vinculado al mapa como sub-issue de GitHub (ver **Hacer un issue sub-issue de un padre**). Donde no haya sub-issues, añade el hijo a una lista de tareas en el cuerpo del mapa y pon `Part of #<map>` al inicio del cuerpo del hijo. Etiquetas: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Una vez reclamado, el ticket se asigna al desarrollador que lo lleva.
- **Bloqueos**: ver **Bloqueos** en Convenciones.
- **Consulta de frontera**: lista los hijos abiertos del mapa (`gh issue list --state open`, limitado a los sub-issues / lista de tareas del mapa), descarta los que tengan un bloqueador abierto (ver **Contar bloqueadores abiertos**, o un issue abierto en la línea `Blocked by`) o un asignado; gana el primero en el orden del mapa.
- **Reclamar**: `gh issue edit <n> --add-assignee @me`, la primera escritura de la sesión.
- **Resolver**: `gh issue comment <n> --body "<answer>"`, luego `gh issue close <n>`, y después añade un puntero de contexto (resumen + enlace) a Decisions-so-far del mapa.
