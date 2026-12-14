# Changes: ventana de commit estilo PyCharm para Orca

Plugin para [Orca](https://github.com/stablyai/orca) que muestra los cambios locales de cada workspace en un panel lateral, organizados en changelists, al estilo de la ventana **Commit** de PyCharm. Lo que entra en el próximo commit lo decides con casillas, sin pelearte con el staging de git.

## Qué hace

- **Changelists.** Agrupa los archivos modificados en listas con nombre. Cada workspace tiene las suyas y la *changelist activa* recibe los archivos nuevos. Los archivos se mueven arrastrándolos o desde el menú contextual.
- **Selección de commit por casillas.** Lo marcado es exactamente lo que se commitea, esté o no en el índice de git ([ADR-0001](docs/adr/0001-commit-por-casillas-ignora-staging.md)).
- **Unversioned Files.** Los archivos que git aún no rastrea aparecen en su propia sección. Puedes marcarlos para commit o añadirlos a git.
- **Commit, Commit and Push y Amend** desde el botón y su flecha. Push crea el upstream si no existe y nunca fuerza.
- **Mensaje con IA (✨).** Genera el mensaje de commit a partir de la selección, con instrucciones editables (⚙).
- **Historial de mensajes.** Vuelve a llenar la caja con uno de los 10 últimos mensajes de commit de la rama.
- **Commits pendientes.** La sección *COMMITS* lista lo que está **Por subir** y **Por bajar**. Cada commit se despliega con sus archivos, y el diff de cada archivo se abre en una pestaña de Orca.
- **Push seguro.** Antes de subir hace fetch. Si el remoto tiene commits que no tienes, no sube nada y te ofrece **Pull con rebase**, que pone tus commits encima sin commit de merge y conserva tus cambios sin commit.
- **Fetch y Pull** (`--ff-only`) desde la barra de herramientas.
- **Acciones de archivo:** Show Diff (en la pestaña de diff de Orca), Open in Difftool, Rollback, Delete, Add to VCS, Jump to Source, Copy Path y Copy Relative Path.
- **Atajo de Source Control.** Reemplaza el atajo de Source Control de Orca para mostrar u ocultar este panel.

## Requisitos

- Orca 1.4.291 o superior (app de escritorio).
- Git en el `PATH`.
- Para el mensaje con IA: [Claude Code](https://claude.com/claude-code) (`claude`) instalado y con sesión iniciada.

## Instalación

### Desde una URL de Git (recomendado)

En Orca: **Plugins → Añadir plugin → Desde una URL de Git** y pega:

```text
https://github.com/jcozzarellij/worktree-git-orca/tree/dist
```

Orca muestra los permisos que pide el plugin; acéptalos. El panel aparece en la barra lateral derecha como **Changes**.

Desde la terminal es lo mismo (la primera vez responde `approval_required` con el comando exacto para repetirlo con `--approve ap1-…`):

```powershell
& "$env:LOCALAPPDATA\Programs\orca\resources\bin\orca.cmd" plugin install https://github.com/jcozzarellij/worktree-git-orca/tree/dist
```

La URL apunta a la rama `dist`, que contiene solo el plugin: Orca necesita `orca-plugin.json` en la raíz, y en `main` está en `plugin/`. **Para actualizar**, usa la actualización de plugins de Orca o `orca plugin update`.

### Desde una carpeta

Para usar tu copia local (por ejemplo, mientras desarrollas): clona el repositorio y en Orca elige **Añadir plugin → Desde una carpeta** con la carpeta `plugin/`, o:

```powershell
git clone https://github.com/jcozzarellij/worktree-git-orca.git C:\Proyectos\worktree-git-orca
& "$env:LOCALAPPDATA\Programs\orca\resources\bin\orca.cmd" plugin install C:\Proyectos\worktree-git-orca\plugin
```

### Permisos que pide

- Leer y escribir workspaces: abrir archivos y diffs en el editor de Orca.
- Sus propios ajustes: las instrucciones de commit.
- Contribuciones: el panel *Changes*, el comando que reemplaza el atajo de Source Control y el editor *Commit diff* para archivos `.commitdiff`.

## Uso

| Acción | Cómo |
| --- | --- |
| Marcar o desmarcar para commit | Casilla, o `Espacio` sobre la fila |
| Ver el diff de un archivo | Doble clic, `Enter` o `Ctrl+D` |
| Commit | Botón **Commit** o `Ctrl+Enter` en el mensaje |
| Commit and Push / Amend | Flecha junto a **Commit** |
| Generar el mensaje con IA | ✨ o `Ctrl+Alt+G` (una segunda pulsación cancela) |
| Reusar un mensaje reciente | Botón de historial junto a ✨ |
| Rollback | `Ctrl+Alt+Z` |
| Mover a otra changelist | Arrastrar, o `Alt+Mayús+M` |
| Editar changelist | `F2` |
| Abrir en el editor | `F4` |
| Borrar | `Supr` |
| Añadir a git | `Alt+Mayús+A` |

El menú contextual (clic derecho) reúne todas las acciones de archivo y de changelist.

### Sección COMMITS

- **Por subir:** los commits que el upstream no tiene (`@{u}..HEAD`). Sin upstream, los que no están en ninguna rama remota.
- **Por bajar:** los commits del upstream que tu rama no tiene (`HEAD..@{u}`), según el último Fetch.
- Al pulsar un commit ves sus archivos, y al pulsar un archivo se abre su diff en ese commit en una pestaña de Orca.
- **Push** hace fetch primero y se detiene si hay commits por bajar.
- **Pull** aparece cuando no tienes nada por subir. **Rebase** (Pull con rebase) aparece cuando hay commits a ambos lados. Si el rebase choca con un conflicto, se deshace solo y tu rama y tus archivos quedan como estaban.

Los diffs de commits se guardan como archivos `.commitdiff` en `.git/orca-diffs/`. En un worktree enlazado van a `.orca-diffs/` en la raíz, ignorada mediante `.git/info/exclude`. Se conservan los 20 más recientes y nunca aparecen en `git status`.

### Instrucciones de commit

El botón ⚙ abre el idioma, el modelo, el esfuerzo y la plantilla que se le pasan a la IA. Un repo puede traer sus propias instrucciones en `.orca/commit-instructions.md`, que tienen prioridad sobre la plantilla global.

## Desarrollo

```text
plugin/          el plugin (sin build ni dependencias)
  src/           worker: todo lo que ejecuta git
  src/shared/    lógica pura compartida con el panel, con sus tests
  panel/         panel HTML (no ejecuta git: todo va por plugin.request)
  editor/        editor .commitdiff
  test/          tests del worker contra repos git reales
docs/            ADRs, referencia de la API de plugins de Orca, QA manual
```

- `npm run check` valida spawn, tipos, manifest y tests. Es el gate de cada cambio y lo ejecuta el hook `.githooks/pre-commit`.
- `npm run release` publica `plugin/` como raíz de la rama `dist` (`git subtree split`) y la sube: es lo que instala la URL de Git. Ejecútalo desde `main`, sin cambios pendientes, después de commitear.
- Cargar el plugin en el Orca que tienes abierto y verificarlo: [docs/orca-plugin/dev-loop.md](docs/orca-plugin/dev-loop.md).
- Cómo se testea: [docs/orca-plugin/testing.md](docs/orca-plugin/testing.md). Lista de QA manual: [docs/orca-plugin/manual-qa.md](docs/orca-plugin/manual-qa.md).
- API de plugins y particularidades de Windows: [docs/orca-plugin/api.md](docs/orca-plugin/api.md).
- Vocabulario del dominio: [GLOSSARY.md](GLOSSARY.md). Criterios de revisión: [CODING_STANDARDS.md](CODING_STANDARDS.md).
