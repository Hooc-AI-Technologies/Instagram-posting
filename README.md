# InstaFlow — Multi-Project Automatic Instagram Poster

Structured for **separate frontend & backend deployment**:
- `ig-posting-backend/` — FastAPI + Dual Crons (AI 5-copy generator & IG Auto-Publisher) + Encrypted Vault
- `ig-posting-frontend/` — React + Vite + Tailwind Firebase-style Admin Approval Panel

---

## Local Development

### 1. Start `ig-posting-backend`
```powershell
cd ig-posting-backend
python -m venv .venv
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### 2. Start `ig-posting-frontend`
```powershell
cd ig-posting-frontend
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

---

## Separate Deployment (e.g. `ig-posting-backend` on AWS + Frontend anywhere)

### Deploy `ig-posting-backend` on AWS (EC2 / Lightsail / ECS)
Because `ig-posting-backend` runs **Cron 1** (AI generation), **Cron 2** (Instagram posting), SQLite, and media storage, deploy it as a persistent container or systemd service on AWS with a persistent volume mounted at `/app/data`:

```bash
cd ig-posting-backend
docker build -t ig-posting-backend .
docker run -d --name ig-posting-backend \
  -p 8000:8000 \
  -v $(pwd)/data:/app/data \
  -e CORS_ORIGINS="https://your-frontend-domain.com" \
  ig-posting-backend
```

> **Note:** Keep `ig-posting-backend` running as **1 instance** so the dual cron jobs don't run twice in parallel, and persist `/app/data` so your SQLite DB, `.secret_key`, IG session cookies, and generated images survive restarts.

### Deploy `ig-posting-frontend` (Vercel / Netlify / AWS S3 + CloudFront)
Set `VITE_API_BASE_URL` to your AWS backend URL (e.g. `https://api.yourdomain.com` or `http://<aws-ip>:8000`), then build:

```bash
cd ig-posting-frontend
VITE_API_BASE_URL=https://api.yourdomain.com npm run build
```
Deploy the `dist/` folder to any static host.
