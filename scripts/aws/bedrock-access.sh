#!/usr/bin/env bash
# Turn the rollback action's Bedrock access on (for a demo) or off again.
#
#   AWS_PROFILE=<profile> bash scripts/aws/bedrock-access.sh up   [hours=8]
#   AWS_PROFILE=<profile> bash scripts/aws/bedrock-access.sh down
#   AWS_PROFILE=<profile> bash scripts/aws/bedrock-access.sh status
#
# "up" creates (if missing) the GitHub OIDC provider and the role sf-rollback-poc-bedrock,
# trusted only by this repository and allowed only to invoke Claude models. Both the trust
# and the permissions stop working after <hours>, even if "down" is never run.
# It then sets the repo variables the workflow reads. "down" removes all of it.
# Needs: aws CLI logged in with IAM rights, gh CLI logged in, node.
set -euo pipefail

ACTION="${1:-status}"
HOURS="${2:-8}"
REGION="${AWS_REGION:-us-east-1}"
MODEL="${BEDROCK_MODEL_ID:-us.anthropic.claude-opus-4-6-v1}"
SMALL_MODEL="${BEDROCK_SMALL_MODEL_ID:-us.anthropic.claude-haiku-4-5-20251001-v1:0}"
ROLE=sf-rollback-poc-bedrock
POLICY=bedrock-invoke-claude
OIDC_HOST=token.actions.githubusercontent.com
REPO=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
PROVIDER_ARN="arn:aws:iam::${ACCOUNT}:oidc-provider/${OIDC_HOST}"
VARS=(AWS_BEDROCK_ROLE_ARN AWS_REGION BEDROCK_MODEL_ID BEDROCK_SMALL_MODEL_ID)

status() {
  echo "account: $ACCOUNT   repo: $REPO"
  if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
    echo "role:    $ROLE exists, expires $(aws iam list-role-tags --role-name "$ROLE" --query "Tags[?Key=='expires'].Value" --output text)"
  else echo "role:    none"; fi
  aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$PROVIDER_ARN" >/dev/null 2>&1 \
    && echo "oidc:    $OIDC_HOST provider exists" || echo "oidc:    none"
  echo "repo variables:"; gh variable list | sed 's/^/  /'
}

case "$ACTION" in
  up)
    EXP=$(node -e "console.log(new Date(Date.now()+${HOURS}*3600e3).toISOString().replace(/\.\d+Z$/,'Z'))")
    # GitHub may send immutable subjects (repo:owner@id/name@id:...); match whatever this repo uses.
    PREFIX=$(gh api "repos/${REPO}/actions/oidc/customization/sub" --jq '.sub_claim_prefix // empty' 2>/dev/null || true)
    PREFIX="${PREFIX:-repo:${REPO}}"
    TMP=$(mktemp -d)
    # On Windows (Git Bash) the AWS CLI can't open /tmp/...; give it a Windows path.
    command -v cygpath >/dev/null 2>&1 && TMP=$(cygpath -m "$TMP")
    cat > "$TMP/trust.json" <<EOF
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Federated":"${PROVIDER_ARN}"},
 "Action":"sts:AssumeRoleWithWebIdentity",
 "Condition":{"StringEquals":{"${OIDC_HOST}:aud":"sts.amazonaws.com"},
  "StringLike":{"${OIDC_HOST}:sub":"${PREFIX}:*"},
  "DateLessThan":{"aws:CurrentTime":"${EXP}"}}}]}
EOF
    cat > "$TMP/perm.json" <<EOF
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":["bedrock:InvokeModel","bedrock:InvokeModelWithResponseStream"],
  "Resource":["arn:aws:bedrock:${REGION}:${ACCOUNT}:inference-profile/*anthropic.claude-*","arn:aws:bedrock:*::foundation-model/anthropic.claude-*"],
  "Condition":{"DateLessThan":{"aws:CurrentTime":"${EXP}"}}},
 {"Effect":"Allow","Action":["bedrock:ListInferenceProfiles","bedrock:GetInferenceProfile"],"Resource":"*",
  "Condition":{"DateLessThan":{"aws:CurrentTime":"${EXP}"}}}]}
EOF
    aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$PROVIDER_ARN" >/dev/null 2>&1 || \
      aws iam create-open-id-connect-provider --url "https://${OIDC_HOST}" --client-id-list sts.amazonaws.com \
        --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1 --tags Key=project,Value=sf-rollback-poc >/dev/null
    if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
      aws iam update-assume-role-policy --role-name "$ROLE" --policy-document "file://$TMP/trust.json"
      aws iam tag-role --role-name "$ROLE" --tags Key=expires,Value="$EXP"
    else
      aws iam create-role --role-name "$ROLE" --assume-role-policy-document "file://$TMP/trust.json" \
        --description "sf-feature-rollback-poc: GitHub Actions invoke Claude on Bedrock (temporary)" \
        --max-session-duration 3600 --tags Key=project,Value=sf-rollback-poc Key=expires,Value="$EXP" >/dev/null
    fi
    aws iam put-role-policy --role-name "$ROLE" --policy-name "$POLICY" --policy-document "file://$TMP/perm.json"
    rm -rf "$TMP"
    gh variable set AWS_BEDROCK_ROLE_ARN --body "arn:aws:iam::${ACCOUNT}:role/${ROLE}"
    gh variable set AWS_REGION --body "$REGION"
    gh variable set BEDROCK_MODEL_ID --body "$MODEL"
    gh variable set BEDROCK_SMALL_MODEL_ID --body "$SMALL_MODEL"
    echo "Bedrock access is ON until ${EXP} (model ${MODEL})."
    status
    ;;
  down)
    if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
      for p in $(aws iam list-role-policies --role-name "$ROLE" --query PolicyNames --output text); do
        aws iam delete-role-policy --role-name "$ROLE" --policy-name "$p"
      done
      aws iam delete-role --role-name "$ROLE"
    fi
    # Remove the provider only if this project created it and no other role trusts it.
    if aws iam list-open-id-connect-provider-tags --open-id-connect-provider-arn "$PROVIDER_ARN" \
         --query "Tags[?Key=='project'].Value" --output text 2>/dev/null | grep -q sf-rollback-poc; then
      users=$(aws iam list-roles --query "Roles[?contains(to_string(AssumeRolePolicyDocument),'${OIDC_HOST}')].RoleName" --output text)
      if [ -z "$users" ]; then aws iam delete-open-id-connect-provider --open-id-connect-provider-arn "$PROVIDER_ARN"
      else echo "Keeping the OIDC provider: used by $users"; fi
    fi
    for v in "${VARS[@]}"; do gh variable delete "$v" 2>/dev/null || true; done
    echo "Bedrock access is OFF."
    status
    ;;
  status) status ;;
  *) echo "usage: bedrock-access.sh up [hours] | down | status"; exit 2 ;;
esac
