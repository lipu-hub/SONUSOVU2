import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Cloud,
  CloudOff,
  History,
  LogOut,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatSession,
  ConversationMode,
  MemoryCategory,
  MemoryItem,
} from '../types/companion';
import {
  MEMORY_CATEGORY_LABELS,
  VALID_MEMORY_CATEGORIES,
} from '../utils/companionLogic';

interface MemoryVaultViewProps {
  memories: MemoryItem[];
  chatSessions: ChatSession[];
  activeSessionId?: string;
  currentMessages: ChatMessage[];
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  cloudSigningIn?: boolean;
  cloudError?: string | null;
  onSignInCloud?: () => Promise<void>;
  onSignOutCloud?: () => Promise<void>;
  onReconnectCloud?: () => Promise<void>;
  onOpenChatSession: (sessionId: string, focusMessageId?: string) => Promise<void>;
  onDeleteChatSession: (sessionId: string) => Promise<void>;
  onDeleteAllChats?: () => Promise<void>;
  onDeleteAllMemories?: () => Promise<void>;
  onDeleteAllData?: () => Promise<void>;
  onOpenMemorySource: (memory: MemoryItem) => Promise<void>;
  onAddMemory: (input: {
    content: string;
    category: MemoryCategory;
    pinned?: boolean;
  }) => Promise<void>;
  onUpdateMemory: (
    id: string,
    updates: { content?: string; category?: MemoryCategory; pinned?: boolean }
  ) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
}

type FilterOption = 'all' | 'pinned' | MemoryCategory;
type VaultSection = 'all' | 'chats' | 'memories';

const MODE_LABELS: Record<ConversationMode, string> = {
  companion: 'Companion',
  study: 'Study',
  brainstorm: 'Tech & Code',
};

function formatMemoryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatSessionTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export const MemoryVaultView: React.FC<MemoryVaultViewProps> = ({
  memories,
  chatSessions,
  activeSessionId,
  currentMessages,
  cloudUserEmail,
  cloudSyncing = false,
  cloudSigningIn = false,
  cloudError,
  onSignInCloud,
  onSignOutCloud,
  onReconnectCloud,
  onOpenChatSession,
  onDeleteChatSession,
  onDeleteAllChats,
  onDeleteAllMemories,
  onDeleteAllData,
  onOpenMemorySource,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
}) => {
  const [vaultSection, setVaultSection] = useState<VaultSection>('all');
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [openingSessionId, setOpeningSessionId] = useState<string | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [chatActionError, setChatActionError] = useState<string | null>(null);

  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('personal');
  const [newPinned, setNewPinned] = useState(false);
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [filter, setFilter] = useState<FilterOption>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('personal');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [pendingBulkDelete, setPendingBulkDelete] = useState<
    'chats' | 'memories' | 'all' | null
  >(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteNotice, setBulkDeleteNotice] = useState<string | null>(null);

  const pinnedCount = useMemo(
    () => memories.filter((m) => m.pinned).length,
    [memories]
  );

  const sortedSessions = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    const list = q
      ? chatSessions.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.preview.toLowerCase().includes(q) ||
            s.messages.some((m) => m.content.toLowerCase().includes(q))
        )
      : chatSessions;
    return [...list].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }, [chatSessions, chatSearchQuery]);

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = memories.filter((m) => {
      if (filter === 'pinned' && !m.pinned) return false;
      if (filter !== 'all' && filter !== 'pinned' && m.category !== filter) {
        return false;
      }
      if (q && !m.content.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [memories, filter, searchQuery]);

  const hasLinkedChat = (item: MemoryItem): boolean => {
    if (item.sourceMessageId && currentMessages.some((m) => m.id === item.sourceMessageId)) {
      return true;
    }
    if (item.sourceSessionId && chatSessions.some((s) => s.id === item.sourceSessionId)) {
      return true;
    }
    if (
      item.sourceMessageId &&
      chatSessions.some((s) => s.messages.some((m) => m.id === item.sourceMessageId))
    ) {
      return true;
    }
    return false;
  };

  const handleOpenChat = async (sessionId: string) => {
    setChatActionError(null);
    setOpeningSessionId(sessionId);
    try {
      await onOpenChatSession(sessionId);
    } catch (err) {
      setChatActionError(
        err instanceof Error ? err.message : 'Unable to open this previous chat.'
      );
    } finally {
      setOpeningSessionId(null);
    }
  };

  const handleDeleteChat = async (
    e: React.MouseEvent,
    sessionId: string
  ) => {
    e.stopPropagation();
    setChatActionError(null);
    setDeletingSessionId(sessionId);
    try {
      await onDeleteChatSession(sessionId);
    } catch (err) {
      setChatActionError(
        err instanceof Error ? err.message : 'Unable to delete chat.'
      );
    } finally {
      setDeletingSessionId(null);
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newContent.trim();
    if (trimmed.length < 4) {
      setFormError('Write at least 4 characters so Sovu can remember it clearly.');
      return;
    }
    setFormError(null);
    setAdding(true);
    try {
      await onAddMemory({
        content: trimmed,
        category: newCategory,
        pinned: newPinned,
      });
      setNewContent('');
      setNewPinned(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save memory.');
    } finally {
      setAdding(false);
    }
  };

  const handleStartEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditContent(item.content);
    setEditCategory(item.category);
  };

  const handleSaveEdit = async (id: string) => {
    const trimmed = editContent.trim();
    if (trimmed.length < 4) return;
    setBusyId(id);
    try {
      await onUpdateMemory(id, { content: trimmed, category: editCategory });
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePin = async (item: MemoryItem) => {
    setBusyId(item.id);
    try {
      await onUpdateMemory(item.id, { pinned: !item.pinned });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await onDeleteMemory(id);
      if (editingId === id) {
        setEditingId(null);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (!pendingBulkDelete) return;
    setBulkDeleting(true);
    setBulkDeleteNotice(null);
    try {
      if (pendingBulkDelete === 'chats' && onDeleteAllChats) {
        await onDeleteAllChats();
        setBulkDeleteNotice('All chat history deleted permanently.');
      } else if (pendingBulkDelete === 'memories' && onDeleteAllMemories) {
        await onDeleteAllMemories();
        setBulkDeleteNotice('All saved memories deleted permanently.');
      } else if (pendingBulkDelete === 'all' && onDeleteAllData) {
        await onDeleteAllData();
        setBulkDeleteNotice('All chats, memories, and saved data deleted.');
      }
      setPendingBulkDelete(null);
    } catch (err) {
      setBulkDeleteNotice(
        err instanceof Error ? err.message : 'Unable to delete right now.'
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const filterButtons: Array<{ id: FilterOption; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'pinned', label: 'Pinned' },
    ...VALID_MEMORY_CATEGORIES.map((cat) => ({
      id: cat as FilterOption,
      label: MEMORY_CATEGORY_LABELS[cat],
    })),
  ];

  const showChats = vaultSection === 'all' || vaultSection === 'chats';
  const showMemories = vaultSection === 'all' || vaultSection === 'memories';

  return (
    <div className="mx-auto max-w-[820px] px-4 py-6 sm:px-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-[var(--sovu-border)] pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[var(--sovu-text)]">
            Memory Vault
          </h1>
          <p className="mt-1 text-sm text-[var(--sovu-muted)]">
            Click any previous chat to reopen it anytime, or manage memories Sovu keeps across conversations.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-[var(--sovu-muted)] tabular-nums">
          <span>
            {chatSessions.length} {chatSessions.length === 1 ? 'chat' : 'chats'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {memories.length} {memories.length === 1 ? 'memory' : 'memories'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{pinnedCount} pinned</span>
        </div>
      </div>

      {/* Permanent Cloud Backup Status Banner */}
      <div
        data-testid="cloud-vault-banner"
        className="mb-5 flex flex-col gap-3 rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
              cloudUserEmail
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-500'
                : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] text-[var(--sovu-accent-text)]'
            }`}
          >
            {cloudUserEmail ? (
              <Cloud className="h-4 w-4" aria-hidden="true" />
            ) : (
              <CloudOff className="h-4 w-4" aria-hidden="true" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-[var(--sovu-text)]">
                {cloudUserEmail
                  ? cloudSyncing
                    ? 'Syncing with Firebase Cloud...'
                    : 'Permanent Cloud Backup Active'
                  : 'Local Backup Active — Sign in for Cloud Sync'}
              </p>
              {cloudUserEmail && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-500">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Private & Owner-Only</span>
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--sovu-muted)]">
              {cloudUserEmail
                ? `Signed in as ${cloudUserEmail}. Aapki chat history aur memories permanently safe hain.`
                : 'Sign in with Google taaki aapke chats aur memories har device aur restart par permanently safe rahen.'}
            </p>
            {cloudError && (
              <p role="alert" className="mt-1.5 text-xs text-rose-500">
                {cloudError}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {cloudUserEmail ? (
            <>
              {onReconnectCloud && (
                <button
                  type="button"
                  data-testid="vault-cloud-reconnect"
                  disabled={cloudSyncing}
                  onClick={() => void onReconnectCloud()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sovu-accent)]/50 bg-[var(--sovu-accent-soft)] px-3.5 py-2 text-xs font-medium text-[var(--sovu-accent-text)] transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{cloudSyncing ? 'Syncing...' : 'Sync / Reconnect DB'}</span>
                </button>
              )}
              {onSignOutCloud && (
                <button
                  type="button"
                  data-testid="vault-cloud-signout"
                  onClick={() => void onSignOutCloud()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-border-strong)] hover:bg-[var(--sovu-surface-2)] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              )}
            </>
          ) : (
            onSignInCloud && (
              <button
                type="button"
                data-testid="vault-cloud-signin"
                disabled={cloudSigningIn}
                onClick={() => void onSignInCloud()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--sovu-accent)] px-4 py-2 text-xs font-semibold text-[#111318] transition-opacity hover:opacity-90 disabled:opacity-55 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {cloudSigningIn ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{cloudSigningIn ? 'Opening Sign-In...' : 'Connect Google DB'}</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Vault Section Switcher */}
      <div
        role="group"
        aria-label="Memory Vault sections"
        className="mb-6 inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-1"
      >
        {(
          [
            { id: 'all', label: 'All (Chats & Memories)' },
            { id: 'chats', label: `Previous Chats (${chatSessions.length})` },
            { id: 'memories', label: `Saved Memories (${memories.length})` },
          ] as const
        ).map((tab) => {
          const active = vaultSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`vault-section-${tab.id}`}
              onClick={() => setVaultSection(tab.id)}
              aria-pressed={active}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                  : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Previous Chats Section */}
      {showChats && (
        <section aria-label="Previous Chats" className="mb-8" data-testid="previous-chats-section">
          <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[var(--sovu-accent-text)]" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-[var(--sovu-text)]">
                Previous Chats
              </h2>
            </div>

            {chatSessions.length > 0 && (
              <div className="relative w-full sm:w-56">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--sovu-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search previous chats"
                  data-testid="chat-history-search"
                  value={chatSearchQuery}
                  onChange={(e) => setChatSearchQuery(e.target.value)}
                  placeholder="Search previous chats..."
                  className="w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:border-[var(--sovu-accent)] focus:outline-none"
                />
              </div>
            )}
          </div>

          {chatActionError && (
            <p role="alert" className="mb-3 text-xs text-rose-500">
              {chatActionError}
            </p>
          )}

          {sortedSessions.length === 0 ? (
            <div className="rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-5 py-7 text-center">
              <p className="font-display text-sm font-medium text-[var(--sovu-text)]">
                {chatSessions.length === 0
                  ? 'No saved previous chats yet'
                  : 'No matching previous chats found'}
              </p>
              <p className="mt-1 text-xs text-[var(--sovu-muted)]">
                {chatSessions.length === 0
                  ? 'Jab aap Sovu se baat karte hain ya Fresh Chat shuru karte hain, aapke saare chats yahan save ho jaate hain — click karke kabhi bhi open kar sakte hain.'
                  : 'Try another search keyword to find that conversation.'}
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5" data-testid="previous-chats-list">
              {sortedSessions.map((session) => {
                const isCurrent = session.id === activeSessionId;
                const isOpening = openingSessionId === session.id;
                const isDeleting = deletingSessionId === session.id;
                const userMsgCount = session.messages.filter((m) => m.role === 'user').length;
                const timeLabel = formatSessionTimestamp(session.updatedAt);

                return (
                  <li key={session.id} data-testid={`chat-session-${session.id}`}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => void handleOpenChat(session.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void handleOpenChat(session.id);
                        }
                      }}
                      aria-label={`Open previous chat: ${session.title}`}
                      className={`group flex w-full items-start justify-between gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors cursor-pointer focus:outline-none focus-visible:border-[var(--sovu-accent)] ${
                        isCurrent
                          ? 'border-[var(--sovu-accent)]/60 bg-[var(--sovu-surface)]'
                          : 'border-[var(--sovu-border)] bg-[var(--sovu-surface)] hover:border-[var(--sovu-accent)] hover:bg-[var(--sovu-surface-2)]'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--sovu-bg)] text-[var(--sovu-accent-text)] border border-[var(--sovu-border)]">
                          <MessageSquare className="h-4 w-4" aria-hidden="true" />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-semibold text-[var(--sovu-text)] group-hover:text-[var(--sovu-accent-text)]">
                              {session.title}
                            </span>
                            {isCurrent && (
                              <span className="text-[11px] font-semibold text-[var(--sovu-accent-text)]">
                                · Active now
                              </span>
                            )}
                          </div>

                          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[var(--sovu-muted)]">
                            {session.preview}
                          </p>

                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--sovu-muted)] tabular-nums">
                            <span>{MODE_LABELS[session.mode] ?? 'Companion'}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {session.messages.length} msgs ({userMsgCount} yours)
                            </span>
                            {timeLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{timeLabel}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--sovu-accent-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--sovu-accent-text)]">
                          <span>{isOpening ? 'Opening...' : 'Open Chat'}</span>
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>

                        <button
                          type="button"
                          disabled={isDeleting || isOpening}
                          onClick={(e) => void handleDeleteChat(e, session.id)}
                          aria-label={`Delete saved chat ${session.title}`}
                          title="Delete saved chat"
                          className="inline-flex items-center justify-center rounded-lg p-1.5 text-[var(--sovu-muted)] transition-colors hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Saved Memories Section */}
      {showMemories && (
        <section aria-label="Saved Memories">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[var(--sovu-text)]">
              Saved Memories
            </h2>
          </div>

          {/* Add New Memory */}
          <form
            onSubmit={handleAddSubmit}
            className="mb-6 rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-5"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="memory-new-input"
                className="text-xs font-medium uppercase tracking-wider text-[var(--sovu-muted)]"
              >
                Add Memory for Sovu
              </label>
              <span className="text-xs text-[var(--sovu-muted)]">
                Tip: Chat me &ldquo;Yaad rakhna ...&rdquo; bolkar bhi save kar sakte ho
              </span>
            </div>

            <textarea
              id="memory-new-input"
              data-testid="memory-new-input"
              rows={2}
              value={newContent}
              onChange={(e) => {
                setNewContent(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="e.g., My lab viva is on Monday morning, remind me concisely..."
              className="w-full resize-none rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2.5 text-sm text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:border-[var(--sovu-accent)] focus:outline-none"
            />

            {formError && (
              <p role="alert" className="mt-2 text-xs text-rose-500">
                {formError}
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Memory category"
                  data-testid="memory-new-category"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                  className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                >
                  {VALID_MEMORY_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {MEMORY_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setNewPinned((p) => !p)}
                  aria-pressed={newPinned}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    newPinned
                      ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                      : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
                  }`}
                >
                  <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{newPinned ? 'Pinned' : 'Pin memory'}</span>
                </button>
              </div>

              <button
                type="submit"
                data-testid="memory-add-btn"
                disabled={adding || newContent.trim().length < 4}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--sovu-accent)] px-4 py-2 text-xs font-semibold text-[#111318] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{adding ? 'Saving...' : 'Save to Memory'}</span>
              </button>
            </div>
          </form>

          {/* Filter & Search Toolbar */}
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div
              role="group"
              aria-label="Filter memories by category"
              className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-1"
            >
              {filterButtons.map((btn) => {
                const active = filter === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setFilter(btn.id)}
                    aria-pressed={active}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                        : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--sovu-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search memories"
                data-testid="memory-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search memories..."
                className="w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] py-2 pl-8 pr-3 text-xs text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:border-[var(--sovu-accent)] focus:outline-none"
              />
            </div>
          </div>

          {/* Memories List */}
          {filteredMemories.length === 0 ? (
            <div className="rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-6 py-12 text-center">
              <p className="font-display text-base font-medium text-[var(--sovu-text)]">
                {memories.length === 0
                  ? 'Your Memory Vault is empty'
                  : 'No matching memories found'}
              </p>
              <p className="mt-1 text-xs text-[var(--sovu-muted)]">
                {memories.length === 0
                  ? 'Add key personal details, study deadlines, or preferences above so Sovu always keeps them in mind.'
                  : 'Try another keyword or switch back to All memories.'}
              </p>
              {(filter !== 'all' || searchQuery.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setSearchQuery('');
                  }}
                  className="mt-4 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-4 py-2 text-xs font-medium text-[var(--sovu-text)] hover:border-[var(--sovu-accent)] cursor-pointer"
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : (
            <ul className="space-y-3" data-testid="memory-list">
              {filteredMemories.map((item) => {
                const isEditing = editingId === item.id;
                const isBusy = busyId === item.id;
                const dateLabel = formatMemoryDate(item.createdAt);
                const linked = hasLinkedChat(item);

                return (
                  <li
                    key={item.id}
                    data-testid={`memory-item-${item.id}`}
                    className="rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-4 py-3.5 transition-colors hover:border-[var(--sovu-border-strong)]"
                  >
                    {isEditing ? (
                      <div className="space-y-3">
                        <textarea
                          aria-label="Edit memory text"
                          rows={2}
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          className="w-full resize-none rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-sm text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <select
                            aria-label="Edit memory category"
                            value={editCategory}
                            onChange={(e) =>
                              setEditCategory(e.target.value as MemoryCategory)
                            }
                            className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                          >
                            {VALID_MEMORY_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {MEMORY_CATEGORY_LABELS[cat]}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] px-3 py-1.5 text-xs font-medium text-[var(--sovu-muted)] hover:text-[var(--sovu-text)] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Cancel</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || editContent.trim().length < 4}
                              onClick={() => void handleSaveEdit(item.id)}
                              className="inline-flex items-center gap-1 rounded-xl bg-[var(--sovu-accent)] px-3.5 py-1.5 text-xs font-semibold text-[#111318] hover:opacity-90 disabled:opacity-45 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Save</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm leading-relaxed text-[var(--sovu-text)]">
                            {item.content}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--sovu-muted)]">
                            <span className="font-medium text-[var(--sovu-text-soft)]">
                              {MEMORY_CATEGORY_LABELS[item.category] ?? item.category}
                            </span>
                            {dateLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">{dateLabel}</span>
                              </>
                            )}
                            {item.pinned && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-[var(--sovu-accent-text)]">
                                  Pinned
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {linked && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void onOpenMemorySource(item)}
                              aria-label="Open source chat"
                              title="Open source chat"
                              className="inline-flex items-center gap-1 rounded-lg bg-[var(--sovu-accent-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--sovu-accent-text)] transition-opacity hover:opacity-90 cursor-pointer"
                            >
                              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Open Chat</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleTogglePin(item)}
                            aria-label={item.pinned ? 'Unpin memory' : 'Pin memory'}
                            title={item.pinned ? 'Unpin memory' : 'Pin memory'}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                              item.pinned
                                ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                                : 'text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)]'
                            }`}
                          >
                            <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{item.pinned ? 'Pinned' : 'Pin'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleStartEdit(item)}
                            aria-label="Edit memory"
                            title="Edit memory"
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--sovu-muted)] transition-colors hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(item.id)}
                            aria-label="Delete memory"
                            title="Delete memory"
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--sovu-muted)] transition-colors hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Data Safety & Delete Controls */}
      {(onDeleteAllChats || onDeleteAllMemories || onDeleteAllData) && (
        <section
          aria-label="Data Safety and Delete Controls"
          data-testid="data-safety-controls"
          className="mt-10 rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-5"
        >
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] text-[var(--sovu-accent-text)]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-base font-semibold text-[var(--sovu-text)]">
                Data Safety & Delete Controls
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--sovu-muted)]">
                Aapka data sirf aapke account ke liye private aur protected hai. Jab chahein individual chat/memory delete karein ya neeche se bulk delete karein.
              </p>
            </div>
          </div>

          {bulkDeleteNotice && (
            <p
              role="status"
              data-testid="bulk-delete-notice"
              className="mt-3 text-xs font-medium text-emerald-500"
            >
              {bulkDeleteNotice}
            </p>
          )}

          {pendingBulkDelete ? (
            <div
              data-testid="bulk-delete-confirm-box"
              className="mt-4 flex flex-col gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="text-xs text-[var(--sovu-text)]">
                <p className="font-semibold text-rose-500">
                  {pendingBulkDelete === 'chats'
                    ? 'Delete ALL chat history permanently?'
                    : pendingBulkDelete === 'memories'
                      ? 'Delete ALL saved memories permanently?'
                      : 'Delete ALL chats, memories, and saved data permanently?'}
                </p>
                <p className="mt-0.5 text-[var(--sovu-muted)]">
                  Yeh action cloud database aur local backup dono se data hata dega.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="cancel-bulk-delete-btn"
                  disabled={bulkDeleting}
                  onClick={() => setPendingBulkDelete(null)}
                  className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-xs font-medium text-[var(--sovu-text)] hover:bg-[var(--sovu-surface-2)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-bulk-delete-btn"
                  disabled={bulkDeleting}
                  onClick={() => void handleConfirmBulkDelete()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{bulkDeleting ? 'Deleting...' : 'Yes, Delete'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              {onDeleteAllChats && (
                <button
                  type="button"
                  data-testid="delete-all-chats-btn"
                  onClick={() => {
                    setBulkDeleteNotice(null);
                    setPendingBulkDelete('chats');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-rose-500/50 hover:text-rose-500 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete All Chat History</span>
                </button>
              )}

              {onDeleteAllMemories && (
                <button
                  type="button"
                  data-testid="delete-all-memories-btn"
                  onClick={() => {
                    setBulkDeleteNotice(null);
                    setPendingBulkDelete('memories');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-rose-500/50 hover:text-rose-500 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete All Memories</span>
                </button>
              )}

              {onDeleteAllData && (
                <button
                  type="button"
                  data-testid="delete-all-data-btn"
                  onClick={() => {
                    setBulkDeleteNotice(null);
                    setPendingBulkDelete('all');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-500 transition-colors hover:bg-rose-500/20 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete All Data</span>
                </button>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
