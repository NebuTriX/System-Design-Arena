# Buildathon deploy (Cloud Run, asia-south1)

One container (`Dockerfile`): the Go API with its in-process worker and queue, serving the built `apps/play` at `/play/` (`/` redirects there). `cloudbuild.yaml` builds it, pushes it to Artifact Registry and deploys the Cloud Run service `arena` with exactly one always-on instance. Players, ratings, matches and profiles live in Cloud SQL for PostgreSQL (`arena-db`, `DATABASE_URL` from Secret Manager), so they survive redeploys; leaderboards are rebuilt from it at startup. Sign-in is Firebase Authentication (Google and email): the API verifies ID tokens for `FIREBASE_PROJECT_ID`, and a first sign-in keeps the guest's player ID (see `apps/api/pkg/auth`). The trigger `Deploy-trigger` (global region) deploys every push to `buildathon`.

Known gap: the job queue is still in memory, so a submission waiting to be scored at the moment of a redeploy stays unscored.

## Cloud SQL and Firebase (done 2026-11-21)

- Instance `arena-db` (Postgres 17, `db-f1-micro`, asia-south1), database and user `arena`; the URL (Unix socket `/cloudsql/<project>:asia-south1:arena-db`) is the secret `database-url`. The runtime account has `roles/cloudsql.client` and access to the secret. Migrations run at API startup.
- Firebase project on the same Google Cloud project, Google and Email/Password sign-in on, the Cloud Run domain in Authentication's authorized domains. The web config is public and lives in `apps/play/src/lib/auth.ts`.

## One-time setup

Run from any shell with `gcloud` logged in as a project owner (bash syntax; in PowerShell use `$env:PROJECT_ID = "..."` and backtick line breaks).

```bash
PROJECT_ID=your-project-id
REGION=asia-south1
gcloud config set project $PROJECT_ID
PROJECT_NUMBER=$(gcloud projects describe $PROJECT_ID --format='value(projectNumber)')
RUN_SA=$PROJECT_NUMBER-compute@developer.gserviceaccount.com   # Cloud Run's runtime identity (default)
BUILD_SA=arena-build@$PROJECT_ID.iam.gserviceaccount.com       # Cloud Build's identity

# APIs
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com aiplatform.googleapis.com iam.googleapis.com

# Image repository (name matches the _REPO substitution, default "arena")
gcloud artifacts repositories create arena --repository-format=docker --location=$REGION

# Gemini API key (AI Studio) in Secret Manager; paste the key, then Ctrl-D
gcloud secrets create gemini-api-key --replication-policy=automatic --data-file=-

# Runtime: read the secret; Vertex AI access for later use without an API key
gcloud secrets add-iam-policy-binding gemini-api-key --member=serviceAccount:$RUN_SA --role=roles/secretmanager.secretAccessor
gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:$RUN_SA --role=roles/aiplatform.user

# Build: push images, deploy Cloud Run as the runtime account, write logs
gcloud iam service-accounts create arena-build --display-name="Arena Cloud Build"
for role in roles/run.admin roles/artifactregistry.writer roles/logging.logWriter; do
  gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:$BUILD_SA --role=$role
done
gcloud iam service-accounts add-iam-policy-binding $RUN_SA --member=serviceAccount:$BUILD_SA --role=roles/iam.serviceAccountUser
```

## First deploy (manual)

From the repo root on the `buildathon` branch:

```bash
gcloud builds submit --region=$REGION --config=cloudbuild.yaml \
  --service-account=projects/$PROJECT_ID/serviceAccounts/$BUILD_SA \
  --substitutions=SHORT_SHA=$(git rev-parse --short HEAD)
gcloud run services describe arena --region=$REGION --format='value(status.url)'
```

Open `<url>/play/`. Optional model overrides: add `,_GEMINI_MODEL_FAST=...,_GEMINI_MODEL_PRO=...` to `--substitutions` (empty uses the API's defaults).

## Deploy on push to `buildathon`

1. Connect the GitHub repo once in the console: Cloud Build > Repositories (1st gen) > Connect repository > GitHub (Cloud Build GitHub App) > `NebuTriX/System-Design-Arena`, region `asia-south1`.
2. Create the trigger:

```bash
gcloud builds triggers create github --name=arena-buildathon --region=$REGION \
  --repo-owner=NebuTriX --repo-name=System-Design-Arena --branch-pattern='^buildathon$' \
  --build-config=cloudbuild.yaml \
  --service-account=projects/$PROJECT_ID/serviceAccounts/$BUILD_SA
```

## Notes

- `pnpm gen` runs inside the image build and uses buf's remote plugins, so the build needs network access to `buf.build`.
- Cost: one always-on instance with CPU always allocated (needed for the in-process worker and notification scheduler). Delete the service after the event: `gcloud run services delete arena --region=$REGION`.
- Rotate the key with `gcloud secrets versions add gemini-api-key --data-file=-`, then redeploy (the service reads `latest` at start).
