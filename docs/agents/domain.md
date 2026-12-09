# Documentación de dominio

Cómo deben usar los skills de ingeniería la documentación de dominio de este repo al explorar el código.

## Antes de explorar, lee esto

- **`GLOSSARY.md`** en la raíz del repo, o
- **`GLOSSARY-MAP.md`** en la raíz si existe: apunta a un `GLOSSARY.md` por contexto. Lee cada uno que sea relevante para el tema.
- **`docs/adr/`**: lee los ADR que toquen el área en la que vas a trabajar. En repos multicontexto, revisa también `src/<context>/docs/adr/` para decisiones propias de cada contexto.

Si alguno de estos archivos no existe, **continúa sin decir nada**. No señales su ausencia ni sugieras crearlos de antemano. El skill `/domain-modeling` (al que se llega mediante `/grill-with-docs` y `/improve-codebase-architecture`) los crea cuando hace falta, a medida que se resuelven términos o decisiones.

## Estructura de archivos

Repo de contexto único (la mayoría):

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

Repo multicontexto (hay un `GLOSSARY-MAP.md` en la raíz):

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← decisiones de todo el sistema
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← decisiones propias del contexto
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## Usa el vocabulario del glosario

Cuando tu resultado nombre un concepto del dominio (en el título de un issue, una propuesta de refactor, una hipótesis, el nombre de un test), usa el término tal como lo define `GLOSSARY.md`. No derives hacia sinónimos que el glosario evita explícitamente.

Si el concepto que necesitas aún no está en el glosario, es una señal: o estás inventando lenguaje que el proyecto no usa (reconsidéralo) o hay un hueco real (anótalo para `/domain-modeling`).

## Señala conflictos con los ADR

Si tu resultado contradice un ADR existente, dilo explícitamente en vez de ignorarlo en silencio:

> _Contradice el ADR-0007 (pedidos con event sourcing), pero vale la pena reabrirlo porque…_
