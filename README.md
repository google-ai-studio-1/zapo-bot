# Zapo Bot

A WhatsApp bot built with zapo-js. Commands use the `.` prefix. Each command is one
plugin file under `plugins/`, loaded dynamically. The core (client, database, access
control, plugin loader) is separate from the command plugins.

## Requirements

- Node.js 22 or newer (the `engines` field in `package.json`)
- A WhatsApp account to pair as the bot

## Install

```sh
npm install
```

## Run

```sh
npm start
```

The bot asks for the number on stdin only the first time, when the database has
no login number yet. Enter the number as country code + number, digits only, no
plus sign, no spaces (for example `6281234567890`). Any country works. If you
type the wrong number, restart the bot and it asks again.

## Pairing

Pairing is by phone number only, no QR code. After the bot starts it prints an
8-character pairing code. On your phone, open WhatsApp > Linked Devices > Link with
phone number and enter the code. The bot then stays connected.

After pairing, the number is stored in the database and the bot never asks for it
again. On the next start it resumes from the stored credentials with no prompt.
If the session is logged out, the bot requests a new pairing code for the stored
number automatically, with no prompt.

The bot runs on any computer or VPS with Node.js, and on a phone through Termux
with Node.js installed.

## Reconnect policy

The bot tolerates disconnections indefinitely. There is no maximum number of
reconnect attempts, no giving up, and no manual restart needed. Even a 10-hour
disconnect is fine: the bot reconnects automatically when the connection
returns.

- Transient disconnect (network loss, socket closed, WhatsApp connection dropped,
  service unavailable): the bot reconnects immediately, no waiting. Each attempt
  is paced by the attempt itself, driven by socket open/close/error events —
  never by a timer. The bot is event-driven throughout and sets every
  configurable zapo timeout (IQ, node query, keep-alive, dead socket, media,
  app-state sync, Signal key bundles, message ack, write-behind flush) to the
  largest timer value Node accepts without clamping (2^31-1 ms), so no
  operation is ever cut off by a clock; completion is decided by the server
  reply, socket event, or error event itself. Message sends make a single
  attempt with no retry delay. Timeouts zapo hardcodes internally with no
  option (connect/socket, media-retry wait, pairing restart wait, QR rotation)
  remain zapo's own. A connect that fails with a network or timeout error is retried; a
  connect that fails with a state or auth error stops and logs the error. The
  reconnect reuses the stored auth credentials, so no re-pairing is needed on a
  normal reconnect.
- Dead session (banned, not authorized, locked, client too old, bad user agent,
  device removed, session replaced by another client, identity key changed,
  forced logout, deliberate disconnect): reconnecting can never succeed, so the
  bot stops retrying and logs a clear message. The decision comes from the
  disconnect reason WhatsApp itself reports, not from a timer.
- Logged out / auth-revoked session (the account was unlinked from the phone or
  WhatsApp forced a logout): the bot rebuilds the client right away and returns
  to the pairing flow. The stored credentials are cleared and a new pairing code
  is shown. Enter the new code on your phone to pair again.

The reconnect loop never touches the bot database and never resets stored settings
(self mode and the allow list survive disconnects and restarts).

Commands sent while the bot was off are ignored: after connecting, WhatsApp
flushes whatever queued up while the account was offline (the offline drain),
so a command typed while the bot was down would otherwise run the moment the
bot comes back. The router drops any command whose server timestamp
(`timestampSeconds`) is older than the second this process started. A command
without a timestamp is dropped too: zapo re-delivers messages (a retry resend
after a decrypt failure, or a placeholder resend) without deduplicating them,
and a re-delivery can arrive with a fresh or missing timestamp, so the router
also remembers the id of every ignored command and drops any later copy of it,
whatever its timestamp says.

A pairing code is requested only when zapo asks for pairing (`auth_qr` or
`auth_pairing_required`) and no code is already out waiting for the user. There
is no time throttle on code requests: a request that is already in flight or a
code that is already pending blocks a duplicate, and the auth events themselves
pace any retry after a failed request.

## Decrypt failures

Some incoming messages cannot be decrypted: in groups this usually means the
bot is missing the sender's sender key (`failed to decrypt incoming message`).
zapo-js already asks the sender to re-send, but when the key itself never
arrives the retries cannot help. The bot watches what happens after it asks:
if the same message fails again after the sender re-sent it, the automatic
recovery has demonstrably failed, so the bot rebuilds that sender's Signal
session and the sender's phone re-sends the message over a fresh session with
a fresh sender key. A message that does decrypt clears the record, so a
one-off failure never triggers a rebuild. There is no count or time threshold
involved: the trigger is the failed retry itself. A decrypt failure is
detected from the stanza itself — a message stanza carrying a Signal
encryption child (`skmsg`, `pkmsg` or `msg`), using zapo's own stanza tags —
never by matching zapo's internal reason string, and there is no cap on
tracked stanzas: entries live until the message decrypts or the bot restarts.
Rebuilds are logged as `Rebuilt Signal session for ...`.

## Commands

| Command | Description |
| --- | --- |
| `.cc <template link>` | CapCut template: bot reports photo/video slots, reply media with `.cc save <number>` to set order, or reply to an album with `.cc save` to fill slots in album order with extra media discarded (original files, no recompression), then pick export settings from one list. Export builds the draft from the template zip, uploads original materials, saves the draft to your workspace and renders via CapCut web internal API, then deletes the uploaded materials and draft package from the workspace whether the export succeeds or fails. Host, endpoint paths, app/sdk versions, sign parameters and export definitions are discovered live from the template link origin's editor page and bundles, fetched fresh on every .cc template read and export, with no cache. No timeouts: render completion is detected from server state responses. Owner sets the session once by replying to an exported cookie .txt with .cc session. Channels refused. |
| `.st <text>` | Share text via sharetext.io: send text after the command or reply to a text message, then pick expiration and syntax highlighting from lists. `--password`, `--slug` and `--title` are passed to the service, which gates them behind sign-in or Pro and refuses cleanly for anonymous shares. The result includes a delete command with its delete key. API origin, endpoint paths, expiration options and languages are discovered live from the sharetext.io page and bundles on every use, with no cache and no timeouts. Channels refused. |
| `.erm` | Owner only. Reply to any message to extract, in real time, the quotedMessage proto and contextInfo (stanzaId, participant, remoteJid) embedded in the reply itself, output pure as-is with no added fields. The bot stores no messages at all: there is no capture hook and no buffer, so this is the quoted proto, not the original stanza (its attrs, ciphertext and exact server bytes are not available without storing messages). Without a reply, `.erm` extracts the command message itself. Works in private chats and groups; in a channel the result posts through the newsletter path and, if the channel reply carries no quotedMessage, the command message itself is extracted. |
| `.rrm` | Owner only. Reply to a `.erm` output message with `.rrm` to resend its raw proto as the original message: the bot parses the contextInfo JSON from the replied `.erm` text, takes its `quotedMessage` (or the `message` of the `{key, message}` form, or a direct proto object), validates it by encoding it with zapo's installed proto schema, and sends it verbatim through zapo's raw `Proto.IMessage` send (`client.message.send`, or `client.newsletter.send` in a channel), with no quote, no added fields and no message storage. `.rrm` followed by the raw JSON works too, and replying directly to any message resends that quoted proto itself. Invalid raw input is refused in English. Media protos are resent as-is, so media already expired on the server can fail to render for recipients. |
| `.cm save`, `.cm <number> <card body>`, `.cm send <body>` | Sends a carousel message: a horizontal row of cards, one card per saved photo/video. Reply to an album with `.cm save` first (or reply to one photo/video); the saved media are numbered 1 to N. Set each card by its number: `.cm 1 <card body> --reply <text> --footer <text>`, `.cm 2 ...`, and a number outside the saved range is refused. Then `.cm send <body text>` sends the carousel; cards never set go out with media only. Each card header is the saved image or video (video faststart-remuxed like `.swgc`), with optional `--title <text>` and `--subtitle <text>` header text, card body text, and `--footer <text>`. Buttons per card: `--reply <text>` (quick reply), `--url <text> <link>`, `--call <text> <number>`, `--copy <text> <code>`, repeatable in any order, button text may be several words. `--album` on `.cm send` sends image cards as an album carousel (`ALBUM_IMAGE`); the default is horizontal-scroll cards (`HSCROLL_CARDS`). The shape follows the WAProto every library shares (Baileys, whatsmeow, zapo): `interactiveMessage.carouselMessage.cards` are full `InteractiveMessage` cards, `messageVersion: 1` on the carousel and on each card native flow, sent unwrapped with the `<biz><interactive type="native_flow" v="1"><native_flow v="9" name="mixed"/></interactive></biz>` stanza node zapo does not add for carousel payloads. Quick-reply taps come back as template button replies with the card index. Channels refused (no carousel buttons there). |
| `.menu` | Shows a button. Press it to see all commands in a list. Selecting a row replies with that command's description and usage. |
| `.swhd [channel/group JID or phone number]` | Reply to a video document with `.swhd`, or send a document with `.swhd` as its caption. The bot sends it back as a video message with the original bytes intact and no re-encode. With a target JID or phone number the video goes there instead of the current chat — that is how a document sent in a chat becomes an uncompressed video post in a channel, since the official app has no document option in channels (gallery, camera, poll, quiz, question and music only). A channel target is checked first: the bot must be an admin or owner of that channel. The mimetype comes from the file-type library detection, nothing else. Non-video documents are rejected with an error. |
| `.export <name>` | Sends the plugin file for that command as a Meta AI rich-response code block with syntax highlighting (for example `.export swhd`). Code longer than one message is split at line boundaries into several code blocks, never truncated. |
| `.self on` / `.self off` | Owner only. On: the bot only replies to commands from its own number. Off: the bot replies to allowed senders. Stored in the database, so a restart does not change it. |
| `.allow` | Owner only. In a group: allows the bot to reply to all members of that group. In a private chat: allows that person. `.allow @person` in a group allows one specific person. |
| `.muse <question>` | Asks Muse a question through the bridge and replies with the answer. |
| `.museset <url> <key>` | Owner only. Sets the Muse bridge URL and key. |
| `.swgc [<group JID>] <text> [--bg <color>] [--font <name>] [--color <color>] [--layout [--grid <1-6>]] [--customlist <name> <emoji>]` | In a group: posts the text as a group status, visible only to that group's members for 24 hours. Reply to an image, video, voice note or audio with `.swgc [caption]` to post that media as a group status instead. For a layout, send the photos first, then reply to one of them with `.swgc --layout [--grid <1-6>] [caption]`. Add `--customlist <name> <emoji>` to post it as a custom audience status with a purple ring and that name and emoji. Pass a group JID anywhere in the arguments to post to another group the bot joined instead — the command then works from any chat, and the bot checks it is a member of that group first. See Group status below. |
| `.as` | Reply to a video (or send a video with `.as` as its caption) to turn it into an audio sticker: an animated WebP with the video's own sound attached. Reply to a voice note or audio file with `.as save`, then reply to a photo with `.as`, to make a static-photo audio sticker with the saved sound. Needs ffmpeg on the phone (`pkg install ffmpeg`). See Audio stickers below. |
| `.lgc` | In a group: replies with the group's invite link (`https://chat.whatsapp.com/<code>`) as a plain message. Uses zapo's built-in `client.group.queryInviteCode`, which fetches the current code without rotating it. The bot must be a group admin; otherwise the call fails with 403 and the bot says so. Does not work outside a group. |
| `.jgc <invite link or code>` | Works anywhere (DM or group): the bot joins a group via its invite link. Uses zapo's built-in `client.group.joinGroupViaLink` (the old `joinGroupViaInvite` is deprecated) after previewing the link with `queryGroupInviteInfo`. The code is pulled from the link without hardcoding WhatsApp's host or path (longest letter-bearing path segment; a bare code works too), and the server decides whether it is valid. Edge cases: invalid/expired link (404) is rejected; a group that needs admin approval returns `pending` and the bot says the request is waiting for approval; an already-pending request is spotted in the preview and not re-sent; 409 means already a member or already waiting; 403 usually means the bot was removed from the group before, or the group is full, and an admin must add it back directly. |
| `.jc <channel link or code>` | Works anywhere (DM or group): the bot follows a channel via its link (`https://whatsapp.com/channel/<code>`, bare code works too; a post link `.../<code>/<number>` uses only the code). Uses zapo's built-in `client.newsletter.fetchByInvite` to resolve the link to a channel JID, then `client.newsletter.follow` (MEX `JoinNewsletter`) — no raw proto needed. The code is pulled from the link without hardcoding WhatsApp's host or path (longest letter-bearing path segment, so the post number is skipped because it has no letters), and the server decides whether it is valid. Edge cases: invalid/expired link (fetch returns no envelope, or no JID) is rejected; an already-followed channel is spotted in the preview (`viewerRole` SUBSCRIBER/ADMIN/OWNER) and not re-followed; 409 on follow means already following; other lookup failures report the server error instead of claiming the link is bad. |
| `.re <channel post link> <emoji>` | Reacts to a channel post with the given emoji: `.re https://whatsapp.com/channel/<code>/<number> 🗿`. Uses zapo's built-in `client.newsletter.fetchByInvite` to resolve the link to a channel JID, then `client.newsletter.react` (`{ newsletterJid, parentMessageServerId, reactionCode }`) — no raw proto needed. The code comes from the shared link extractor (no hardcoded host or path); the post number is the all-digits path segment, which is the message's server id. The emoji must be exactly one emoji (skin-tone, ZWJ and flag forms still pass); anything else is refused with "Send only one emoji." before the channel is looked up, because zapo passes the reaction code through as-is and the server silently ignores an invalid one. Edge cases: missing emoji, missing post number, or a bare code (no post number) all get the usage reply; invalid/expired link is rejected; a missing post reports the post was not found; other failures report the server error. |
| `.tvn [channel/group JID or phone number]` | Reply to a voice note or audio file (or send audio with `.tvn` as its caption) to convert it into a WhatsApp voice note: Opus 48 kHz mono 64 kbps with a 64-point waveform. Pass a channel JID (the bot must be a channel admin or owner), a group JID, or a phone number to send the voice note there instead of the chat where the command ran. Needs ffmpeg on the phone (`pkg install ffmpeg`). No new dependency: the waveform is computed with ffmpeg, not `@zapo-js/media-utils`, because that package needs `sharp`, which has no prebuilt binary for Termux/Android. The waveform follows the reconstruction of WhatsApp's own system that three independent implementations agree on (wa-js `prepareAudioWaveform`, Zaileys `Media.waveform`, and the media-utils algorithm family): decode to mono 8 kHz PCM, split into 64 equal blocks, take the mean absolute amplitude of each block, normalize so the loudest block is 100, and floor to whole numbers. Checked against a real voice note's waveform on 2026-12-09: the reconstruction does not reproduce WhatsApp's bytes (63/64 bars differ; the real waveform is sparse with a max of 24, not normalized to 100), so the waveform is an approximation, not byte-exact — WhatsApp's waveform is not derivable from the decoded audio by any tested measure (mean/peak/RMS, full-scale/max-normalized, floor/round, 8/16/48 kHz, short windows, packet sizes, frequency bands). |
| `.qgc` | In a group: the bot replies "Leaving this group." and then leaves that group via zapo's built-in `client.group.leaveGroup([groupJid])`. The farewell is sent before leaving, because the bot cannot message the group afterwards. If leaving fails, the bot stays and says so. Does not work outside a group. |
| `.agc` | Lists every group the bot joined, one per line as `<name> (<jid>)`, via zapo's built-in `client.group.queryAllGroups` (a live server query returning each group's `jid` and `subject`). Use the JIDs from this list as the optional group JID parameter of `.swgc` and `.tvn`. |
| `.tt <TikTok link>` | Downloads a TikTok post by link through musicaldown.com with plain `fetch` (no downloader library; musicaldown has no JSON API, the user approved its HTML flow). The bot reads the homepage `submit-form` (the link field is found by its `link_url` id), runs the site's `/verify` token-then-ticket flow with the session cookie carried through every step (including the 403 retry the site's own script does), posts the link, and reads the result page through structural hooks only: download anchors by their `btn download` classes and `data-event` values (`mp4_download_click`, `hd_download_click`, `watermark_download_click`, `mp3_download_click`, `mp3_download_dclick`, `photo_download_click`), the slideshow convert button by its `SlideButton` id, `video_convert_click` event and `data-slides` payload, photo cards by `card-image`/`card-action` on the older markup, so label wording changes do not break identification. Everything musicaldown supports works the same in the bot: video posts (MP4, MP4 [HD], MP4 [Watermark], MP3), photo/slideshow posts (Convert Video Now rendered through musicaldown's render service, one row per photo, MP3), music/sound page links (both MP3 variants), story links, and short links (vm/vt/lite). In private chats and groups the choices musicaldown returns are sent as a WhatsApp list message with the site's labels verbatim (four video choices exceed the 3-reply-button limit); tapping a row downloads and sends that choice with no caption, pending choices live in memory until the bot restarts or a newer .tt in the same chat replaces them; all choices go in one list message. Channels do not support buttons, so .tt is refused there. Profile, live, deleted, private or region-locked links get a clean refusal, matching the site. |
| `.u4` | Reply to media or a document with `.u4`, or send media with `.u4` as its caption, to upload the file to up-4ever.net anonymously (no account) and get the file URL back. Works in private chats, groups and channels. Uses the same chunked upload flow as the up-4ever website itself: a `start_upload` prerequest declares the file name and size and returns the upload server, the file is PUT in parallel chunks streamed from disk (never buffered whole in RAM), then `import_file` registers it and returns the download link, which is replied verbatim. View once media is refused. The anonymous size limit is not hardcoded: the bot fetches the up-4ever premium comparison table and identifies the limit row by value shape only (two plain cells with number-plus-size-unit values, the second larger, premium cell non-numeric), never by label text, as a pre-check; if that parse fails the upload is still attempted and the server's own `file is too big` import error is recognized as a clean refusal. Files are stored by up-4ever under its anonymous retention (60 days after the last download at the time of writing) and the link opens their download page, not a direct link. |
| `.sm <url>` | Captures a website screenshot or PDF through screenshotmachine.com with plain `fetch` (no account). Any URL the service accepts works, bare domain included; the bot adds no restrictions. The bot reads the homepage screenshot and PDF forms live and derives every option combination from their structure (device radios, full-page checkbox, orientation radios, print and zoom checkboxes), labels verbatim from the site, so option changes on the site flow through without code changes. Choices are sent as one WhatsApp list message with a section per form in private chats and groups; tapping one posts the site's own capture form, downloads the result with the session cookie the capture set, and sends the screenshot image or PDF document with no caption. Channels do not support option buttons, so `.sm` is refused there. Pending choices live in memory until the bot restarts. |
| `.ach` | Lists every channel the bot joined, one per line as `<name> (<jid>)`, via zapo's built-in `client.newsletter.listSubscribed` (the Newsletters guide: "Channels the account follows"). Use the JIDs from this list as the optional channel JID parameter of `.swhd` and `.tvn`. |
| `.lb` | Lists every bot available to this account, one per line as `<jid>`, with the server's section in brackets when present and `(default)` on the default bot (usually Meta AI), via zapo's built-in `client.bot.listBots` (a live server query returning each bot's `jid`, `fbidJid`, `personaId`, `isDefault` and `section`). Use the JID from this list as the direct-path `to` of a bot prompt. |
| `.meta <question>` | Owner only. Asks Meta AI (the account's default bot) a question via zapo's built-in `client.bot.sendPrompt`. It calls `listBots()` first and picks the entry with `isDefault`, so no bot JID is hardcoded; if there is no default bot it says so instead of guessing. The prompt is sent to the bot's `fbidJid` (the `@bot` direct-path address) because on this account the list returns the phone-number form as `jid`, which the direct path rejects. The pending prompt is registered before the "Asking Meta AI..." ack is sent, so a reply that arrives while the ack is still in flight is not dropped — on a fresh start the first ack send is the slowest (the bot has to establish the session with the command chat), and a fast Meta AI reply used to overtake it and get lost. The answer delivery waits for the ack send to settle first, so it edits the ack instead of arriving as a separate message; only if the ack send itself fails does the answer go out as a new message. Meta AI's reply text lives in `richResponseMessage.submessages[].messageText` (the AI rich-response container, field 97 of the Message proto; a plain-text submessage has type 2), so the shared `extractText` reads it — that is what both the direct read and the chunk backup use. The streamed `message_bot_chunk` reply stays only as a backup that delivers when it carries real text; a chunk stream that completes with no text never sends the empty fallback, so it cannot pre-empt the finished message. Each question starts a fresh thread. The prompt's secret is persisted by the `persistAllSecrets` + sqlite `messageSecret` setup, which is what lets the reply chunks decrypt. |
| `.bn <phone number>` | Owner only. Blocks a phone number account-wide via zapo's built-in `client.privacy.blockUser` (accepts a bare phone number, a phone-number JID, or a LID JID; the server resolves it to the LID first for migrated accounts). After blocking, the peer can no longer message/call the bot's account and cannot see its last seen/online/photo/status. Replies `<number> blocked.` |
| `.svo` | Reply to a video, image, audio, voice note or text with `.svo`, or send media with `.svo` as its caption, to re-send it as view once to the current chat. Media goes through zapo's built-in `message.send` `viewOnce: true` option (image/video/audio); the caption is kept for quoted media, while a direct media caption of `.svo` is the command itself and is dropped. Video is faststart-remuxed like `.swhd` so playback starts on the recipient's phone; voice notes keep `ptt`, `seconds` and the original `waveform`. Text is still new (WhatsApp Android beta 2.26.45.6): it is sent as raw proto `viewOnceMessageV2` wrapping an `extendedTextMessage` with the inline `viewOnce: true` flag, the shape Baileys forks use for view-once text, and zapo's send pipeline sets the `view_once` stanza attribute for the V2 wrapper. A message that is already view once (V2 wrapper or the media `viewOnce` flag) is refused, so `.svo` cannot give an already-view-once message a second life. |
| `.h` | In a group only: reply to any message with `.h` (or send media with `.h` as its caption, or `.h <text>`) to re-send it with every group member tagged silently. No message-type list is hardcoded: the content key comes from zapo's `getContentType`, the quoted message from zapo's `getContextInfo`, wrappers are removed with zapo's `unwrapMessage`, and mentionedJid support is probed live against the installed zapo proto by encoding `{[key]: {contextInfo: {mentionedJid: [probe]}}}` with `proto.Message.encode` and checking the field survives `proto.Message.decode` (types whose proto has no `contextInfo` field, such as reactions and protocol messages, drop it and are refused with `This message does not support mentions.`). Plain `conversation` text is sent as a string, which zapo converts to `extendedTextMessage` when applying mentions. Supported content is re-sent as a raw proto copy of the original submessage with stale `contextInfo` stripped, plus `message.send`'s `mentions` option with every participant JID from live `client.group.queryGroupMetadata`; zapo copies that into `contextInfo.mentionedJid`. No `@number` text is added, so the tag is silent. Whether the recipient client pings for every supported type still needs live phone tests. |
| `.lp` | Reply to a video (or send a video with `.lp` as its caption) to convert it into a Live Photo. The still is a full-resolution frame extracted from the video with ffmpeg — the video's own `jpegThumbnail` is never used, because WhatsApp thumbnails are tiny previews (a live test showed 56 × 99, 3.0 kB, against a 1080 × 1920 motion clip) and the still came out blurry. The motion clip follows the iPhone Live Photo duration — 3 seconds (1.5 s before and 1.5 s after the shutter) — so a longer video is trimmed to its first 3 seconds with ffmpeg stream copy (no re-encode, original bytes kept) and a shorter one is kept as-is; the duration is taken from the video's `seconds` field, or probed with ffprobe when that field is missing. A no-limit experiment (sending videos of any length whole) was tried and rolled back the same day because long motion clips did not work on the recipient's phone. Needs ffmpeg on the phone (`pkg install ffmpeg`). The pair is two separate messages linked by `messageContextInfo.messageAssociation` with `associationType: MOTION_PHOTO (12)` and `parentMessageKey` pointing at the still photo's key: the still is sent first as an `ImageMessage` (it carries the original caption), then the motion clip as a `VideoMessage` with `motionPhotoPresentationOffsetMs: 0` (the still is the first frame, so its offset is 0). That shape was compared across libraries instead of copied from one: Plogme 2.2.26 `generateWAMessageFromLivePhoto` sends the same two-message pair with the same association; Baileys 7.2.0 `associateMessage` uses the same separate-message + `messageAssociation` shape for every association type and reserves the `associatedChildMessage` wrapper for HD images only; Whapi.Cloud's 2026-10-26 changelog describes Motion Photos as "separate linked messages" with an `association` field carrying the relationship type and parent message id. No library in that comparison sets `contextInfo.pairedMediaType` for motion photos, so `.lp` does not set it either. The zapo plumbing was verified in the installed 1.12.2 source: the typed video builder spreads unknown content fields such as `motionPhotoPresentationOffsetMs` into the `VideoMessage` proto, `messageContextInfo` from the content is attached at the Message level, and the encoder preserves `messageAssociation` (including through the device-sent wrapper); the parent's message id comes from the send result, and in a group the key also carries the bot's own JID as `participant` (from `getCredentials`, same as `.meta`'s edit key). A view-once video is refused, because the Live Photo pair is not view once and re-sending it would strip the protection. Live-tested 2026-12-11: the pair renders as a Motion Photo on the recipient's phone (media details show the motion clip at full resolution). |
| `.ptv` | Reply to a video (or send a video with `.ptv` as its caption) to convert it into a video note (circle video). There is no duration limit: the video is sent whole, with its full `seconds` value — the 60-second cap is only the official client's recorder UI, not the message format. The shape was compared across libraries instead of copied from one: the zapo Media guide documents `type: 'ptv'` with the same shape as video, and its upload types list `'ptv'` as its own encryption context and CDN path; the installed zapo 1.12.2 ptv builder is identical to the video builder except for the `ptvMessage` wrapper key, passing `seconds` through with no cap; Baileys 7.2.0 sends `{ video, ptv: true }` as `ptvMessage = videoMessage` with upload type `ptv` and no duration check; Plogme 2.2.26 does the same. In the zapo spec `ptvMessage` is a plain `VideoMessage`, and its `seconds` field has no cap. MP4/QuickTime is faststart-remuxed like `.svo`/`.h`/`.lp` so the streaming sidecar works. A first-frame JPEG thumbnail is attached with ffmpeg (the zapo guide warns media without a processor has no thumbnail/preview and may arrive as a plain attachment); if ffmpeg is missing or the frame extraction fails, the note is still sent without a thumbnail instead of failing. The duration comes from the video's `seconds` field, or is probed with ffprobe when that field is missing. Probe durations are floored to whole seconds, matching zapo's own convention. No caption and no `gifPlayback` are copied — a video note has neither. A view-once video is refused, because the video note is not view once and re-sending it would strip the protection. Whether the recipient's WhatsApp plays a video note longer than 60 seconds in full is unproven and needs a live test — the `.lp` no-limit experiment showed recipient clients can enforce duration expectations for some features. `.ptv --fit` keeps the whole video visible inside the circle instead of cropping it: the recipient client always center-crops a video note to a square and masks it to a circle, and the `VideoMessage` proto has no crop or aspect field, so the bot re-encodes the video onto a square canvas with a blurred copy of itself as the background. The fitted size is calculated, never guessed: the canvas is the source's longest side, and the video is scaled to the largest rectangle of its own aspect ratio whose corners sit exactly on the circle (half-diagonal equals the radius), so no video pixel is cropped; the blur radius is derived from the canvas size. The output is always MP4/H.264 — H.264 has no alpha channel, so transparent padding is impossible and a blurred background is used instead. The audio track is copied without re-encoding. If the video size cannot be read or the fit encode fails, the command replies instead of silently sending a cropped note. |
| `.gpp` | Get someone's profile picture, full resolution, as an image in the chat. In a group: tag the person (`.gpp @nama`) or reply to their message — if both are present the tag wins. Bare `.gpp` in a group with no tag and no reply fetches the group's own profile picture. In a channel, bare `.gpp` or a reply to a channel post fetches the channel's picture from its newsletter metadata (`client.newsletter.fetch(jid, { fetchFullImage: true })`, `picture.url` with `preview.url` as fallback) and posts it back with `client.newsletter.send`, because `profile.getPicture` never answers for `@newsletter` JIDs (it times out) and `message.send` cannot post into a channel. In a private chat: reply to the person's message, or just send `.gpp` with no reply to get the chat partner's picture. The lookup is zapo's own typed API, documented in the Profile guide: `client.profile.getProfilePicture(jid, 'image')` returns `{ url, directPath, id, type }`, with `'image'` being the high-resolution original (the default `'preview'` is only the low-res thumbnail). The picture URL is downloaded with `fetch` and sent as an image message with a Buffer (zapo accepts `Uint8Array` media directly, no temp file); the downloaded bytes are checked with `file-type` so a non-image response is never sent as a picture. If the server returns no picture at all the command replies that the person has no profile picture (or, for a bare group or channel call, that the group or channel has none) — the server gives the same empty result when the person has no picture and when their privacy setting hides it, so those two cases cannot be told apart. Lookup, download, and send failures each get their own reply instead of the generic command error. Not owner-only. |

| `.vh` | Reply to an `.html` document with `.vh`, or send an `.html` document with `.vh` as its caption, and the bot sends a message that runs that HTML inside the chat bubble. A document counts as HTML by either signal — a `text/html` mimetype or an `.html` file name — because senders do not always set both. Works in private chats and groups; channels refuse cleanly, since rich bot-forwarded messages do not render there. View once and empty documents are refused. See HTML messages below for the Android-only sandbox limits. |

| `.sp` | Reply to a sticker with `.sp` and the bot re-sends it as a premium sticker: the sticker bytes are downloaded and re-uploaded unchanged, every sticker field (mimetype, size, animated, Lottie, avatar, AI, accessibility label, emojis) is kept, and `premium` is set to 1. That field is `StickerMessage.premium`, int32 field 24 in the WAProto every library shares (whatsmeow, neonize, Plogme, Velowa, zapo all carry it; Baileys forks document sending `premium: 1` on an arbitrary sticker, and native sound stickers carry `premium: 0`). A sticker that is already premium (`premium` above 0) is refused, as are view once stickers and non-stickers. Audio stickers are refused too, in every shape (`audioStickerMessage` wrapper, associated audio, or the bare `stickerMessage.audioMessage` form `.as` sends): live tests on 2026-12-14 showed the premium flag itself suppresses the audio button in the recipient client, in both the native wrapper shape and the exact `.as` shape with `premium: 1` as the only difference, and no known library sends premium above 0 on a sound sticker (native ones carry `premium: 0`), so premium and audio cannot be combined through field 24 and `.sp` says so instead of sending a silent sticker. Works in private chats, groups and channels; in a channel the sticker posts through the plaintext newsletter path. Whether the recipient's WhatsApp renders the premium effect for a sticker that did not come from an official premium pack depends on their client version and the Aura premium-sticker rollout, and still needs a live test. |
| `.sn [name]` | Saves a person's number to the address book through zapo app-state Contact mutation (`client.chat.set`), so it syncs to the phone. Private chat: `.sn` alone saves the chat partner, or reply to their message. Group: reply to a person or tag them. An optional name after the command becomes the contact name; without one, the number itself is the name. Channels are refused. |
| `.snp` | Reply to a premium sticker with `.snp` and the bot re-sends it as a non-premium sticker, the inverse of `.sp`. A `.sp`-made premium sticker is plain WebP with `premium: 1` as its only premium marker, so bytes are re-uploaded unchanged, every field kept, `premium` cleared to 0. A genuine animated premium sticker is different: across libraries (Zaileys fixture and changelog, Velowa/whatsapp-docs Android RE, whatsmeow/Plogme/zapo WAProto) it is a Lottie `.was` container (`mimetype: application/was`, `isLottie: true`, `isAnimated: true`, wrapped in `lottieStickerMessage`, and the `premium` field may be absent entirely), and the premium overlay animation lives inside the `.was` bytes (`animation/animation.json`, optional secondary animation), so clearing `premium` alone still renders premium. For those, `.snp` accepts the sticker on its Lottie markers, unzips the WAS, renders only the primary animation to animated WebP at the source frame rate (Skottie via canvaskit-wasm, ffmpeg encode; no frame-count cap, WhatsApp's official sticker spec has none, only 512x512, animated WebP at most 500 KB, frame duration at least 8 ms, total at most 10 s) and binary-searches the highest encode quality that fits 500,000 bytes, stepping the frame rate down by the measured size ratio only if even quality 0 cannot fit, and sends a plain `stickerMessage` with `image/webp`, `isAnimated: true`, no wrapper, no `isLottie`, `premium: 0`; the secondary overlay animation and vector scalability are lost, which is the de-premium itself. A Lottie-wrapped plain WebP is simply unwrapped. A sticker that is neither premium nor Lottie is refused, as are view once stickers and non-stickers. If the premium sticker somehow carries audio (which the client renders silent, see `.sp`), the audio is re-uploaded and kept, so removing premium should restore its audio button. Works in private chats, groups and channels; in a channel the sticker posts through the plaintext newsletter path. |

| `.msp` | Reply to a Lottie `.json` document with `.msp` (or send it with `.msp` as its caption) and the bot makes a premium sticker from it the `.snp` way: the JSON is validated as a real Lottie animation (version, frame rate, in/out points, size, typed layers, embedded-only assets, plus WhatsApp's verified sticker limits of at most 10 s total and one frame per 8 ms; no invented caps), rendered to animated WebP at the source frame rate (Skottie via canvaskit-wasm, ffmpeg `libwebp_anim` encode, binary-searching the highest quality that fits 500,000 bytes and stepping the frame rate down by the measured size ratio only if even quality 0 cannot fit), and sent as a plain `stickerMessage` with `image/webp`, `isAnimated: true`, 512x512 and `premium: 1` — the same WebP premium shape `.sp` makes, whose sticker info opens normally. The earlier handmade `.was` Lottie send was replaced on 2026-12-14 after a live phone test showed its sticker info could not be viewed; vector scalability and any secondary overlay are lost in the WebP render, the same trade `.snp` makes. Works in private chats and groups. Add `--disablepremium` (anywhere in the arguments, also beside a channel JID) to send the sticker as non-premium (`premium: 0`); the default is premium. Unknown arguments are refused with the usage text. Channels cannot receive documents, so `.msp` refuses inside a channel and instead takes a channel JID from a chat or group — `.msp <channel JID>` replying to the JSON posts the sticker into that channel (admin check first) and confirms in the chat. |

## Channels

Commands also run inside a WhatsApp channel (newsletter) when an admin posts
them there, but a channel is not a chat: `client.message.send` cannot post
into one, so every send into a channel goes through zapo's
`client.newsletter.send` instead (the Newsletters guide; same content union,
plaintext media upload to `/newsletter/*` paths, no quote/mentions/view-once
options — edits go through `client.newsletter.editMessage`). The routing
lives in `src/chatSend.js` (`sendToChat` / `replyToChat` /
`editChatMessage` decide from the target JID), and the router's reply helper
uses it, so plain text replies work in a channel for every command.

What works in a channel: `.menu` (as a plain text catalog — channels have no
list messages), `.gpp` (channel picture from newsletter metadata), `.as`
(one audio sticker post: the sound is uploaded plaintext to
`/newsletter/newsletter-ptt` by `src/newsletterMedia.js` — media_conn IQ via
`client.lowlevel.query`, then the same upload URL zapo itself builds — and
nested as `audioMessage` inside the sticker proto, the same shape chats
use), `.sp` (premium sticker post through the plaintext newsletter path; audio stickers refused, premium suppresses their audio in the client), `.snp` (non-premium sticker post through the plaintext newsletter path), `.lp` (Live Photo: motion photos work in channels, so the still posts
as an image and the motion video follows as a raw proto carrying the
MOTION_PHOTO association, uploaded plaintext to
`/newsletter/newsletter-video` with its upload handle as the stanza
`media_id`), `.ptv` (video note), `.tvn` (voice note), `.tt` (TikTok download by link), `.swhd` (a document
replied to in a chat can be posted as an uncompressed video into a channel
with `.swhd <channel JID>`; the official app itself has no document option
in channels), `.meta` / `.muse` (the ack
posts in the channel and the answer edits it via
`newsletter.editMessage`), and every text-reply command (`.agc`, `.bn`,
`.jc`, `.jgc`, `.lb`, `.museset`, `.re`, `.self`). `.swgc <group JID>`
typed in a channel still posts the status to that group and confirms in the
channel. Media replied to inside a channel is plaintext (no media key), and
zapo's `downloadToFile` requires a media key, so downloads go through
`downloadMediaToFile` in `src/newsletterMedia.js`: plaintext media is
fetched from its URL and checksum-verified, encrypted chat media still uses
zapo's download. The official channel composer offers gallery, camera,
poll, quiz, question and music — no documents — so `.export` refuses in a
channel (rich bot-forwarded code block messages do not render there), and `.ptv` video notes in a channel rest on the protocol path both
zapo and Baileys implement, not on the app UI, and still need a live test.
Access in a channel is per channel, not per person: a newsletter stanza
carries no author JID (zapo's incoming newsletter key and Baileys' decoder
both set the author to the channel JID itself; the only sender signal is
`is_sender` for the bot account's own posts), so an allowed person cannot
be recognized inside a channel. The owner runs `.allow` once in the channel
and from then on commands posted there run, like an allowed group; self
mode still blocks everyone but the owner, and owner-only commands still
only run on the owner's own posts.

What refuses cleanly in a channel instead of failing: `.export` (rich bot-forwarded code block messages do not
render in channels), `.vh` (rich bot-forwarded HTML messages do not
render in channels), `.tt`, `.sm` and `.cm` (channels have no option/carousel buttons),
`.svo` (view once is
a chat feature; no view-once option exists for newsletter sends and the
official app offers none in channels), and the group-only commands `.h`,
`.lgc`, `.qgc`, bare `.swgc`, which answer with their group-only message
posted in the channel.

## HTML messages

`.vh` sends the replied document's HTML as a bot-forwarded rich response
(`botForwardedMessage` wrapping a `richResponseMessage` whose
`unifiedResponse.data` is plain JSON bytes carrying one
`FOAHtmlPrimitiveDemoDONOTUSE` primitive with the file's markup as its
payload, plus the file name as the fallback text submessage). The shape was
compared across libraries instead of copied from one: Plogme's
`sendHtmlMessage`/`prepareHtmlMessage` builds exactly this envelope and
relays it with an identical type-14 edit replay, which is what stops
WhatsApp showing a "can't verify the security of this media" Download prompt
instead of the card; Zaileys' `htmlApp()` documents the same forwarded-bot
marking, the same identical-edit bypass, and the same Android-only
rendering. The alternate tabbed-sheet primitive
(`GenAIaeacdsnwHtmlPrimitive` inside embedded screens, Plogme's
`sendRichHtmlMessage`) was not used: `.vh` runs the page in the bubble
itself, not behind a tab. Some libraries base64-encode the unified JSON;
Plogme sends plain JSON bytes and its own decoder accepts both, so `.vh`
follows Plogme's inspectable source. The bot JID, forward origin, Bloks
rendering config and primitive type name are protocol constants taken from
that consensus; the type name is undocumented and a WhatsApp update can
break it at any time.

Limits, honestly: the card renders only on WhatsApp Android. iOS, WhatsApp
Web and Desktop do not render it and see the fallback file name instead.
Inside the card the page runs offline in a sandbox with no origin: no
network requests, no links or form submits, no local/session storage or
IndexedDB, and no scrolling — everything the page needs (CSS, JavaScript,
images as `data:` URIs) must be inside the one HTML file, and the page
cannot send anything back to the bot. The identical-edit replay can make a
stateful page reload, so a game or counter may reset. There is no size cap
in the bot: the file is sent as-is and a send failure is reported cleanly.
Rendering has not been live-tested from the build machine; it needs a
phone test.

## Group status

zapo has no typed builder for group statuses, so `.swgc` sends a raw proto
payload through `client.message.send`: the content is wrapped in
`groupStatusMessageV2` and the inner message carries
`contextInfo.isGroupStatus`. That is the shape other WhatsApp Web libraries
use to post a group status. Whether WhatsApp renders it as a group status on
every client still needs a live check in a real group.

Text statuses take three options, anywhere in the command:

- `--bg <color>` — background color, `#RRGGBB` or a name
  (`red, pink, purple, blue, teal, green, lime, yellow, orange, brown, grey, black, white`).
  Default teal.
- `--color <color>` — text color, same values. Default white.
- `--font <name>` — `system, text, script, bold, breeze, calistoga, exo, courier`.
  Default `system`.

Emoji can be typed straight into the text. `--customlist <name> <emoji>`
posts the status as a custom audience status (purple ring, list name and
emoji shown to viewers): the inner message carries
`contextInfo.statusAudienceMetadata` with `audienceType` CUSTOM_LIST (2),
`listName` and `listEmoji` (ContextInfo field 69 in the WAProto definition),
The stanza also carries one `meta` node with
`is_group_status="true"` through zapo's `customNodes` send option, the
marker Baileys, Plogme, Velowa and WA Web put on every group status
stanza; zapo never adds it, so the bot attaches it itself on the
customlist path. `status_setting="customlist"` must NOT go on a group
stanza: live-tested twice on 2026-12-12, alone and combined with
`is_group_status`, the server nacked both with error 479 (SMAX_INVALID).
In Plogme and Velowa `status_setting` (with `session_scope="status"`)
only ever rides a personal status to `status@broadcast`. The proto
metadata alone, without the `is_group_status` stanza marker, rendered a
plain green ring with no label. It works for text, media and layout
statuses.
The name is one word and the emoji exactly one emoji. Whether the purple
ring and label render on recipients' phones still needs a live check; the
status is still delivered to every group member either way.

Media statuses reuse the replied
(or captioned) media: the bot downloads it, re-uploads it with
`client.message.upload`, and builds the media proto from the upload
descriptor, keeping the original dimensions, duration, voice-note flag and
thumbnail. Video uploads are remuxed to faststart first (same pure-JS remux
as `.swhd`, no ffmpeg): the MP4 `moov` box is moved ahead of `mdat` with the
chunk offsets adjusted, so recipients' players can start. Audio statuses also
carry the `--bg` color. Only images, videos, voice notes and regular audio
work — documents and stickers do not.

Layouts (`--layout`) post the photos as one 1080x1920 collage status. The bot
keeps group photos it receives until the bot restarts (`src/layoutPhotos.js`). There is no time limit: a photo stays buffered until it is used in a layout or the bot restarts. Photos you send yourself
from the paired phone arrive as your own messages, so they are buffered too,
while the bot's own posted statuses are not. Send the photos first, then reply
to one of them with `.swgc --layout [--grid <1-6>] [caption]` (or type
`.swgc --layout` right after sending them). Replying to the album itself works
too — the bot takes the photos by the album parent id. Album photos arrive
wrapped in `associatedChildMessage`, which zapo 1.12.2 never unwraps, so the
bot unwraps that envelope itself (`src/message.js`) before buffering, quoting,
or downloading a photo; without the unwrap the buffer stayed empty, the album
reply was misread as a non-photo, and the download failed with no downloadable
media. Bare `grid <n>` is accepted as an alias for `--grid <n>`. Own photos from the
paired phone are buffered; posted group statuses are skipped, never buffered.
There is no proto field for the
layout choice — `AlbumMessage` only carries expected counts, and no other
status field carries a template — so the bot composes the collage itself with
ffmpeg (already needed for `.as`) and posts the result as a single image
status. Each photo is scaled to fill its cell, center-cropped like WhatsApp's
own composer does. The six layouts match the composer picker, left to right:

- `--grid 1` (default): 2x2 grid, 4 photos
- `--grid 2`: three horizontal strips, 3 photos
- `--grid 3`: one wide photo on top, two below, 3 photos
- `--grid 4`: two halves, top and bottom, 2 photos
- `--grid 5`: two on top, one wide in the middle, two below, 5 photos
- `--grid 6`: 3x2 grid, 6 photos

The photo count must match the chosen layout; the bot says how many photos
that layout needs when it gets too few. Music statuses are not supported: the
song has to come from Meta's licensed music catalog (`EmbeddedMusic` needs a
catalog song/media id), and the bot has no way to search that catalog or make
up a valid id.

## Audio stickers

zapo has no sound-sticker builder, so `.as` builds the message as a raw proto:
the sticker stays an animated WebP and the sound (Ogg/Opus) is uploaded on its
own, encrypted like a voice note, and attached as
`stickerMessage.audioMessage` (field 26 of the protocol), the same shape
WhatsApp itself uses for sound stickers. The WebP is uploaded with
`firstFrameLength` (parsed from the WebP bytes) so the crypto layer also
produces `firstFrameSidecar`, and the sticker is sent with `isAnimated: true`
and `stickerSentTs`.

The video is converted with ffmpeg, which must be installed on the phone
(`pkg install ffmpeg`); without it `.as` replies with the install command
instead of failing silently. The conversion keeps the aspect ratio: the video
is scaled to fit inside 512x512 and padded with transparency, never cropped
and never stretched. The audio is the first 5 seconds, as mono 48 kHz Opus at
64 kbps. WhatsApp's own editor keeps at most 5 seconds of the original audio
for stickers made from videos; the 10 second figure reported for sound stickers
applies to stickers made from static images, not videos. The visual loop is at
most 6 seconds at the source frame rate, and the encode quality is
binary-searched for the highest value that fits the 480 KB limit WhatsApp
needs for saving the sticker to favorites; the frame rate steps down by the
measured size ratio only if even quality 0 cannot fit, and the duration is
kept. Videos without an audio track are
rejected with an error. Live-tested by Bowo on 2026-12-07: the speaker icon
appeared and the sound played. Sound stickers are still rolling out per
account, so other recipients may not hear the sound until the feature reaches
them.

Photos work too, with the sound saved first: reply to a voice note or audio
file with `.as save` and the bot converts it to mono 48 kHz Opus, keeps the
first 10 seconds (stickers made from static images may carry up to about 10
seconds of audio), and holds it in a small per-sender note until the bot restarts. Then
reply to a photo with `.as` and the bot turns the photo into a static 512x512
WebP with transparent padding, binary-searching the highest encode quality
that fits the same 480 KB limit, attaches the saved sound, sends the sticker,
and deletes the saved audio. A new `.as save` replaces the old one, and the
note is deleted only when the sticker is sent. `.as` on a photo with no audio saved
replies asking to save first, and `.as` on audio without `save` replies
telling the sender to use `.as save`.

`.as` also makes a sound sticker from a photo plus saved audio, in two steps.
First, reply to a voice note or audio file with `.as save`: the bot downloads
it, converts it to mono 48 kHz Opus (the first 10 seconds, the limit for
stickers made from static images), and keeps it in a temporary per-sender
store until the bot restarts. Then reply to a photo with `.as`: the bot converts
the photo to a static 512x512 WebP with the same aspect-preserving transparent
padding, attaches the saved audio, and sends the sticker with
`isAnimated: false` and no first-frame fields. The saved audio is deleted
as soon as the sticker is sent, or replaced when a newer audio is saved. Using `.as` on a photo without
saved audio replies with a hint to save audio first.

## Muse bridge

`.muse` sends the question to a small queue API (a Cloudflare Worker with a D1
database) and keeps one WebSocket connection open to the same Worker. When the
answer is ready, the Worker pushes it to the bot over that socket — the bot
never polls and there is no timeout, so a complex question is answered whenever
it is ready. A watcher on Muse's side wakes up when a question is pending,
answers it, and posts the answer back. The answer usually takes minutes, not
seconds, because the watcher has to wake up and think first. Pending questions
are stored in the bot database, so a restart does not lose them: when the
socket reconnects, the bot checks each pending question once and delivers any
answer that arrived meanwhile. When the answer arrives, the bot edits the
"Question sent to Muse" message it already sent and replaces it with the
answer, so the chat does not pile up. If the edit fails — WhatsApp only
allows editing within 15 minutes of sending — the answer is sent as a new
message instead. If the socket drops after it had opened, the bot
reconnects right away. If a connect attempt itself fails to open, the bot does
not retry on a timer: it reconnects when the WhatsApp connection comes back
(which proves the network is up again) or when the next question is asked. The
bot needs Node.js 22 or newer for the built-in WebSocket client.

Setup is one owner-only command, run once:

```sh
.museset <url> <key>
```

The URL is the Worker address and the key is the bridge key. The URL may be
pasted with or without `https://` and with a trailing slash; it is stored as
just the origin. The key is checked for real before anything is saved: the bot
calls the bridge with the key, and only saves it when the bridge accepts it.
A wrong key or an unreachable URL is rejected and nothing is stored. Both are
stored in the bot database (`data/bot.sqlite`) and are never shown back in
chat. If the bridge is not configured, `.muse` tells the sender to ask the
owner to run `.museset`.

The bridge requests send a browser User-Agent header, because Cloudflare
blocks some non-browser User-Agents on the Worker address.

## Access rule

The owner may always run commands, including `.self` and `.allow`. `.self` and
`.allow` are owner-only: only the owner can grant access, otherwise anyone could
allow themselves and the gate would be meaningless.

If self mode is on, only the owner's number may run commands. If self mode is off,
a sender may run commands if the sender is in the allow list, or the chat is a group
in the allow list. In a group either condition is enough: an allowed group lets all
its members use the bot, and an allowed person may use the bot in any group even
when the group itself is not allowed. The default is self mode off with an empty
allow list, which is effectively owner-only until `.allow` grants others.

The bot processes commands sent by the owner from his own phone, and never replies
to its own output.

## Database

SQLite, two files under `data/`:

- `data/auth.sqlite` — WhatsApp auth and session credentials, managed by zapo-js.
- `data/bot.sqlite` — the bot's own settings only: the Firefox previous version
  number (exactly one row), the login number, the self mode status, the allow
  list, the bridge URL and key, and pending Muse questions (id, chat, question).
  No chats, no message history, no logs are stored.

WhatsApp history sync is disabled (`history: { enabled: false }`) and the store keeps
no messages, threads, or contacts, so no chat data is ever stored.

Crash safety: WAL mode, `synchronous = FULL`, explicit transactions for every
write, and an integrity check on startup. A kill mid-write rolls back the
incomplete transaction instead of corrupting the database. There is no timeout:
every database operation goes through a single queue, one at a time, so a write
never fails because another operation holds the database.

## Firefox version

The bot pairs as Firefox on PC. On startup it uses the Firefox version stored in
the database, if any, and refreshes it in the background from
`https://product-details.mozilla.org/1.0/firefox_versions.json`. The refresh never
blocks startup: if the web does not respond, the bot just keeps running on the
stored version, and the refresh is retried on the next startup. There is no
timeout and no strict version pattern — any non-empty version string from the
response is accepted, so a future change in Mozilla's version format cannot break
the check. If there is no stored version and the web does not respond, the version
is reported as unknown and startup still succeeds.

Limitation: zapo-js 1.12.2 has no option to send a browser version to WhatsApp. The
fetched Firefox version is stored and logged, and the client uses the Firefox
fingerprint (`deviceBrowser: 'firefox'`), but the version number itself is not
transmitted. The version is not put into the OS version or the WhatsApp Web version
fields, because those must stay truthful.

## Notes

- Sender JIDs may arrive as a phone JID (`@s.whatsapp.net`) or a linked-identity
  JID (`@lid`) depending on the path: WhatsApp is migrating group identities to
  LID, so in a group the sender usually arrives as a LID while the allow list
  stores the phone number. The bot checks both the sender's JID and the alternate
  form the server shares (`participantAlt` in groups, `remoteJidAlt` in private
  chats), so a person allowed by phone number is recognized in a LID group too.
  When the server shares no alternate form, the allow entry must match the form
  the sender arrives in. The owner check covers both forms as well.
- `.swhd` sends the video back as a video message (`type: 'video'`) with the
  mimetype taken from the file-type library detection only. The original bytes
  are uploaded as-is with no re-encode and no resolution compression. If the
  library says the document is not a video, it is rejected.
- `.swhd` remuxes the video to faststart before sending (pure JS, no ffmpeg):
  the MP4 `moov` box is moved ahead of `mdat` and the `stco`/`co64` chunk
  offsets inside `moov` are shifted by the moov size, so the media bytes stay
  identical and the total size is unchanged. Without this, videos with `moov`
  at the end (common for TikTok/CapCut exports) get a streaming sidecar from
  zapo and many recipients' players never start. Files that are already
  faststart, fragmented, or have no `moov` are sent unchanged, and any remux
  failure falls back to sending the original file.
- No media processor is wired: `.swhd` passes an explicit mimetype detected with
  the file-type library (magic bytes) and sends as a video, so no ffmpeg or
  thumbnail work is needed per send. The video uploads as-is; a processor would
  only add a thumbnail and dimensions, it does not re-encode the video.
- Ctrl+C shuts the bot down cleanly: it calls `disconnect()` (never `logout()`,
  so the session stays paired) and the socket close logs are muted, so no
  socket error lines appear. A second Ctrl+C forces an immediate exit.
  Ctrl+Z is ignored, the bot keeps running.
- Post-quantum Noise is on (`noisePq: 'enable'` in `src/client.js`): the
  Noise handshake tries ML-KEM-512 first and falls back to classic Noise when
  the server refuses it, then retries post-quantum on the next connect. It
  needs Node >= 24.7 (the phone runs 26.14.0). WhatsApp Web itself never uses
  post-quantum Noise, so a companion with this set is distinguishable from the
  web client and zapo logs a warning once. The 1:1 Signal post-quantum
  sessions (PQXDH) need no option: they start automatically once WhatsApp
  sets the `pq_keys_upload` and `pq_1on1_message_enabled` AB props, because
  the store (1.4.0) already persists the Kyber pre-keys.

## Repository sync

This repository mirrors `zapo-bot.zip` on Google Drive. A GitHub Actions
workflow (`.github/workflows/sync-from-drive.yml`) runs every hour, and it can
also be started by hand from the Actions tab. It downloads the zip, copies the
files into the repository, and commits when something changed. It never runs
code from the zip.

Runtime data and credential-bearing files stay out of the repository: `data/`,
session files, `.env` files, logs, and `node_modules/` are dropped during the
sync. `README.md`, `.gitignore`, and `.github/` belong to the repository, so
the sync does not overwrite them. If the download is not a valid zip, or the
secret scan finds a credential pattern, the workflow stops without committing.

To publish an update, replace the contents of `zapo-bot.zip` on Drive in place
so the file keeps the same ID. The next hourly run picks the new version up.
