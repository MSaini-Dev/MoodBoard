# Google Drive and selective sync on Windows

Use the regular `start.bat` launcher with [Supabase configured](START.md). Supabase stores the synced board, including notes, names and file references. Google Drive is optional for new attachments. You can use **Supabase Storage** instead.

## Connect Google once

1. Sign in to [Google Cloud Console](https://console.cloud.google.com/) with your own account. Create or select a project. Enable the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
2. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). If prompted, choose **Get started**, enter **Moodboard**, your support email and contact email. For a personal Gmail account choose **External**.
3. In **Audience → Test users**, add the Gmail address that will own your files. In **Data Access → Add or remove scopes**, select only `https://www.googleapis.com/auth/drive.file`. This lets Moodboard use files it creates or that you authorize individually. [Google scope guide](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
4. Go to [Clients → Create client](https://console.cloud.google.com/auth/clients). Choose **Desktop app**, name it **Moodboard Windows**, and download the JSON when offered. Save it as `backend\data\google-client.json` next to the app data. Enable filename extensions in Explorer to avoid a double `.json` extension. [Desktop OAuth guide](https://developers.google.com/identity/protocols/oauth2/native-app)
5. Double-click [connect-drive.bat](connect-drive.bat). Choose the same Google account and allow access. Check the terminal for **Google Drive connected**. You can close it afterwards. Connecting alone uploads nothing.
6. Run [start.bat](start.bat). Open **⋯ → Sync settings → Manual** on a test space. Leave **New attachments** on **Google Drive**, add a small image, then click **Sync now**. Check for a **Moodboard** folder in Drive. To verify a download use another device with the same OAuth client and Google account.

Never share your Google password, client JSON, callback URL, or tokens in chat or Git. Windows protects the local refresh token in `backend\data\drive-token.dat` for your signed-in Windows account. On another PC use the same client JSON and sign in there. For an external app in Testing, Drive authorization generally expires after seven days. Run the connector again if necessary. [Google refresh token rules](https://developers.google.com/identity/protocols/oauth2#expiration)

## Choose what leaves this PC

- Existing Supabase spaces appear under **Sync spaces → Cloud spaces**. Download only the ones you want. Downloads include attachments and start in **Manual** mode. Existing cloud content, including key-value nodes, is included.
- New spaces start **Local only**. In **⋯ → Sync settings** choose **Manual** to enable **Sync now**. Review **Included node types** and the pending changes first. Key-value pairs start unchecked for new spaces. Uploaded board data and JSON exports may contain sensitive plain text. Keep passwords in a password manager.
- **Sync spaces** lets you check several enabled spaces and choose **Sync selected**. Sync sends local edits and fetches cloud edits. Unchecked types and their connections stay separate. Previously uploaded data remains in the cloud. Changing the attachment provider affects new uploads only.
- **Automatic** is optional. It syncs pending edits after about eight quiet seconds while the workspace is open and the sync dialog is closed. Use **Sync now** to pull remote-only edits. If an error pauses automatic sync, retry manually.
- Different edits can merge. If the same field changed twice, choose your version, the cloud version or **Keep both**. Keep both makes a separate local copy first. If the cloud copy disappeared, sync stops to protect your local work.
- **Local only** stops further transfers. Deleting a space in the sidebar deletes the local copy and any unsynced changes. **Remove cloud copy** separately requires typing the name and an unchanged cloud version. Drive originals stay in Drive. Do not delete or replace files in Drive while a board references them.

## Storage and deployment

The Windows launcher uses `backend\data\device\<Supabase hostname>\` by default. Stop both servers and back up this entire directory, including `files`. The JSON export excludes file bytes. The local database and attachments are not encrypted by the app. The first launch needs network access for installation and the existing workspace password hash unless a hash is configured locally. Subsequent local edits can be made offline.

The standalone hosted backend still edits Supabase directly. For that backend to read Drive files it needs the same OAuth client and authorized account via backend-only secret variables `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` and `GOOGLE_DRIVE_REFRESH_TOKEN`. The Windows token file is machine-bound and cannot be used as the Railway token. The connector only sets up Windows. Until hosted credentials are configured, use Supabase Storage for attachments needed on the hosted site.
