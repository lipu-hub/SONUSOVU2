import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ChatMessage,
  ChatSession,
  CompanionState,
  ConversationMode,
  MemoryCategory,
  MemoryItem,
  UserProfile,
} from '../types/companion';
import {
  createInitialState,
  deriveChatSessionPreview,
  deriveChatSessionTitle,
  hasRealConversation,
  sanitizeMemoryCategory,
  sanitizeVoiceEngine,
  sanitizeVoiceName,
  sanitizeVoiceTone,
} from './companionLogic';

export function toSafeFirestoreId(rawId: string, fallbackPrefix = 'id'): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}-${Date.now()}`;
}

function timestampToIso(val: unknown, fallbackIso: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    return val;
  }
  return fallbackIso;
}

const utf8Encoder = new TextEncoder();

function clampString(val: string, maxUtf8Bytes: number): string {
  if (!val) return '';
  if (utf8Encoder.encode(val).length <= maxUtf8Bytes) return val;
  let end = Math.min(val.length, maxUtf8Bytes);
  while (end > 0) {
    // Avoid slicing inside a UTF-16 surrogate pair
    if (end > 1 && val.charCodeAt(end - 1) >= 0xd800 && val.charCodeAt(end - 1) <= 0xdbff) {
      end -= 1;
    }
    const candidate = val.slice(0, end);
    if (utf8Encoder.encode(candidate).length <= maxUtf8Bytes) {
      return candidate;
    }
    end = Math.floor(end * 0.85);
  }
  return '';
}

function sanitizeLanguagePref(lang: unknown): UserProfile['languagePreference'] {
  if (
    lang === 'any' ||
    lang === 'mix' ||
    lang === 'hindi' ||
    lang === 'english' ||
    lang === 'hinglish_roman'
  ) {
    return lang;
  }
  return 'mix';
}

function sanitizePacingPref(pacing: unknown): UserProfile['pacingOverride'] {
  if (
    pacing === 'auto' ||
    pacing === 'gentle_slow' ||
    pacing === 'warm_steady' ||
    pacing === 'energetic_bright' ||
    pacing === 'clear_structured'
  ) {
    return pacing;
  }
  return 'auto';
}

function sanitizeMessageEmotion(emotion: unknown): ChatMessage['emotion'] | undefined {
  if (
    emotion === 'warm' ||
    emotion === 'joyful' ||
    emotion === 'empathetic' ||
    emotion === 'encouraging' ||
    emotion === 'playful' ||
    emotion === 'focused' ||
    emotion === 'angry'
  ) {
    return emotion;
  }
  return undefined;
}

function sanitizeMessagePacing(pacing: unknown): ChatMessage['pacing'] | undefined {
  if (
    pacing === 'gentle_slow' ||
    pacing === 'warm_steady' ||
    pacing === 'energetic_bright' ||
    pacing === 'clear_structured'
  ) {
    return pacing;
  }
  return undefined;
}

function buildProfilePayload(
  uid: string,
  profile: UserProfile,
  activeSessionId: string
) {
  return {
    ownerId: uid,
    name: clampString((profile.name ?? 'Lipu').trim(), 58),
    addressAs: clampString((profile.addressAs || 'Dost').trim() || 'Dost', 28) || 'Dost',
    assistantRole: clampString(
      (
        profile.assistantRole ||
        'Core System Controller · Manhwa-to-Video Engine Architect & Loyal Partner'
      ).trim(),
      176
    ),
    voiceAutoPlay: Boolean(profile.voiceAutoPlay),
    voiceName: sanitizeVoiceName(profile.voiceName),
    voiceTone: sanitizeVoiceTone(profile.voiceTone),
    voiceEngine: sanitizeVoiceEngine(profile.voiceEngine),
    activeStudySubject: clampString((profile.activeStudySubject ?? '').trim(), 116),
    pacingOverride: sanitizePacingPref(profile.pacingOverride),
    languagePreference: sanitizeLanguagePref(profile.languagePreference),
    allowAdultVocabulary: profile.allowAdultVocabulary !== false,
    theme: profile.theme === 'light' ? 'light' : 'dark',
    activeSessionId: toSafeFirestoreId(activeSessionId, 'sess'),
  };
}

export async function ensureUserProfileInFirestore(
  uid: string,
  profile: UserProfile,
  activeSessionId: string
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    const base = buildProfilePayload(uid, profile, activeSessionId);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...base,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { ownerId: _owner, ...updatable } = base;
      await updateDoc(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateProfileInFirestore(
  uid: string,
  profile: UserProfile,
  activeSessionId: string
): Promise<void> {
  await ensureUserProfileInFirestore(uid, profile, activeSessionId);
}

export async function loadChatMessagesFromFirestore(
  uid: string,
  chatId: string
): Promise<ChatMessage[]> {
  const safeChatId = toSafeFirestoreId(chatId, 'sess');
  const path = `users/${uid}/chats/${safeChatId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'chats', safeChatId, 'messages'),
      orderBy('clientCreatedAt', 'asc'),
      limit(1000)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const mode: ConversationMode =
        data.mode === 'study' || data.mode === 'brainstorm' ? data.mode : 'companion';
      return {
        id: d.id,
        role: data.role === 'user' ? 'user' : 'jarvis',
        content: typeof data.content === 'string' ? data.content : '',
        createdAt:
          typeof data.clientCreatedAt === 'string'
            ? data.clientCreatedAt
            : timestampToIso(data.createdAt, new Date().toISOString()),
        mode,
        ...(typeof data.emotion === 'string' ? { emotion: data.emotion as ChatMessage['emotion'] } : {}),
        ...(typeof data.userCue === 'string' ? { userCue: data.userCue as ChatMessage['userCue'] } : {}),
        ...(typeof data.pacing === 'string' ? { pacing: data.pacing as ChatMessage['pacing'] } : {}),
        ...(typeof data.remembered === 'boolean' ? { remembered: data.remembered } : {}),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadUserVaultFromFirestore(uid: string): Promise<{
  exists: boolean;
  profile?: UserProfile;
  activeSessionId?: string;
  messages?: ChatMessage[];
  chatSessions: ChatSession[];
  memories: MemoryItem[];
}> {
  const userPath = `users/${uid}`;
  let userSnap;
  try {
    userSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (!userSnap.exists()) {
    return { exists: false, chatSessions: [], memories: [] };
  }

  const userData = userSnap.data();
  const fallback = createInitialState();
  const profile: UserProfile = {
    ...fallback.profile,
    name: typeof userData.name === 'string' ? userData.name : fallback.profile.name,
    addressAs: typeof userData.addressAs === 'string' ? userData.addressAs : fallback.profile.addressAs,
    assistantRole:
      typeof userData.assistantRole === 'string'
        ? userData.assistantRole
        : fallback.profile.assistantRole,
    voiceAutoPlay:
      typeof userData.voiceAutoPlay === 'boolean'
        ? userData.voiceAutoPlay
        : fallback.profile.voiceAutoPlay,
    voiceName: sanitizeVoiceName(userData.voiceName),
    voiceTone: sanitizeVoiceTone(userData.voiceTone),
    voiceEngine: sanitizeVoiceEngine(userData.voiceEngine),
    activeStudySubject:
      typeof userData.activeStudySubject === 'string' ? userData.activeStudySubject : '',
    pacingOverride: sanitizePacingPref(userData.pacingOverride),
    languagePreference: sanitizeLanguagePref(userData.languagePreference),
    allowAdultVocabulary:
      typeof userData.allowAdultVocabulary === 'boolean'
        ? userData.allowAdultVocabulary
        : true,
    theme: userData.theme === 'light' ? 'light' : 'dark',
    createdAt: timestampToIso(userData.createdAt, fallback.profile.createdAt),
  };

  const activeSessionId =
    typeof userData.activeSessionId === 'string' && userData.activeSessionId.trim()
      ? userData.activeSessionId
      : `sess-${Date.now()}`;

  const [chatsSnap, memoriesSnap] = await Promise.all([
    getDocs(
      query(collection(db, 'users', uid, 'chats'), orderBy('updatedAt', 'desc'), limit(250))
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/chats`)),
    getDocs(
      query(collection(db, 'users', uid, 'memories'), orderBy('createdAt', 'desc'), limit(500))
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/memories`)),
  ]);

    const memories: MemoryItem[] = memoriesSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        content: typeof data.content === 'string' ? data.content : '',
        category: sanitizeMemoryCategory(data.category),
        pinned: Boolean(data.pinned),
        createdAt: timestampToIso(data.createdAt, new Date().toISOString()),
        ...(typeof data.sourceMessageId === 'string'
          ? { sourceMessageId: data.sourceMessageId }
          : {}),
        ...(typeof data.sourceSessionId === 'string'
          ? { sourceSessionId: data.sourceSessionId }
          : {}),
      };
    });

    const chatDocs = chatsSnap.docs;
    const chatMessagesPairs = await Promise.all(
      chatDocs.map(async (chatDoc) => {
        const msgs = await loadChatMessagesFromFirestore(uid, chatDoc.id);
        return { chatDoc, msgs };
      })
    );

    const chatSessions: ChatSession[] = [];
    for (const { chatDoc, msgs } of chatMessagesPairs) {
      const data = chatDoc.data();
      if (!hasRealConversation(msgs)) continue;
      const mode: ConversationMode =
        data.mode === 'study' || data.mode === 'brainstorm' ? data.mode : 'companion';
      chatSessions.push({
        id: chatDoc.id,
        title:
          typeof data.title === 'string' && data.title.trim()
            ? data.title
            : deriveChatSessionTitle(msgs),
        preview:
          typeof data.preview === 'string' && data.preview.trim()
            ? data.preview
            : deriveChatSessionPreview(msgs),
        mode,
        messages: msgs,
        createdAt: timestampToIso(data.createdAt, msgs[0]?.createdAt ?? new Date().toISOString()),
        updatedAt: timestampToIso(
          data.updatedAt,
          msgs[msgs.length - 1]?.createdAt ?? new Date().toISOString()
        ),
      });
    }

    const activeChat = chatSessions.find((s) => s.id === activeSessionId);

  return {
    exists: true,
    profile,
    activeSessionId,
    messages: activeChat ? activeChat.messages : undefined,
    chatSessions,
    memories,
  };
}

export async function saveChatMessagesToFirestore(
  uid: string,
  sessionId: string,
  allMessages: ChatMessage[],
  mode: ConversationMode,
  profile: UserProfile
): Promise<void> {
  if (!hasRealConversation(allMessages)) return;
  const safeChatId = toSafeFirestoreId(sessionId, 'sess');
  const chatPath = `users/${uid}/chats/${safeChatId}`;

  try {
    await ensureUserProfileInFirestore(uid, profile, safeChatId);

    const chatRef = doc(db, 'users', uid, 'chats', safeChatId);
    const chatSnap = await getDoc(chatRef);
    const title = clampString(deriveChatSessionTitle(allMessages), 116) || 'Conversation with Sovu';
    const preview = clampString(deriveChatSessionPreview(allMessages), 196) || 'Chat with Sovu';

    const messageCount = Math.min(Math.max(0, Math.floor(allMessages.length)), 5000);

    if (!chatSnap.exists()) {
      await setDoc(chatRef, {
        ownerId: uid,
        title,
        preview,
        mode,
        messageCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(chatRef, {
        title,
        preview,
        mode,
        messageCount,
        updatedAt: serverTimestamp(),
      });
    }

    const existingSnap = await getDocs(
      query(collection(db, 'users', uid, 'chats', safeChatId, 'messages'), limit(2000))
    );
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    const missing = allMessages.filter(
      (m) => !existingIds.has(toSafeFirestoreId(m.id, 'msg'))
    );

    for (let i = 0; i < missing.length; i += 400) {
      const batch = writeBatch(db);
      const slice = missing.slice(i, i + 400);
      for (const m of slice) {
        const safeMsgId = toSafeFirestoreId(m.id, 'msg');
        const msgRef = doc(db, 'users', uid, 'chats', safeChatId, 'messages', safeMsgId);
        const attSummary =
          m.attachments && m.attachments.length > 0
            ? clampString(m.attachments.map((a) => a.name).join(', '), 490)
            : undefined;
        const safeEmotion = sanitizeMessageEmotion(m.emotion);
        const safePacing = sanitizeMessagePacing(m.pacing);
        const safeUserCue =
          typeof m.userCue === 'string' && m.userCue.trim()
            ? clampString(m.userCue.trim(), 30)
            : undefined;

        batch.set(msgRef, {
          ownerId: uid,
          chatId: safeChatId,
          role: m.role === 'user' ? 'user' : 'jarvis',
          content: clampString(m.content ?? '', 31500),
          mode: m.mode === 'study' || m.mode === 'brainstorm' ? m.mode : 'companion',
          ...(safeEmotion ? { emotion: safeEmotion } : {}),
          ...(safeUserCue ? { userCue: safeUserCue } : {}),
          ...(safePacing ? { pacing: safePacing } : {}),
          ...(typeof m.remembered === 'boolean' ? { remembered: m.remembered } : {}),
          ...(attSummary ? { attachmentSummary: attSummary } : {}),
          clientCreatedAt: clampString(m.createdAt || new Date().toISOString(), 60),
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, chatPath);
  }
}

export async function markMessageRememberedInFirestore(
  uid: string,
  sessionId: string,
  messageId: string
): Promise<void> {
  const safeChatId = toSafeFirestoreId(sessionId, 'sess');
  const safeMsgId = toSafeFirestoreId(messageId, 'msg');
  const path = `users/${uid}/chats/${safeChatId}/messages/${safeMsgId}`;
  try {
    const msgRef = doc(db, 'users', uid, 'chats', safeChatId, 'messages', safeMsgId);
    const snap = await getDoc(msgRef);
    if (snap.exists()) {
      await updateDoc(msgRef, { remembered: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveMemoryToFirestore(
  uid: string,
  memory: MemoryItem,
  profile: UserProfile,
  activeSessionId: string
): Promise<void> {
  const safeId = toSafeFirestoreId(memory.id, 'mem');
  const path = `users/${uid}/memories/${safeId}`;
  try {
    await ensureUserProfileInFirestore(uid, profile, activeSessionId);
    const memRef = doc(db, 'users', uid, 'memories', safeId);
    const cleanContent = clampString(memory.content.trim(), 390);
    if (cleanContent.length < 4) return;
    const existingSnap = await getDoc(memRef);
    if (!existingSnap.exists()) {
      await setDoc(memRef, {
        ownerId: uid,
        content: cleanContent,
        category: sanitizeMemoryCategory(memory.category),
        pinned: Boolean(memory.pinned),
        ...(memory.sourceMessageId
          ? { sourceMessageId: toSafeFirestoreId(memory.sourceMessageId, 'msg') }
          : {}),
        ...(memory.sourceSessionId
          ? { sourceSessionId: toSafeFirestoreId(memory.sourceSessionId, 'sess') }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(memRef, {
        content: cleanContent,
        category: sanitizeMemoryCategory(memory.category),
        pinned: Boolean(memory.pinned),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateMemoryInFirestore(
  uid: string,
  memoryId: string,
  updates: { content?: string; category?: MemoryCategory; pinned?: boolean }
): Promise<void> {
  const safeId = toSafeFirestoreId(memoryId, 'mem');
  const path = `users/${uid}/memories/${safeId}`;
  try {
    const memRef = doc(db, 'users', uid, 'memories', safeId);
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof updates.content === 'string' && updates.content.trim().length >= 4) {
      payload.content = clampString(updates.content.trim(), 390);
    }
    if (typeof updates.category === 'string') {
      payload.category = sanitizeMemoryCategory(updates.category);
    }
    if (typeof updates.pinned === 'boolean') {
      payload.pinned = updates.pinned;
    }
    await updateDoc(memRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMemoryFromFirestore(uid: string, memoryId: string): Promise<void> {
  const safeId = toSafeFirestoreId(memoryId, 'mem');
  const path = `users/${uid}/memories/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'memories', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteChatSessionFromFirestore(uid: string, chatId: string): Promise<void> {
  const safeChatId = toSafeFirestoreId(chatId, 'sess');
  const path = `users/${uid}/chats/${safeChatId}`;
  try {
    const msgsSnap = await getDocs(
      query(collection(db, 'users', uid, 'chats', safeChatId, 'messages'), limit(2000))
    );
    const docs = msgsSnap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const d of docs.slice(i, i + 400)) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
    await deleteDoc(doc(db, 'users', uid, 'chats', safeChatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteAllChatHistoryFromFirestore(uid: string): Promise<void> {
  const path = `users/${uid}/chats`;
  try {
    const chatsSnap = await getDocs(
      query(collection(db, 'users', uid, 'chats'), limit(250))
    );
    for (const chatDoc of chatsSnap.docs) {
      await deleteChatSessionFromFirestore(uid, chatDoc.id);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteAllMemoriesFromFirestore(uid: string): Promise<void> {
  const path = `users/${uid}/memories`;
  try {
    const memSnap = await getDocs(
      query(collection(db, 'users', uid, 'memories'), limit(500))
    );
    const docs = memSnap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const d of docs.slice(i, i + 400)) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteAllUserDataFromFirestore(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await deleteAllChatHistoryFromFirestore(uid);
    await deleteAllMemoriesFromFirestore(uid);
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncLocalStateToFirestore(
  uid: string,
  localState: CompanionState
): Promise<void> {
  const activeId = localState.activeSessionId || `sess-${Date.now()}`;
  await ensureUserProfileInFirestore(uid, localState.profile, activeId);

  const sessions = localState.chatSessions ?? [];
  for (const session of sessions) {
    if (hasRealConversation(session.messages)) {
      await saveChatMessagesToFirestore(
        uid,
        session.id,
        session.messages,
        session.mode,
        localState.profile
      );
    }
  }

  if (
    hasRealConversation(localState.messages) &&
    !sessions.some((s) => s.id === activeId)
  ) {
    const mode = localState.messages[localState.messages.length - 1]?.mode ?? 'companion';
    await saveChatMessagesToFirestore(
      uid,
      activeId,
      localState.messages,
      mode,
      localState.profile
    );
  }

  for (const mem of localState.memories) {
    if (mem.content.trim().length >= 4) {
      await saveMemoryToFirestore(uid, mem, localState.profile, activeId);
    }
  }
}
