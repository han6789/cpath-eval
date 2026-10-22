$ErrorActionPreference = 'Stop'
Set-Location (Join-Path (Split-Path -Parent $PSScriptRoot) 'backend')
conda run --no-capture-output -n cpatheval python -m app.worker
