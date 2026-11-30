#!/usr/bin/env bash
# Re-render every **/diagrams/*.mmd in this repo to a sibling .svg.
# Pinned to mermaid-cli 12.2.0 with mermaid 12.4.0 and scripts/mermaid-config.json, so re-runs are byte-identical.
# The config keeps contrast high for colour-blind reading (dark #333 outlines and lines on a white background,
# also readable in GitHub dark mode), renders plain SVG text instead of foreignObject labels (no clipping or
# missing labels in other viewers), and gives large diagrams a fixed size so GitHub does not shrink their text.
set -euo pipefail

MMDC_VERSION="12.2.0"
MERMAID_VERSION="12.4.0"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CFG="$ROOT/scripts/mermaid-config.json"

count=0
while IFS= read -r src; do
  out="${src%.mmd}.svg"
  echo "render ${src#"$ROOT"/}"
  npx -y --package="@mermaid-js/mermaid-cli@${MMDC_VERSION}" --package="mermaid@${MERMAID_VERSION}" \
    mmdc -i "$src" -o "$out" -b white -c "$CFG" < /dev/null
  count=$((count + 1))
done < <(find "$ROOT" -path '*/diagrams/*.mmd' -not -path '*/node_modules/*' -not -path '*/.git/*' | sort)

echo "rendered ${count} diagram(s) with mermaid-cli ${MMDC_VERSION} / mermaid ${MERMAID_VERSION}"
