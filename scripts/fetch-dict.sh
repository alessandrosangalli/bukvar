#!/usr/bin/env bash
# Baixa o dicionário já montado (release "dicionario-v2" do GitHub) para dict-out/web.
# Para montar do zero: tools/translate_glosses.py e tools/build_dict_app.py (ver LEIAME.md).
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=${DICT_TAG:-dicionario-v2}
REPO=${GITHUB_REPOSITORY:-alessandrosangalli/bukvar}
if [ -f dict-out/web/meta.json ]; then echo "dicionário já presente"; exit 0; fi
mkdir -p dict-out
curl -fsSL --retry 4 "https://github.com/$REPO/releases/download/$TAG/dict-web.tar.gz" | tar -xz -C dict-out
echo "dicionário: $(ls dict-out/web | wc -l) arquivos"
