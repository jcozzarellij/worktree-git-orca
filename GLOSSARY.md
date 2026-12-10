# Panel de cambios estilo PyCharm para Orca

Plugin de uso personal que muestra los cambios locales de un workspace de Orca organizados en changelists, al estilo de la ventana "Commit" de PyCharm.

## Lenguaje

**Workspace**:
Un worktree de git o una carpeta de proyecto abierta en Orca; es la unidad sobre la que trabaja el panel. Cada workspace tiene sus propias changelists.
_Avoid_: Proyecto, repo (cuando se habla de la unidad del panel)

**Changelist**:
Grupo con nombre de archivos modificados y versionados de un workspace. Cada archivo pertenece a exactamente una changelist, completo (no por fragmentos).
_Avoid_: Grupo, carpeta, lista de cambios

**Changelist activa**:
La changelist que recibe los archivos que se modifican o se añaden a git y aún no tienen changelist. Hay exactamente una por workspace; por defecto se llama "Changes".
_Avoid_: Changelist por defecto, default

**Unversioned Files**:
Sección fija con los archivos nuevos que git aún no rastrea. No es una changelist: sus archivos no se pueden mover a una hasta añadirlos a git, aunque sí se pueden marcar para commit.
_Avoid_: Untracked, archivos nuevos

**Selección de commit**:
El conjunto de archivos marcados con su casilla; define exactamente qué entra en el próximo commit, sin importar el staging de git.
_Avoid_: Staged, índice

**Instrucciones de commit**:
Plantilla de texto editable que se le da a la IA para generar el mensaje de commit a partir de la Selección de commit. Hay una global y, opcionalmente, una propia de cada repo que tiene prioridad.
_Avoid_: Prompt, plantilla del commit

**Commits pendientes**:
Sección fija bajo las changelists con los commits **Por subir** (los que enviaría un push: los que el upstream no tiene o, sin upstream, los que no están en ninguna rama remota) y **Por bajar** (los del upstream que la rama aún no tiene, según el último fetch).
_Avoid_: Outgoing/incoming en la interfaz, commits locales

**Rollback**:
Descartar los cambios locales de un archivo para devolverlo a su estado en el último commit; un archivo recién añadido vuelve a Unversioned Files sin borrarse del disco.
_Avoid_: Revert (en git es otra cosa: crear un commit inverso), discard
