#!/usr/bin/env bash
# Reproduce el despliegue REAL de un repo: extrae el paso "Fijar imagen y aplicar" de su .github/workflows/deploy.yml
# (el que ejecutaría el pipeline) y lo corre contra el cluster actual, con los mismos valores que el workflow.
# Uso: deploy-repo.sh <dir-del-repo> <repo-name> <ref develop|qa|master> <version>
set -euo pipefail
dir="$1"; name="$2"; ref="$3"; version="$4"
script="$(yq -r '.jobs.deploy.steps[] | select(.name == "Fijar imagen y aplicar") | .run' "$dir/.github/workflows/deploy.yml")"
[ -n "$script" ] || { echo "No se encontró el paso 'Fijar imagen y aplicar' en $dir/.github/workflows/deploy.yml"; exit 1; }
script="$(printf '%s\n' "$script" | sed \
  -e "s|\${{ *inputs\.ref *}}|${ref}|g" \
  -e "s|\${{ *inputs\.version *}}|${version}|g" \
  -e "s|\${{ *github\.repository *}}|josepanz/${name}|g" \
  -e "s|\${{ *github\.event\.repository\.name *}}|${name}|g")"
if printf '%s' "$script" | grep -q '\${{'; then echo "Quedaron expresiones sin resolver:"; printf '%s\n' "$script" | grep '\${{'; exit 1; fi
echo "----- paso de deploy.yml de $name -----"; printf '%s\n' "$script"; echo "---------------------------------------"
cd "$dir"
IMAGE_NAME="$name" bash -eo pipefail -c "$script"
