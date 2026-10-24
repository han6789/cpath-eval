$ErrorActionPreference = 'Stop'
# Keep this terminal open. SSH prompts securely for the server password.
# Judge0, PostgreSQL and Redis do not require any public ports.
conda run --no-capture-output -n cpatheval python (Join-Path $PSScriptRoot 'judge0_tunnel.py')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
