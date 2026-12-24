# AWS Docker Deployment Guide (Backend Only)

This guide covers deploying `ig-posting-backend` with Docker on AWS.

> **Important Architecture Notes:**
> - **Run 1 container instance only:** The backend runs in-process APScheduler cron jobs (`CRON_GENERATOR_MINUTES` and `CRON_PUBLISHER_MINUTES`). Running multiple replicas will trigger duplicate AI generation and Instagram publishing jobs.
> - **Persist `/app/data`:** Generated/uploaded media (`/app/data/media`), Instagram session cookies (`/app/data/sessions`), and fallback secret keys are stored in `/app/data`.
> - **MongoDB Atlas Network Access:** Ensure your AWS EC2/ECS/NAT public IP is allowed in MongoDB Atlas Network Access.

---

## 1. Prepare Environment Variables

Copy `.env.example` to `.env` inside `ig-posting-backend/`:

```bash
cp .env.example .env
```

Set at minimum:
- `MONGODB_URI` & `MONGODB_DB`
- `APP_ENCRYPTION_KEY` — generate a persistent Fernet key:
  ```bash
  python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
  ```
- `CORS_ORIGINS` — your deployed frontend URL(s), comma-separated (e.g. `https://app.yourdomain.com`)

---

## 2. Option A: Deploy on AWS EC2 / Lightsail (Docker Compose)

1. Launch an Ubuntu EC2 instance (e.g., `t3.small` or `t3.medium`) and open inbound TCP port `8000` (or `80`/`443` if using a reverse proxy like Nginx/Caddy) in the Security Group.
2. Install Docker & Docker Compose plugin on the instance:
   ```bash
   sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2
   sudo usermod -aG docker $USER
   ```
   *(Log out and back in for group changes to apply.)*
3. Copy `ig-posting-backend/` to the instance, create `.env`, and start the container:
   ```bash
   cd ig-posting-backend
   docker compose up -d --build
   ```
4. Verify the backend is healthy:
   ```bash
   curl http://localhost:8000/api/health
   docker compose logs -f backend
   ```

---

## 3. Option B: Deploy on AWS ECR + ECS (Fargate)

1. **Build and push image to Amazon ECR:**
   ```bash
   aws ecr create-repository --repository-name ig-posting-backend --region <aws-region>
   aws ecr get-login-password --region <aws-region> | docker login --username AWS --password-stdin <account-id>.dkr.ecr.<aws-region>.amazonaws.com

   cd ig-posting-backend
   docker build -t ig-posting-backend .
   docker tag ig-posting-backend:latest <account-id>.dkr.ecr.<aws-region>.amazonaws.com/ig-posting-backend:latest
   docker push <account-id>.dkr.ecr.<aws-region>.amazonaws.com/ig-posting-backend:latest
   ```
2. **ECS Task Definition settings:**
   - **Port mapping:** `8000` (TCP)
   - **Environment variables / Secrets:** Load `MONGODB_URI`, `MONGODB_DB`, `APP_ENCRYPTION_KEY`, `CORS_ORIGINS`, `OPENAI_API_KEY`, `GEMINI_API_KEY` (via ECS environment variables or AWS Secrets Manager).
   - **Persistent Storage:** Attach an Amazon EFS volume mounted to `/app/data`.
   - **Health Check:** Command `["CMD-SHELL", "python -c \"import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=5)\" || exit 1"]` (or configure ALB Target Group health check path `/api/health`).
3. **ECS Service:** Set **Desired tasks = 1** (do not auto-scale above 1).
