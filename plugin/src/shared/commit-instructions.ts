// Commit instructions (GLOSSARY): the template given to the AI to write the
// commit message. Pure: the worker fills it, the panel's config view (#11)
// shows the default and the variable list.

export const TEMPLATE_VARIABLES = ['branch', 'changelist', 'status', 'diff', 'recent_commits', 'hint', 'language'] as const

export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number]

export const DEFAULT_TEMPLATE = `Genera SOLO el mensaje de commit para los cambios de abajo. No ejecutes comandos ni hagas preguntas. Responde únicamente con el mensaje, sin comillas ni explicaciones.

Rama: {{branch}}
Changelist: {{changelist}}
Archivos: {{status}}
Diff: {{diff}}
Commits recientes: {{recent_commits}}
Pista del usuario (puede estar vacía): {{hint}}

Formato: Conventional Commits en {{language}} (si es "repo", el idioma de los commits recientes; inglés si no hay).
\`type(scope): summary\`, types: feat, fix, refactor, style, docs, test, chore, build. Imperativo, menos de 72 caracteres.
Añade cuerpo solo si el porqué no es obvio.
Nunca añadas Co-Authored-By, "Generated with Claude", enlaces de sesión, trailers ni ninguna atribución a Claude/Anthropic.
`

export type Language = 'es' | 'en' | 'repo'

export const LANGUAGES: readonly Language[] = ['es', 'en', 'repo']

/** How {{language}} reads inside the template. */
export const LANGUAGE_TEXT: Record<Language, string> = { es: 'español', en: 'inglés', repo: 'repo' }

/** Repo-local instructions, relative to the repository root; they win over the global template. */
export const REPO_INSTRUCTIONS_FILE = '.orca/commit-instructions.md'

/** Everything the generation depends on besides the commit selection. */
export type GenerateConfig = {
  template: string
  /** Where the template came from, for notices. */
  source: 'repo' | 'global' | 'default'
  language: Language
  model: string
  effort: string
}

/** Plugin settings as stored (#11 adds the UI); anything may be missing or wrong. */
export type GenerateSettings = {
  template?: unknown
  language?: unknown
  model?: unknown
  effort?: unknown
}

export const DEFAULT_MODEL = 'haiku'
export const DEFAULT_EFFORT = 'low'

/** Every level `claude --effort` accepts (see `claude --help`), offered in the ⚙ view. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/** Model and effort go on claude's command line: keep them to plain tokens. */
const SAFE_TOKEN = /^[\w.\-[\]]{1,64}$/

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

export const isValidLanguage = (v: unknown): v is Language => LANGUAGES.includes(v as Language)

/** A model or effort value safe for claude's command line. */
export const isValidToken = (v: unknown): v is string => typeof v === 'string' && SAFE_TOKEN.test(v)

/** Template priority: repo file > global setting > default. */
export function resolveConfig(repoTemplate: string | null, settings: GenerateSettings = {}): GenerateConfig {
  const source = nonEmpty(repoTemplate) ? 'repo' : nonEmpty(settings.template) ? 'global' : 'default'
  const template = source === 'repo' ? repoTemplate! : source === 'global' ? (settings.template as string) : DEFAULT_TEMPLATE
  const language = isValidLanguage(settings.language) ? settings.language : 'es'
  const token = (v: unknown, fallback: string) => (isValidToken(v) ? v : fallback)
  return {
    template,
    source,
    language,
    model: token(settings.model, DEFAULT_MODEL),
    effort: token(settings.effort, DEFAULT_EFFORT)
  }
}

const VARIABLE_RE = /\{\{\s*([a-z_]+)\s*\}\}/g

/** Known variables the template uses: only these are computed and sent. */
export function usedVariables(template: string): Set<TemplateVariable> {
  const used = new Set<TemplateVariable>()
  for (const m of template.matchAll(VARIABLE_RE)) {
    if ((TEMPLATE_VARIABLES as readonly string[]).includes(m[1])) used.add(m[1] as TemplateVariable)
  }
  return used
}

/** Replaces known variables; unknown `{{x}}` stay as written. */
export function renderTemplate(template: string, values: Partial<Record<TemplateVariable, string>>): string {
  return template.replace(VARIABLE_RE, (whole, name: string) => {
    const v = values[name as TemplateVariable]
    return v === undefined ? whole : v
  })
}

/**
 * claude's arguments: print mode, no tools, no saved session, and only the
 * user's own settings (never a project's settings or MCP servers). The worker
 * adds `--settings <file>` turning hooks off and runs it from a neutral folder.
 */
export function claudeArgs(config: Pick<GenerateConfig, 'model' | 'effort'>): string[] {
  return [
    '-p', '--model', config.model, '--effort', config.effort, '--tools', '', '--no-session-persistence',
    '--setting-sources', 'user', '--strict-mcp-config'
  ]
}

/** Settings file passed to claude for the generation: no hooks run. */
export const CLAUDE_SETTINGS = { disableAllHooks: true }

/** The message as returned: trimmed, without wrapping quotes or a code fence. */
export function cleanMessage(raw: string): string {
  let text = raw.trim()
  const fence = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(text)
  if (fence) text = fence[1].trim()
  for (const q of ['"', "'", '`']) {
    if (text.length >= 2 && text.startsWith(q) && text.endsWith(q) && !text.slice(1, -1).includes(q)) {
      text = text.slice(1, -1).trim()
    }
  }
  return text
}

/** About 60 KB of diff; the rest is summarized by `--stat`. */
export const DIFF_LIMIT_BYTES = 60 * 1024

const utf8 = new TextEncoder()

/**
 * The diff as sent: whole when it fits (null), else cut at a line break before
 * `limit` bytes, followed by a note; the caller appends the `--stat` summary.
 */
export function truncateDiff(diff: string, limit = DIFF_LIMIT_BYTES): string | null {
  const total = utf8.encode(diff).length
  if (total <= limit) return null
  // Walk back from a char index that is surely within the byte limit.
  let cut = Math.min(diff.length, limit)
  while (cut > 0 && utf8.encode(diff.slice(0, cut)).length > limit) cut = Math.floor(cut * 0.9)
  const nl = diff.lastIndexOf('\n', cut)
  const head = diff.slice(0, nl > 0 ? nl + 1 : cut)
  const shownKb = Math.round(utf8.encode(head).length / 1024)
  return `${head}[... diff recortado: se muestran ${shownKb} KB de ${Math.round(total / 1024)} KB ...]\n`
}
