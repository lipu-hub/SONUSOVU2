# Sovu Companion Security Specification

## 1. Data Invariants
1. Every document (`UserProfile`, `ChatSession`, `ChatMessage`, `MemoryItem`) belongs strictly to a single verified Google user (`request.auth.uid == userId && request.auth.token.email_verified == true`).
2. Every subcollection (`chats`, `messages`, `memories`) verifies parent ownership (`exists(/databases/$(database)/documents/users/$(userId))` and on messages `exists(/databases/$(database)/documents/users/$(userId)/chats/$(chatId))`) and validates document IDs with `isValidId()`.
3. `ownerId`, `chatId`, and `createdAt` are strictly immutable after creation (`incoming().ownerId == existing().ownerId`, `incoming().createdAt == existing().createdAt`).
4. All `createdAt` and `updatedAt` timestamps must match `request.time`.
5. No client may inject shadow fields (`hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update) or oversized payloads (every string and enum is strictly bounded).
6. Users always retain full ability to delete their own `ChatMessage`, `ChatSession`, `MemoryItem`, or `UserProfile` documents.

## 2. The "Dirty Dozen" Payloads (Rejected with PERMISSION_DENIED)
1. Unauthenticated read/list on `/users/{userId}/chats` (`request.auth == null`).
2. Unverified email user writing to `/users/{userId}/memories/{memoryId}` (`email_verified == false`).
3. Cross-user read/write/delete: User B attempting `get`/`list`/`update`/`delete` on `/users/userA/chats/chat1`.
4. Owner spoofing on create: User A writing `ownerId: "userB"` inside `/users/userA/chats/chat1`.
5. Shadow field injection on create: Adding `{ isAdmin: true }` or `{ role: "superuser" }` to `/users/userA`.
6. Shadow field injection on update: Updating `/users/userA/memories/mem1` with extra `{ ghostField: "x" }`.
7. Owner mutability attack: Updating `ownerId` on `/users/userA/chats/chat1`.
8. CreatedAt backdating/tampering: Creating or updating with a fake `createdAt != request.time`.
9. Oversized ID poisoning: Document ID `chatId` > 128 chars or containing invalid symbols like `/users/userA/chats/bad$id`.
10. Oversized content DoS: Writing a `MemoryItem.content` > 400 chars or `ChatMessage.content` > 32000 chars.
11. Invalid enum value: Setting `ChatSession.mode` to `"hacked"` or `MemoryItem.category` to `"secret"`.
12. Orphaned subcollection write: Creating a `ChatMessage` under `/users/userA/chats/nonexistent/messages/msg1` without a parent `ChatSession`, or mismatched `chatId != pathChatId`.
