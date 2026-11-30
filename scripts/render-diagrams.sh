#!/usr/bin/env bash
# Re-render every **/diagrams/*.mmd in this repo to a sibling .svg.
# Pinned to one mermaid-cli version so output is reproducible. White background
# keeps the SVG readable in GitHub dark mode; the neutral theme separates by brightness.
set -euo pipefail

MMDC_VERSION="12.2.0"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

count=0
while IFS= read -r src; do
  out="${src%.mmd}.svg"
  echo "render ${src#"$ROOT"/}"
  npx -y "@mermaid-js/mermaid-cli@${MMDC_VERSION}" -i "$src" -o "$out" -b white -t neutral < /dev/null
  count=$((count + 1))
done < <(find "$ROOT" -path '*/diagrams/*.mmd' -not -path '*/node_modules/*' -not -path '*/.git/*' | sort)

echo "rendered ${count} diagram(s) with mermaid-cli ${MMDC_VERSION}"
