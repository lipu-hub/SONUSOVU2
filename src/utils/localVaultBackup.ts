import type { ChatMessage, ChatSession, CompanionState } from '../types/companion';
import { hasRealConversation, sanitizeChatSessions } from './companionLogic';

const LOCAL_VAULT_KEY = 'sovu_permanent_vault_v1';

function stripHeavyAttachmentPreviews(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => {
    if (!m.attachments || m.attachments.length === 0) return m;
    return {
      ...m,
      attachments: m.attachments.map((att) => ({
        ...att,
        previewDataUrl: undefined,
      })),
    };
  });
}

export function saveLocalVaultBackup(state: CompanionState): void {
  try {
    const compact: CompanionState = {
      profile: state.profile,
      activeSessionId: state.activeSessionId,
      messages: stripHeavyAttachmentPreviews(state.messages.slice(-200)),
      chatSessions: (state.chatSessions ?? []).map((s) => ({
        ...s,
        messages: stripHeavyAttachmentPreviews(s.messages.slice(-200)),
      })),
      memories: state.memories,
      emotionalLog: state.emotionalLog.slice(0, 40),
    };
    localStorage.setItem(LOCAL_VAULT_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function loadLocalVaultBackup(): CompanionState | null {
  try {
    const raw = localStorage.getItem(LOCAL_VAULT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CompanionState>;
    if (!parsed || typeof parsed !== 'object' || !parsed.profile) return null;
    const chatSessions = sanitizeChatSessions(parsed.chatSessions);
    const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    const memories = Array.isArray(parsed.memories) ? parsed.memories : [];
    return {
      profile: parsed.profile,
      activeSessionId:
        typeof parsed.activeSessionId === 'string' && parsed.activeSessionId
          ? parsed.activeSessionId
          : undefined,
      chatSessions,
      messages,
      memories,
      emotionalLog: Array.isArray(parsed.emotionalLog) ? parsed.emotionalLog : [],
    };
  } catch {
    return null;
  }
}

export function clearLocalVaultBackup(scope: 'chats' | 'memories' | 'all'): void {
  try {
    if (scope === 'all') {
      localStorage.removeItem(LOCAL_VAULT_KEY);
      return;
    }
    const existing = loadLocalVaultBackup();
    if (!existing) return;
    if (scope === 'chats') {
      saveLocalVaultBackup({
        ...existing,
        messages: [],
        chatSessions: [],
      });
    } else if (scope === 'memories') {
      saveLocalVaultBackup({
        ...existing,
        memories: [],
      });
    }
  } catch {
    // Ignore storage errors
  }
}

export function mergeWithLocalBackup(
  serverState: CompanionState,
  localBackup: CompanionState | null
): CompanionState {
  if (!localBackup) return serverState;

  const sessionMap = new Map<string, ChatSession>();
  for (const s of localBackup.chatSessions ?? []) {
    if (hasRealConversation(s.messages)) {
      sessionMap.set(s.id, s);
    }
  }
  for (const s of serverState.chatSessions ?? []) {
    const existing = sessionMap.get(s.id);
    if (!existing || s.messages.length >= existing.messages.length) {
      sessionMap.set(s.id, s);
    }
  }

  const mergedSessions = Array.from(sessionMap.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  const serverHasReal = hasRealConversation(serverState.messages);
  const localHasReal = hasRealConversation(localBackup.messages);
  const useLocalMessages = !serverHasReal && localHasReal;

  const memSeen = new Set(serverState.memories.map((m) => m.id));
  const mergedMemories = [
    ...serverState.memories,
    ...localBackup.memories.filter((m) => !memSeen.has(m.id)),
  ];

  return {
    ...serverState,
    profile: serverHasReal || serverState.memories.length > 0 ? serverState.profile : localBackup.profile,
    activeSessionId: useLocalMessages
      ? localBackup.activeSessionId ?? serverState.activeSessionId
      : serverState.activeSessionId,
    messages: useLocalMessages ? localBackup.messages : serverState.messages,
    chatSessions: mergedSessions,
    memories: mergedMemories,
  };
}
