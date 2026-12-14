import type { OrcaWorkerApi } from 'orca/worker'
import { changelistHandlers } from './changelist-handlers.ts'
import { commitHandler, lastCommitMessageHandler, recentCommitMessagesHandler } from './commit.ts'
import { openDiffHandler, openDifftoolHandler } from './diff.ts'
import { openInEditorHandler } from './editor.ts'
import { commitFilesHandler, openCommitDiffHandler, pendingCommitsHandler } from './pending.ts'
import { fileActionHandlers } from './file-actions.ts'
import { cancelGenerateHandler, generateMessageHandler } from './generate.ts'
import { registerHandlers } from './handlers.ts'
import { fetchHandler, pullHandler, pushHandler } from './remote.ts'
import { setCheckedHandler } from './selection.ts'
import { settingsGetHandler, settingsSetHandler } from './settings.ts'
import { statusHandler } from './status.ts'
import { registerPanelToggle } from './toggle.ts'

export default function activate(orca: OrcaWorkerApi): void {
  // Panel requests (orca.plugin.request). Later tickets add their handlers here.
  registerHandlers(orca, {
    status: statusHandler,
    ...changelistHandlers,
    setChecked: setCheckedHandler,
    commit: commitHandler,
    lastCommitMessage: lastCommitMessageHandler,
    recentCommitMessages: recentCommitMessagesHandler,
    ...fileActionHandlers,
    openInEditor: openInEditorHandler,
    fetch: fetchHandler,
    pull: pullHandler,
    push: pushHandler,
    pendingCommits: pendingCommitsHandler,
    commitFiles: commitFilesHandler,
    openCommitDiff: openCommitDiffHandler,
    generateMessage: generateMessageHandler,
    cancelGenerate: cancelGenerateHandler,
    openDifftool: openDifftoolHandler,
    openDiff: openDiffHandler,
    'settings.get': settingsGetHandler,
    'settings.set': settingsSetHandler
  })
  registerPanelToggle(orca)
  orca.log(`changes-panel worker activated (node ${process.version})`)
}
