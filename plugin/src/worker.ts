import type { OrcaWorkerApi } from 'orca/worker'
import { changelistHandlers } from './changelist-handlers.ts'
import { registerHandlers } from './handlers.ts'
import { probeCommand, probeHandler } from './probe.ts'
import { statusHandler } from './status.ts'
import { registerPanelToggle } from './toggle.ts'

export default function activate(orca: OrcaWorkerApi): void {
  // Panel requests (orca.plugin.request). Later tickets add their handlers here.
  registerHandlers(orca, {
    status: statusHandler,
    probe: probeHandler,
    ...changelistHandlers
  })
  registerPanelToggle(orca)
  orca.commands.register('changes-panel.probe', (_args, { signal }) => probeCommand(orca, signal))
  orca.log(`changes-panel worker activated (node ${process.version})`)
}
