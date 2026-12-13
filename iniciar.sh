#!/usr/bin/env bash
# Inicia o leitor de russo em http://localhost:5055
cd "$(dirname "$0")"
echo "Leitor de russo: abra http://localhost:5055 no navegador (Ctrl-C para parar)"
exec .venv/bin/uvicorn app:app --app-dir server --host 127.0.0.1 --port 5055 --log-level warning
