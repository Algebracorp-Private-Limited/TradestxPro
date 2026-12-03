#!/usr/bin/env bash
# One-time Google Cloud setup for the TradestXPro quant engine on Cloud Run (no keys anywhere).
# Run it in Google Cloud Shell (https://shell.cloud.google.com), signed in as the project owner:
#
#   bash gcp-setup.sh <project-id> [billing-account-id]
#
# It is safe to run again (every step skips what already exists). It creates:
#   - the APIs it needs; an Artifact Registry repository for the image
#   - a long random service token in Secret Manager (never printed)
#   - a runtime service account (can read only that secret) and a deployer service account
#   - Workload Identity Federation so ONLY GitHub Actions in Algebracorp-Private-Limited/TradestxPro,
#     on the main branch, can act as the deployer: no service-account keys exist
#   - optionally a budget alert of about US$5/month, in the billing account's currency
# At the end it prints the three GitHub repository variables to add. Nothing is deployed here;
# the "Quant engine deploy" workflow does that.
set -euo pipefail

PROJECT="${1:?usage: bash gcp-setup.sh <project-id> [billing-account-id]}"
BILLING="${2:-}"
REGION="asia-southeast1"            # Singapore, next to Vercel's sin1
REPO="Algebracorp-Private-Limited/TradestxPro"
AR_REPO="quant-engine"
SECRET="quant-engine-token"
RUNTIME_SA="quant-engine-runtime"
DEPLOY_SA="quant-engine-deployer"
POOL="github"
PROVIDER="tradestxpro"

say() { printf '\n== %s\n' "$*"; }
gcloud config set project "$PROJECT" >/dev/null
NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"

say "Billing"
if ! gcloud billing projects describe "$PROJECT" --format='value(billingEnabled)' 2>/dev/null | grep -qi true; then
  if [ -n "$BILLING" ]; then
    gcloud billing projects link "$PROJECT" --billing-account "$BILLING"
  else
    echo "Billing is not enabled on $PROJECT. Link a billing account (Console > Billing), or rerun with its id." >&2
    exit 1
  fi
fi

say "APIs"
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com

say "Artifact Registry repository"
gcloud artifacts repositories describe "$AR_REPO" --location "$REGION" >/dev/null 2>&1 ||
  gcloud artifacts repositories create "$AR_REPO" --location "$REGION" --repository-format docker \
    --description "TradestXPro quant engine images"

say "Service token in Secret Manager (generated here, never printed)"
if ! gcloud secrets describe "$SECRET" >/dev/null 2>&1; then
  gcloud secrets create "$SECRET" --replication-policy automatic
  openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_' | gcloud secrets versions add "$SECRET" --data-file=-
fi

say "Service accounts"
for sa in "$RUNTIME_SA" "$DEPLOY_SA"; do
  gcloud iam service-accounts describe "$sa@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 ||
    gcloud iam service-accounts create "$sa" --display-name "TradestXPro $sa"
done
RUNTIME="$RUNTIME_SA@$PROJECT.iam.gserviceaccount.com"
DEPLOYER="$DEPLOY_SA@$PROJECT.iam.gserviceaccount.com"

# Runtime: may read the token secret, nothing else.
gcloud secrets add-iam-policy-binding "$SECRET" --member "serviceAccount:$RUNTIME" \
  --role roles/secretmanager.secretAccessor >/dev/null
# Deployer: push images to this one repository, deploy Cloud Run, run the service as the runtime account.
gcloud artifacts repositories add-iam-policy-binding "$AR_REPO" --location "$REGION" \
  --member "serviceAccount:$DEPLOYER" --role roles/artifactregistry.writer >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$DEPLOYER" \
  --role roles/run.admin --condition=None >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME" --member "serviceAccount:$DEPLOYER" \
  --role roles/iam.serviceAccountUser >/dev/null

say "Workload Identity Federation (GitHub Actions, $REPO, main branch only)"
gcloud iam workload-identity-pools describe "$POOL" --location global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create "$POOL" --location global --display-name "GitHub Actions"
gcloud iam workload-identity-pools providers describe "$PROVIDER" --location global --workload-identity-pool "$POOL" >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location global --workload-identity-pool "$POOL" \
    --display-name "TradestXPro repository" --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition "assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO" >/dev/null

if [ -n "$BILLING" ]; then
  # Optional and best-effort: a failure here never stops the setup. The amount must be in the billing
  # account's own currency (about US$5: 5 USD or 450 INR; override with BUDGET_AMOUNT=<number>).
  say "Budget alert (about US\$5/month; emails the billing admins at 50%, 90%, 100%)"
  CURRENCY="$(gcloud billing accounts describe "$BILLING" --format='value(currencyCode)' 2>/dev/null || true)"
  case "${BUDGET_AMOUNT:-}:$CURRENCY" in
    :USD) AMOUNT="5" ;;
    :INR) AMOUNT="450" ;;
    :*) AMOUNT="" ;;
    *) AMOUNT="$BUDGET_AMOUNT" ;;
  esac
  if [ -z "$AMOUNT" ] || [ -z "$CURRENCY" ]; then
    echo "Skipped: billing currency '${CURRENCY:-unknown}'. Rerun with BUDGET_AMOUNT=<amount in that currency>, or create the budget in Console > Billing > Budgets."
  elif gcloud billing budgets list --billing-account "$BILLING" --format='value(displayName)' 2>/dev/null | grep -qx "TradestXPro quant engine"; then
    echo "Budget already exists."
  else
    { gcloud services enable billingbudgets.googleapis.com &&
      gcloud billing budgets create --billing-account "$BILLING" --display-name "TradestXPro quant engine" \
        --budget-amount "${AMOUNT}${CURRENCY}" --filter-projects "projects/$NUMBER" \
        --threshold-rule percent=0.5 --threshold-rule percent=0.9 --threshold-rule percent=1.0; } ||
      echo "Budget alert not created (see the message above). Create it in Console > Billing > Budgets; the rest of the setup is done."
  fi
fi

say "Done. Add these as GitHub repository VARIABLES (Settings > Secrets and variables > Actions > Variables):"
echo "  GCP_PROJECT_ID           = $PROJECT"
echo "  GCP_WIF_PROVIDER         = projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER"
echo "  GCP_DEPLOY_SERVICE_ACCOUNT = $DEPLOYER"
echo
echo "Then run the 'Quant engine deploy' workflow (Actions tab) on main."
