import type { OrcaWorkerApi } from 'orca/worker'
import { changelistHandlers } from './changelist-handlers.ts'
import { commitHandler } from './commit.ts'
import { diffHandler, openDifftoolHandler } from './diff.ts'
import { openInEditorHandler } from './editor.ts'
import { fileActionHandlers } from './file-actions.ts'
import { cancelGenerateHandler, generateMessageHandler } from './generate.ts'
import { registerHandlers } from './handlers.ts'
import { fetchHandler, pullHandler, pushHandler } from './remote.ts'
import { probeCommand, probeHandler } from './probe.ts'
import { setCheckedHandler } from './selection.ts'
import { settingsGetHandler, settingsSetHandler } from './settings.ts'
import { statusHandler } from './status.ts'
import { registerPanelToggle } from './toggle.ts'

export default function activate(orca: OrcaWorkerApi): void {
  // Panel requests (orca.plugin.request). Later tickets add their handlers here.
  registerHandlers(orca, {
    status: statusHandler,
    probe: probeHandler,
    ...changelistHandlers,
    setChecked: setCheckedHandler,
    commit: commitHandler,
    ...fileActionHandlers,
    openInEditor: openInEditorHandler,
    fetch: fetchHandler,
    pull: pullHandler,
    push: pushHandler,
    generateMessage: generateMessageHandler,
    cancelGenerate: cancelGenerateHandler,
    diff: diffHandler,
    openDifftool: openDifftoolHandler,
    'settings.get': settingsGetHandler,
    'settings.set': settingsSetHandler
  })
  registerPanelToggle(orca)
  orca.commands.register('changes-panel.probe', (_args, { signal }) => probeCommand(orca, signal))
  orca.log(`changes-panel worker activated (node ${process.version})`)
}
