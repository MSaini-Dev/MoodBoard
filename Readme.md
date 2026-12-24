# Moodboard

A private, single-user workspace with an unbounded canvas per space. Give each space a name and description. Add and arrange nodes anywhere, then connect them through their handles or right-click menus.

See [START.md](START.md) for first-time setup and the Supabase project checklist. On Windows the default launcher saves boards locally. Follow [selective sync and Google Drive setup](DRIVE-SETUP.md) to download existing spaces or upload selected changes.

- **Frontend** uses Vite, React, TypeScript, Tailwind, the official ShadCN registry components, and React Flow. The production frontend serves the built app and proxies `/api` to the backend.
- **Backend** is a standalone Node.js server. With Supabase configured, it uses Postgres for boards and sessions and a private Storage bucket for attachments. Local mode uses SQLite and the `DATA_DIR` directory.

The application supports standalone tasks, task subcategories, list items, photos, videos, PDFs, colors, apps with manual status tracking, key-value pairs, Markdown, JavaScript, Python, Python notebooks (`.ipynb`), and arbitrary attachments. Image, video, and PDF previews depend on the file format and browser. Files are limited to 100 MB each by default. Increase `MAX_UPLOAD_MB` on the backend if needed and account for your host’s request limits.

JavaScript and Python run in a browser worker inside an isolated sandbox. Python includes the standard library, and notebooks run their code cells in order with shared Python state. Code is shown in its node editor. Jupyter kernels, third-party Python packages, and other runtimes require a separate integration.

## Local development

Use Node.js 24 or newer. On Windows, run `start.bat` to start both servers and set your password in the browser, or `start.bat local` for a separate SQLite workspace. For manual startup with an environment password override, run these commands from the repository root in the first terminal:

```powershell
cd backend
Copy-Item .env.example .env
npm run hash-password
```

Paste the printed value into `MOODBOARD_PASSWORD_HASH` in `backend/.env`, then run `npm start`.

In a second terminal, from the repository root:

```powershell
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173` and enter the password you chose. The backend runs on port 4000. To run the production frontend locally, use `npm run build` followed by `npm start` in `frontend` and open `http://localhost:3000`.

## Self-host the frontend and deploy the backend to Railway

1. Push this repository to your Git host and connect it to a Railway service. Set **Root Directory** to `/backend`. Railway builds that directory’s Dockerfile.
2. Set `COOKIE_SECURE=true`. For Supabase, set `MOODBOARD_STORAGE=supabase` and the project variables in [START.md](START.md#3-collect-the-backend-settings). Complete browser setup via `start.bat` against that database and leave `MOODBOARD_PASSWORD_HASH` empty to share the same password. For a standalone SQLite deployment, set the generated hash and mount a Railway volume at `/data`. The backend reads Railway’s `PORT` and exposes `/api/health` for the deployment health check.
3. Generate the Railway service’s HTTPS domain. On your own host, build the frontend image and pass the Railway origin in `BACKEND_URL`:

```bash
docker build -t moodboard-frontend ./frontend
docker run -d --name moodboard-frontend --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -e BACKEND_URL=https://your-backend.up.railway.app \
  moodboard-frontend
```

4. Point your host’s HTTPS reverse proxy at `127.0.0.1:3000` and open the frontend domain. The browser talks to that domain for both the UI and API.

You can reverse the placement. Use `/frontend` as the Railway root directory, set `BACKEND_URL` to your self-hosted backend’s reachable HTTPS origin, and use `/health` on the Railway frontend. Persist `DATA_DIR` on the self-hosted backend and enable secure cookies there. To self-host both, set the generated hash in a root `.env`, run `docker compose up --build -d`, and put an HTTPS reverse proxy in front of port 3000. For localhost Compose testing, add `COOKIE_SECURE=false` to the root `.env`.

The backend compares the submitted password with the server-side scrypt hash and issues an expiring, HttpOnly session cookie. Keep the hash in backend environment variables and expose the app over HTTPS. Replacing the hash invalidates existing sessions on the next backend start. Back up the backend volume in SQLite mode. In Supabase mode, keep backups of both Postgres data and Storage objects.

References [ShadCN Vite setup](https://ui.shadcn.com/docs/installation/vite), [Railway Dockerfiles](https://docs.railway.com/builds/dockerfiles), [Railway volume permissions](https://docs.railway.com/volumes), [Railway health checks](https://docs.railway.com/deployments/healthchecks), [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
