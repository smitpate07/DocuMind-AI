#!/usr/bin/env bash
# Put every DocuMind service back on the task definition revision before the current one.
#
#   rollback.sh <cluster-name> [region]
#
# Database migrations are not reversed: roll back only to a version that works with the current schema.
set -euo pipefail

CLUSTER="${1:?usage: rollback.sh <cluster-name> [region]}"
REGION="${2:-${AWS_REGION:-${AWS_DEFAULT_REGION:-}}}"
[ -n "$REGION" ] || { echo "Set the AWS region (2nd argument or AWS_REGION)." >&2; exit 1; }
SERVICES=(api worker-ingest worker-llm)
aws() { command aws --region "$REGION" "$@"; }

for role in "${SERVICES[@]}"; do
  service="$CLUSTER-$role"
  current="$(aws ecs describe-services --cluster "$CLUSTER" --services "$service" \
    --query 'services[0].taskDefinition' --output text)"
  family_arn="${current%:*}"
  revision="${current##*:}"
  if [ "$revision" -le 1 ]; then
    echo "$service is on its first revision; nothing to roll back to." >&2
    continue
  fi
  previous="$family_arn:$((revision - 1))"
  echo "$service: revision $revision -> $((revision - 1))"
  aws ecs update-service --cluster "$CLUSTER" --service "$service" --task-definition "$previous" \
    --query 'service.serviceName' --output text >/dev/null
done

echo "Waiting for services to become stable..."
aws ecs wait services-stable --cluster "$CLUSTER" --services "${SERVICES[@]/#/$CLUSTER-}"
echo "Rolled back."
