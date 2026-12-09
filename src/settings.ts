// `settings.get` / `settings.set` handlers (ticket #11): the commit
// instructions settings edited from the ⚙ view. They live in the plugin's
// global settings (`settings:own`); missing or invalid values read as the
// defaults. The generation reads them through readSettings.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import {
  DEFAULT_TEMPLATE,
  REPO_INSTRUCTIONS_FILE,
  isValidLanguage,
  isValidToken,
  resolveConfig,
  type GenerateSettings
} from './shared/commit-instructions.ts'
import type { CommitSettings, SettingsGetInput, SettingsGetResult, SettingsSetInput, SettingsSetResult } from './shared/protocol.ts'

/** Longest template accepted (it goes to claude on stdin, besides the diff). */
const TEMPLATE_MAX = 32 * 1024

const KEYS = ['language', 'model', 'effort', 'template'] as const

/** The stored settings, as they are (may be missing or wrong). */
export async function readSettings(ctx: HandlerContext): Promise<GenerateSettings> {
  const all = (await ctx.orca.settings.get()) as Record<string, unknown>
  const out: GenerateSettings = {}
  for (const key of KEYS) if (key in all) out[key] = all[key]
  return out
}

/** The settings as the ⚙ view shows them: defaults filled in, the global template (never the repo's). */
function shown(stored: GenerateSettings): CommitSettings {
  const { language, model, effort, template } = resolveConfig(null, stored)
  return { language, model, effort, template }
}

/** The workspace's repo root, or null when there is no usable workspace or repo. */
async function repoTop(ctx: HandlerContext): Promise<string | null> {
  try {
    const { path } = await ctx.workspace()
    return (await git(path, ['rev-parse', '--show-toplevel'], ctx.signal)).trim()
  } catch {
    return null
  }
}

export async function settingsGetHandler(_input: Partial<SettingsGetInput>, ctx: HandlerContext): Promise<SettingsGetResult> {
  const top = await repoTop(ctx)
  return {
    ok: true,
    settings: shown(await readSettings(ctx)),
    defaultTemplate: DEFAULT_TEMPLATE,
    repoInstructions: top !== null && existsSync(join(top, REPO_INSTRUCTIONS_FILE))
  }
}

export async function settingsSetHandler(input: Partial<SettingsSetInput>, ctx: HandlerContext): Promise<SettingsSetResult> {
  const { language, model, effort, template } = input
  if (language !== undefined && !isValidLanguage(language)) {
    return { ok: false, error: 'Idioma no válido: usa es, en o repo.' }
  }
  if (model !== undefined && !isValidToken(model)) {
    return { ok: false, error: 'Modelo no válido: un nombre como haiku, sonnet u opus, sin espacios.' }
  }
  if (effort !== undefined && !isValidToken(effort)) {
    return { ok: false, error: 'Effort no válido: un valor como low, medium o high, sin espacios.' }
  }
  if (template !== undefined && (typeof template !== 'string' || template.length > TEMPLATE_MAX)) {
    return { ok: false, error: `La plantilla debe ser texto de como mucho ${TEMPLATE_MAX / 1024} KB.` }
  }
  if (language !== undefined) await ctx.orca.settings.set('language', language)
  if (model !== undefined) await ctx.orca.settings.set('model', model)
  if (effort !== undefined) await ctx.orca.settings.set('effort', effort)
  // The default template is saved as '' so it follows future default changes.
  if (template !== undefined) {
    const same = template.trim() === '' || template.trim() === DEFAULT_TEMPLATE.trim()
    await ctx.orca.settings.set('template', same ? '' : template)
  }
  return { ok: true, settings: shown(await readSettings(ctx)) }
}
