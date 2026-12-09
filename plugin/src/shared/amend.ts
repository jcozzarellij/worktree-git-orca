// The message box when Amend is checked or unchecked (pure, tested), as in
// PyCharm: checking it with an empty box fills in the last commit's message;
// unchecking it puts back what was there, unless that message was edited.
// The worker still keeps the previous message for an empty Amend message.

/** What checking Amend replaced, so unchecking can undo it. */
export type AmendDraft = { before: string; prefilled: string }

export function amendOn(text: string, lastMessage: string | null): { text: string; draft: AmendDraft | null } {
  if (text.trim() !== '' || !lastMessage) return { text, draft: null }
  return { text: lastMessage, draft: { before: text, prefilled: lastMessage } }
}

export function amendOff(text: string, draft: AmendDraft | null): string {
  return draft && text === draft.prefilled ? draft.before : text
}
