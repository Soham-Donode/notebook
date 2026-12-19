# Google Drive synchronization

Notebook keeps its working library in Documents/Notebook. Drive sync is optional and takes place on desktop. You can continue using Notebook offline without connecting an account.

## Configure a build

1. In Google Cloud Console, create or select a project and enable the **Google Drive API**.
2. Configure the OAuth audience and consent screen. If the application is in Testing, add each Google account as a test user. Choose **Desktop app** when creating the OAuth client.
3. Copy `.env.example` to `.env` at the repository root. Supply `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET` from that desktop client. Use the same OAuth project and client for both installations. Notebook does not use a web-client redirect registration.
4. Run `npm ci` and `npm run tauri dev`, or build an installer with `npm run build:current`. On Linux, use a desktop session with an unlocked Secret Service provider.
5. For release builds, put those two values in the corresponding GitHub Actions secrets. The installer job supplies them to Cargo. Builds without values retain the local-only workflow.

Desktop clients are public OAuth clients. The desktop client secret in the binary is not confidential. Never use a server OAuth client or commit credential downloads. A public distribution should configure the OAuth publishing and verification requirements for its audience. [Google desktop OAuth setup](https://developers.google.com/identity/protocols/oauth2/native-app)

In Notebook, open **Settings → Cloud Sync → Connect Google Drive**. Finish consent in your system browser, then review the local and cloud notebook counts and choose **Begin synchronization**. If Google does not return a refresh token, use **Authorize offline access**. On builds that are already connected, use **Disconnect** before switching accounts and review the new account's preview before importing or uploading.

## Storage and privacy

- The request uses only `https://www.googleapis.com/auth/drive.file`. The app identifies the connected account by its Drive permission ID. A random loopback redirect, OAuth state, and PKCE protect authorization. Refresh tokens live in the system credential store and access tokens stay in native memory.
- Notebook discovers a visible **Notebook** folder through a private Drive app property (`notebookSync: v2`). Any earlier `v1` folder with flat `revision-*`/`asset-*` files is left untouched. Inside `Notebook/`, Drive mirrors the local folder structure directly:
  - `workspace.json` stores workspace folders and tags.
  - Each notebook gets its own subfolder (`<folder>/`) containing its canonical `notebook.json`, `images/`, and `audio/` subfolders with original asset filenames and MIME types (`image/jpeg`, `application/json`, `audio/mp4`, `audio/webm`).
  - Sync metadata (`rev`, `parent`, `checksum`, `device`, `ts`, `deleted`) lives in Drive `appProperties` so there are no extra envelope files or hidden folders. Drive file IDs are reserved in SQLite before upload so retries are idempotent. [Drive files and upload IDs](https://developers.google.com/workspace/drive/api/guides/create-file)
- Workspace folders and tags have their own revision history. Notebook metadata keeps stable IDs, references, favorites, trash state, rich text and canvas geometry. Sync excludes window and editor layout, viewport and page position, local directories, cached data, AI conversations and API keys.
- Files are stored under the Google account's normal Drive protections. Notebook does not add client-side encryption. Disconnect removes the local credentials and leaves local and cloud content in place. To revoke the OAuth grant for all installations of this client, use the Google account's connected apps settings.

## Reconciliation and recovery

- Local writes complete before sync records them. Startup also scans the committed library. SQLite in app-local data stores device identity, account-specific file IDs, queued operations, retry state, revisions, conflicts and change tokens. Tokens advance together with a durable Drive file index. The first listing starts from a token captured before enumeration and replays any changes made during it. [Drive Changes API](https://developers.google.com/workspace/drive/api/guides/manage-changes)
- Uploads reuse content already in Drive. Downloaded assets are staged and verified before applying their notebook. Notebook temporarily blocks editing during the local commit and compares the current local checksum to the staged base. Atomic metadata writes make the notebook visible after its attachments are ready.
- When versions diverge, review the revisions under **Manage conflicts**. **Keep local** publishes the local version as the child of the conflicting revisions. **Keep cloud** applies the selected cloud revision. **Keep both** imports the selected cloud version with new IDs and resolves the original to the local version. **Review later** leaves the conflict open. Historical versions remain in Drive.
- Trash and restoration are metadata changes. Permanent deletion publishes an explicit tombstone. A missing local directory by itself is not considered evidence of a deletion. Applies of a cloud tombstone keep the previous directory under a hidden `.notebook-sync-recovery-*` folder in Documents/Notebook.
- If the managed root or one of its files becomes unavailable, sync stops. Restore it from Google Drive Trash and use **Sync now**. Avoid renaming the app properties, editing revision files or replacing them with identically named files. Make a local .notebook archive before manual recovery. If Drive access cannot be restored, disconnect and continue locally.

## Manual two-device test

Use fresh test profiles or separate OS accounts and disposable notebooks.

1. Start with a local library on A and an empty library on B. Include a linked note, an A4 section, a PDF with a text layer, an audio recording, and a folder or tag. Connect A and approve upload. Connect B to the same account and OAuth client and approve download.
2. Rename and move a notebook, then edit a text note on B. Check that A sees the same IDs and that Drive creates a metadata revision without uploading the PDF again.
3. Edit the same notebook on both devices while offline. Reconnect both and check that the conflict lists the branches. Use **Keep both** and confirm that both notebooks open and their internal links resolve.
4. Restart A after making an offline edit. Reconnect and confirm delivery. Pan and zoom repeatedly and confirm the canvas movements stay local.
5. Trash and restore a notebook from opposite devices. Repeat with permanent deletion and verify that it stays deleted. When one device edits during deletion, review the conflict.
6. Disconnect B and confirm that A can still sync and the B library remains available. Connect B to a different test account and verify that nothing uploads before approval.
7. In a disposable test account, move the managed folder to Drive Trash and verify that sync stops without changing the local library. Restore it and retry.

## Current limits

- Live Google consent, quota behavior and transfer recovery require a configured desktop build and a real test account. The automated tests use a fake Drive provider and synthetic data.
- Large uploads use Drive's resumable protocol in bounded chunks. After the process exits or a request fails, the next attempt can restart the upload under the originally reserved file ID. No duplicate completed file is created.
- Notebook currently limits a sync revision to 24 MiB and a single attachment to 64 MiB. History and referenced assets are retained. There is no cloud history compaction yet.
- If two installations create a root simultaneously, Notebook may find two managed folders. Sync pauses when it detects this. Make archives of both local libraries before resolving the duplicate in Drive.
- When two devices modify folders and tags concurrently, the workspace organization has a separate conflict. Choose which organization to keep. The individual notebook revisions remain available.
- Sync runs while the desktop application is open. Retrying from Settings may be needed after a pause, repeated failures, or restored Drive access.
