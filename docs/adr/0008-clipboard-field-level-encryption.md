---
status: accepted
pairs-with: ADR-0006
---

# Clipboard content is encrypted per-field, not with an encrypted database

Clipboard content is encrypted in the content column only, using a key protected
by Windows DPAPI. The database file itself is ordinary SQLite: timestamps, source
application names and content lengths remain in plaintext. We did not use
SQLCipher.

The reason is dependency posture, not cryptography. SQLCipher would encrypt
metadata and the WAL too, which is genuinely better, but it is a native
dependency to build, ship and keep current, and it needs a licensing review
against a question that is still open — whether Takyon ships open source or
proprietary. Field-level encryption needs no new native dependency and can be
upgraded to SQLCipher later without changing the threat model's conclusion.

## Consequences

- The metadata leak is real and accepted: an attacker with the file learns *that*
  you copied 31 characters from Bitwarden at 14:32, but not what they were.
- **Deletion is not automatic.** SQLite does not zero freed pages, so a
  `DELETE` leaves recoverable ciphertext, and WAL mode keeps content in the
  sidecar until checkpointed. Retention sweeps must run with
  `PRAGMA secure_delete = ON` and follow with `PRAGMA wal_checkpoint(TRUNCATE)`.
  "The row is deleted" and "the secret is gone" are different claims, and this
  feature needs the second one.
- A future reader reaching for SQLCipher should know it was considered and
  deferred, not overlooked.

## Amendment (v0.14): image clips

The accepted metadata leak now includes the presence, dimensions, byte length,
source and time of image clips. An attacker with the database and blob directory
can see that you copied 31 characters from Bitwarden at 14:32 **and every
screenshot you took is in there**, even though the pixels remain encrypted.
Screenshots can contain a 2FA code, a bank page or a photographed passport, so
this raises the value of the stolen files without changing the encryption rule.

On Windows, the full PNG is stored as a nonce followed by AES-256-GCM ciphertext
in a separate blob file; the thumbnail stays encrypted in the row. Windows'
`ExcludeClipboardContentFromMonitorProcessing` marker and macOS's
`org.nspasteboard.ConcealedType` marker apply to image clips as they do to text.
The macOS image capture path remains unbuilt. The `takyon-clip` webview scheme
decrypts an image per request and sends `Cache-Control: no-store` so WebView2
does not cache the screenshot on disk.

Deleting an image clip overwrites its blob with zeros, syncs it, then unlinks it.
Overwrite on an SSD or other flash storage cannot guarantee physical erasure of
old blocks; the file's bytes were encrypted before they reached storage.

## Amendment (v0.13.x): a keyed digest per row

Each row now also stores `digest`: HMAC-SHA256 over the clip's kind, a NUL
byte, and its full content (the text, or the full PNG for an image). The
per-clip MAC key is itself derived as HMAC-SHA256 of the clip key over the
fixed label `com.v3sper.takyon/clip.digest/v1`. The clip key therefore serves
as an HMAC key exactly once, for that derivation, and never as the key of the
per-clip MAC, and the digest needs no key of its own to store or rotate.

The digest exists so that copying something already in history moves that row
to the top instead of adding a second one. Before this, only the newest row was
compared. Paste-back writes to the system clipboard and the watcher records that
write, so pasting A, copying B, then pasting A again left two A rows. Per-row
nonces mean SQL cannot compare ciphertext, and decrypting a window of recent rows
on every copy would miss older repeats and cost more as history grew.

What the column adds to the accepted leak is equality. Within one copy of the
database it reveals little: repeats are merged on insert, and `recover` merges
any left over from before the column existed, so no two live rows share a
digest. Because the digest is keyed, someone holding the file but not the key
cannot test a guess against it, so a short PIN cannot be brute-forced from its
digest. Someone holding the key can already decrypt the content.

**Across copies it does link.** The digest of a value never changes while the
clip key does not, so two snapshots of `clips.db` taken at different times (a
backup, a later copy of the file, or an older page still held in the WAL) show
when the same content appears in both. That holds even after the value was
deleted and copied again, since the new row has fresh ciphertext but the same
digest. Someone who already knows the value behind a row in one snapshot can
therefore pick out that value in another, without the key. This is a different
attack from guessing a value, which the key still prevents, and it is accepted
for the same reason as the rest of the metadata leak: it needs the file, and it
never yields content the attacker did not already have.

Merging keeps the newest copy that still decrypts and hashes to its digest; for
an image, its row thumbnail must decrypt too. If the newest copy is damaged, an
older readable copy is kept instead and takes the newest copy's timestamp and
order. If no copy is readable, the group is left untouched. Another row is
deleted only if it is unreadable or its decrypted content really hashes to the
same digest. A readable row whose stored digest is wrong is re-digested and
kept. Deletion goes through the normal `purge` path, so `secure_delete`, the WAL
checkpoint and blob shredding all apply. A failed `DELETE` shreds nothing, and
a blob file is shredded only once no surviving row names it. A repeat keeps the row's id and its original source application. The
id is stable because open history and image URLs hold it. The source is kept
because paste-back writes with no clipboard owner, so its re-capture names
whichever window was in front.
