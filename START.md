# Start Moodboard

Double-click [start.bat](start.bat) on Windows. It installs missing packages, builds the frontend, starts both servers, and opens [http://127.0.0.1:3000](http://127.0.0.1:3000). After the build, keep both **Moodboard Backend** and **Moodboard Frontend** windows open to see their logs. Close either window or press Ctrl+C to stop both servers. Double-clicking again while running reopens the board without starting duplicate servers.

The first time you run the launcher, choose a workspace password of at least 12 characters and confirm it in the browser tab that opens automatically. Only that tab gets the setup link. If you close it before saving, restart the launcher. Each new browser signs in with the password alone. Use **Sign out** to end the session.

The backend saves a scrypt hash in the selected database. For Railway, use the same Supabase database and leave `MOODBOARD_PASSWORD_HASH` empty to share this password. An explicit backend hash overrides the database password for that instance. A deployed backend with no configured password stays locked until you complete setup locally against the same database.

## 1. Create the Supabase project

- [ ] In the form you have open, keep the project name **MoodBoard**.
- [ ] Save the strong **Database password** in your password manager. You will use it in the Postgres connection string. Your Moodboard sign-in password is set separately.
- [ ] Keep **Region** on **Auto**, or choose a region near your Railway backend if you already know its region.
- [ ] Under **Data access**, turn off **Enable Data API** for the planned direct Postgres connection. Turn off **Grant API access to new tables automatically** if the option remains visible. Leave **Enable RLS on new tables automatically** on if available. [Supabase Data API settings](https://supabase.com/docs/guides/api/securing-your-api)
- [ ] Click **Create new project** and wait for the project dashboard.

## 2. Create a private bucket

- [ ] In the project, open **Storage → New bucket**.
- [ ] Name the bucket `moodboard-files` and leave **Public bucket** off.
- [ ] Leave file type restrictions empty so the app can accept arbitrary attachments. The Supabase Free plan limits each upload to 50 MB. The cloud integration should enforce the configured bucket limit. [Private buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals) · [Upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits)

## 3. Collect the backend settings

| Variable | Where to get it |
| --- | --- |
| `SUPABASE_URL` | **Connect** → project URL, such as `https://<project-ref>.supabase.co`. |
| `SUPABASE_DATABASE_URL` | **Connect → Session pooler**. Copy the Postgres URI, replace its password placeholder with the database password, and percent-encode special characters in the password. The session pooler supports IPv4 and suits the long-running backend. [Database connection options](https://supabase.com/docs/guides/database/connecting-to-postgres) |
| `SUPABASE_MOODBOARD_API` | **Project Settings → API Keys → Secret key**. Use the project’s `sb_secret_…` key for private Storage access. Reuse your existing value if it is a secret key from this same project. [Project API keys](https://supabase.com/docs/guides/getting-started/api-keys) |
| `SUPABASE_STORAGE_BUCKET` | Set this to `moodboard-files`. |

If you copied `SUPABASE_MOODBOARD_API` from your account’s **Access Tokens** page, it is a Management API token. Get the project secret key from **Project Settings → API Keys** for the app. A key beginning with `sb_publishable_` is for client access. [Personal access tokens](https://supabase.com/docs/guides/platform/personal-access-tokens) · [Project API keys](https://supabase.com/docs/guides/getting-started/api-keys)

Save these values and `MOODBOARD_STORAGE=supabase` in `backend/.env`. The launcher also reads the repository-root `.env`, with `backend/.env` taking precedence. For Railway, set the same variables in the **backend** service. Keep the database URI and project secret out of the frontend, Git, and chat. The backend uses the bundled Supabase root certificate for hosted Postgres. Set `SUPABASE_DATABASE_CA_FILE` if your deployment requires a different trusted CA. [Postgres SSL settings](https://supabase.com/docs/guides/database/connecting-to-postgres#connecting-with-ssl)

The frontend Supabase block reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from `frontend/.env.local`. These configure the browser client. Moodboard sign-in, board data, and private file access use the backend. [Supabase React setup](https://supabase.com/docs/guides/getting-started/quickstarts/reactjs)

## 4. Restore existing boards and files

With Supabase configured, double-click **start.bat**, sign in, then open **Sync spaces → Cloud spaces → Download**. The first local view can be empty until you choose which cloud spaces to download. Your previous boards stay in Supabase.

New spaces save locally by default. Open **⋯ → Sync settings** to choose manual or automatic sync and attachment storage. See [Google Drive and selective sync](DRIVE-SETUP.md). There is no automatic bulk upload of local boards. The separate legacy `start.bat local` workspace still opens its original SQLite database without cloud controls.

For manual startup and separate hosting, see the [deployment steps](Readme.md#self-host-the-frontend-and-deploy-the-backend-to-railway).


## Nodes and task connections

Each photo, video, PDF, file, color, list item, project and key-value pair has its own card. On the first backend start after this update, existing collections split automatically in a transaction. The first item keeps the original card's position and whole-card connections. Other cards appear nearby. Links to individual entries follow their items. Files stay in storage and keep their IDs.

Refresh any open tabs after updating. Drag from the right dot of one card to the left dot of another. Select a card to highlight its direct connections. Update project status from the App card and check off tasks on the canvas.


Click a Color node to choose a color. Drag it to move, or use Ctrl/Cmd-click for multi-selection. Right-click for details and editing.

A To-do can hold several tasks. Use **Add task** on the card or edit the full list in **Edit node**. Drag from a task's right dot to another node's left dot or to a task in another To-do. Use the bottom dots to connect the entire To-do. Removing a task removes its links. Existing separate To-dos stay separate.
