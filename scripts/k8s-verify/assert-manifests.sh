#!/usr/bin/env bash
# Valida sobre los objetos YA desplegados: resource requests/limits, probes y securityContext en cada contenedor,
# y que exista una NetworkPolicy que cubra cada Deployment y el Job de migración.
# Uso: assert-manifests.sh <namespace>
set -euo pipefail
ns="$1"; rc=0
fail() { echo "::error::$*"; rc=1; }
kubectl -n "$ns" get deploy,job -o json | jq -r '
  .items[] | . as $o | .spec.template.spec.containers[] |
  [$o.kind, $o.metadata.name, .name,
   (if (.resources.limits.cpu and .resources.limits.memory and .resources.requests.cpu and .resources.requests.memory) then "ok" else "SIN-LIMITS" end),
   (if $o.kind == "Deployment" then (if (.startupProbe and .livenessProbe and .readinessProbe) then "ok" else "SIN-PROBES" end) else "n/a" end),
   (if (.securityContext.readOnlyRootFilesystem == true and .securityContext.allowPrivilegeEscalation == false and (.securityContext.capabilities.drop | index("ALL"))) then "ok" else "SIN-SECCTX" end),
   (if ($o.spec.template.spec.securityContext.runAsNonRoot == true) then "ok" else "ROOT" end)] | @tsv' | tee /tmp/assert.tsv
grep -E "SIN-|ROOT" /tmp/assert.tsv && fail "contenedores sin limits/probes/securityContext" || true
# Cada pod de la app debe quedar seleccionado por al menos una NetworkPolicy.
for pod in $(kubectl -n "$ns" get pod -o name); do
  labels="$(kubectl -n "$ns" get "$pod" -o json | jq -c '.metadata.labels')"
  covered=0
  while read -r sel; do
    if jq -e --argjson l "$labels" --argjson s "$sel" '($s | to_entries | all(. as $e | $l[$e.key] == $e.value))' <<<null >/dev/null 2>&1; then covered=1; break; fi
  done < <(kubectl -n "$ns" get networkpolicy -o json | jq -c '.items[].spec.podSelector.matchLabels // {}')
  [ "$covered" = 1 ] || fail "el pod $pod no está cubierto por ninguna NetworkPolicy"
done
exit $rc
