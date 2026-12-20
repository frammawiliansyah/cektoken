#!/usr/bin/env bash
# Deploys this server to Lambda behind a Function URL. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")"
export AWS_PAGER="" AWS_REGION=ap-southeast-1
NAME=${NAME:-cektoken}
PARAM=/coingecko/api-key
ROLE=lambda-coingecko-apps
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)

aws ssm get-parameter --name "$PARAM" --query Parameter.Name >/dev/null  # store the key first

if ! aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws iam create-role --role-name "$ROLE" --assume-role-policy-document \
    '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
  aws iam attach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
  aws iam put-role-policy --role-name "$ROLE" --policy-name read-key --policy-document \
    "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"ssm:GetParameter\",\"Resource\":\"arn:aws:ssm:$AWS_REGION:$ACCOUNT:parameter$PARAM\"}]}"
  sleep 15  # new roles take a moment to become usable
fi

zip=$(mktemp -u --suffix=.zip)
python3 -I -c 'import sys,zipfile,pathlib
with zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED) as z:
    for p in [pathlib.Path(n) for n in ("lambda.mjs","server.mjs","package.json")]+sorted(pathlib.Path("lib").rglob("*"))+sorted(pathlib.Path("public").rglob("*")):
        if p.is_file() and not p.name.startswith(".env"): z.write(p)' "$zip"

if aws lambda get-function --function-name "$NAME" >/dev/null 2>&1; then
  aws lambda update-function-code --function-name "$NAME" --zip-file "fileb://$zip" >/dev/null
else
  aws lambda create-function --function-name "$NAME" --runtime nodejs24.x --architectures arm64 \
    --handler lambda.handler --memory-size 256 --timeout 30 --zip-file "fileb://$zip" \
    --role "arn:aws:iam::$ACCOUNT:role/$ROLE" --environment "Variables={KEY_PARAMETER=$PARAM}" >/dev/null
fi
rm -f "$zip"
aws lambda wait function-updated-v2 --function-name "$NAME"

aws logs create-log-group --log-group-name "/aws/lambda/$NAME" 2>/dev/null || true
aws logs put-retention-policy --log-group-name "/aws/lambda/$NAME" --retention-in-days 7

if ! aws lambda get-function-url-config --function-name "$NAME" >/dev/null 2>&1; then
  aws lambda create-function-url-config --function-name "$NAME" --auth-type NONE >/dev/null
  aws lambda add-permission --function-name "$NAME" --statement-id url --action lambda:InvokeFunctionUrl \
    --principal '*' --function-url-auth-type NONE >/dev/null
  aws lambda add-permission --function-name "$NAME" --statement-id url-invoke --action lambda:InvokeFunction \
    --principal '*' --invoked-via-function-url >/dev/null
fi
aws lambda get-function-url-config --function-name "$NAME" --query FunctionUrl --output text
