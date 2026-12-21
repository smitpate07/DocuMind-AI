#!/usr/bin/env bash
# Roll out a new backend image to ECS Fargate.
#
#   deploy.sh <cluster-name> <image-uri:tag> [region]
#
# 1. Registers a new revision of each task definition (api, worker-ingest, worker-llm, migrate) with the image.
# 2. Runs the database migration as a one-off task and stops if it fails (services keep the old version).
# 3. Points the three services at their new revisions and waits until they are stable. ECS rolls back
#    automatically (deployment circuit breaker) if the new tasks don't become healthy.
#
# Needs: AWS CLI v2 and Python 3 (for JSON). Used by `make ship` and .github/workflows/backend-deploy.yml.
set -euo pipefail

CLUSTER="${1:?usage: deploy.sh <cluster-name> <image-uri:tag> [region]}"
IMAGE="${2:?usage: deploy.sh <cluster-name> <image-uri:tag> [region]}"
REGION="${3:-${AWS_REGION:-${AWS_DEFAULT_REGION:-}}}"
[ -n "$REGION" ] || { echo "Set the AWS region (3rd argument or AWS_REGION)." >&2; exit 1; }
PY="$(command -v python3 || command -v python)"
SERVICES=(api worker-ingest worker-llm)
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# Git Bash on Windows doesn't rewrite /tmp inside a file:// argument, so give aws.exe a Windows path.
TMP_URI="$TMP"; command -v cygpath >/dev/null && TMP_URI="$(cygpath -m "$TMP")"
aws() { command aws --region "$REGION" "$@"; }

echo "Deploying $IMAGE to cluster $CLUSTER ($REGION)"

declare -A NEW_ARN
for role in "${SERVICES[@]}" migrate; do
  family="$CLUSTER-$role"
  aws ecs describe-task-definition --task-definition "$family" --query taskDefinition --output json > "$TMP/$role.json"
  # Keep everything except read-only fields; swap the image.
  "$PY" - "$TMP/$role.json" "$IMAGE" <<'PY'
import json, sys
path, image = sys.argv[1], sys.argv[2]
td = json.load(open(path))
for key in ("taskDefinitionArn", "revision", "status", "requiresAttributes", "compatibilities",
            "registeredAt", "registeredBy", "deregisteredAt"):
    td.pop(key, None)
td["containerDefinitions"][0]["image"] = image
json.dump(td, open(path, "w"))
PY
  NEW_ARN[$role]="$(aws ecs register-task-definition --cli-input-json "file://$TMP_URI/$role.json" \
    --query taskDefinition.taskDefinitionArn --output text)"
  echo "  registered ${NEW_ARN[$role]}"
done

echo "Running database migration..."
network="$(aws ecs describe-services --cluster "$CLUSTER" --services "$CLUSTER-api" \
  --query 'services[0].networkConfiguration' --output json)"
task="$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition "${NEW_ARN[migrate]}" \
  --network-configuration "$network" --started-by deploy-migrate --query 'tasks[0].taskArn' --output text)"
aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$task"
code="$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" --query 'tasks[0].containers[0].exitCode' --output text)"
if [ "$code" != "0" ]; then
  echo "Migration failed (exit code $code). Services were NOT updated. Logs: make logs-migrate" >&2
  exit 1
fi
echo "  migration done"

for role in "${SERVICES[@]}"; do
  aws ecs update-service --cluster "$CLUSTER" --service "$CLUSTER-$role" --task-definition "${NEW_ARN[$role]}" \
    --query 'service.serviceName' --output text >/dev/null
  echo "  updating $CLUSTER-$role"
done
echo "Waiting for services to become stable (a few minutes)..."
aws ecs wait services-stable --cluster "$CLUSTER" --services "${SERVICES[@]/#/$CLUSTER-}"
echo "Deployed $IMAGE"
