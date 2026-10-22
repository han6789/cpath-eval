$ErrorActionPreference = 'Stop'
Set-Location (Join-Path (Split-Path -Parent $PSScriptRoot) 'backend')
conda run --no-capture-output -n cpatheval python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
