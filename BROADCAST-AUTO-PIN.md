# Broadcast Auto Pin

Manual broadcasts can now be pinned automatically in every recipient's private chat.
The feature works with text, photo, and video broadcasts and keeps the existing
Indonesian/English routing.

## Admin workflow

1. Open **Admin Panel → Broadcast**.
2. Send the Indonesian source text or media caption.
3. Review the Indonesian and English versions.
4. Choose the pin behavior:
   - **Auto Pin: ON** pins the delivered broadcast for each user.
   - **Replace Pin: ON** removes the most recent broadcast pin previously created
     by this bot before pinning the new message.
   - **Replace Pin: OFF** keeps the previous bot pin and adds the new pin.
5. Send the broadcast.

Auto Pin and Replace Pin are enabled by default for manual broadcasts. Internal
system broadcasts do not auto-pin unless they explicitly request it.

## Safety behavior

- The bot stores only its latest pinned broadcast message ID per user.
- Replace Pin removes that stored bot-created pin only. It does not call
  `unpinAllChatMessages`, so unrelated pins are not cleared.
- A failed pin does not turn a successful message delivery into a failed broadcast.
- A failed pin for one user does not stop delivery to other users.
- Pin operations use `disable_notification: true`.
- Manual broadcasts remain persistent and are not scheduled for auto-deletion.
- Send, pin, unpin, and database operations are paced and isolated.
- The complete recipient loop runs through a detached background queue; the
  admin callback returns immediately and cannot block user menu updates.
- Only one broadcast job runs at a time, preserving Telegram Bot API capacity
  for callback answers, payments, and provisioning notifications.

## Broadcast report

The completion report includes:

- Indonesian recipients sent
- English recipients sent
- total message delivery failures
- successful pins
- failed pins
- previous bot pins removed
- failed previous-pin removals

## Database fields

`User` stores:

- `lastBroadcastPinnedMessageId`
- `lastBroadcastPinnedAt`

`Broadcast` stores:

- `autoPin`
- `replacePreviousPin`
- `pinned`
- `pinFailed`
- `previousPinRemoved`
- `previousPinRemoveFailed`

No environment variable or additional npm dependency is required.
