import type { OrcaWorkerApi } from 'orca/worker'
import { commitHandler } from './commit.ts'
import { cancelGenerateHandler, generateMessageHandler } from './generate.ts'
import { registerHandlers } from './handlers.ts'
import { probeCommand, probeHandler } from './probe.ts'
import { setCheckedHandler } from './selection.ts'
import { statusHandler } from './status.ts'
import { registerPanelToggle } from './toggle.ts'

export default function activate(orca: OrcaWorkerApi): void {
  // Panel requests (orca.plugin.request). Later tickets add their handlers here.
  registerHandlers(orca, {
    status: statusHandler,
    probe: probeHandler,
    setChecked: setCheckedHandler,
    commit: commitHandler,
    generateMessage: generateMessageHandler,
    cancelGenerate: cancelGenerateHandler
  })
  registerPanelToggle(orca)
  orca.commands.register('changes-panel.probe', (_args, { signal }) => probeCommand(orca, signal))
  orca.log(`changes-panel worker activated (node ${process.version})`)
}
