# El commit usa la selección de casillas e ignora el staging de git

El panel replica el modelo de PyCharm: lo que entra en un commit es exactamente la Selección de commit (las casillas marcadas), no lo que haya en el índice de git. Por eso el commit se hace con `git commit --only -- <rutas>` y el panel no muestra el staging. Elegimos esto frente a "las casillas hacen `git add`/`git reset`" porque las changelists y las casillas son el modelo mental del usuario, y mezclarlas con el índice produciría commits con archivos que no se ven marcados.

**Consecuencias**: algo añadido al índice desde la terminal (`git add`) no entra en el commit del panel si su casilla no está marcada. "Add to VCS" sí hace `git add`, pero solo para que git empiece a rastrear el archivo.
