param(
    [ValidateSet('api', 'worker', 'web')][string]$Service = 'api',
    [string]$Directory = 'outputs/final-product-demo',
    [int]$ApiPort = 18090,
    [int]$WebPort = 5173
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$demoRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot $Directory))
$allowedRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot 'outputs')) + [IO.Path]::DirectorySeparatorChar
if (-not $demoRoot.StartsWith($allowedRoot, [StringComparison]::OrdinalIgnoreCase)) { throw '演示目录必须位于本仓库 outputs 下。' }
$marker = Join-Path $demoRoot 'product-demo.private.json'
if (-not (Test-Path -LiteralPath $marker)) { throw '请先在 cpatheval 环境运行 backend/tools/init_product_demo.py。' }
$metadata = Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json
$databasePath = [IO.Path]::GetFullPath((Join-Path $demoRoot 'demo.db'))
if ($metadata.kind -ne 'cpatheval-product-demo.v1' -or $metadata.database -ne $databasePath -or -not (Test-Path -LiteralPath $databasePath)) { throw '演示隔离标记或数据库不匹配。' }
# Process environment only. Never edit .env or migrate the development database.
$env:DATABASE_URL = 'sqlite:///' + $databasePath.Replace('\', '/')
$env:GRAPH_BACKEND = 'sql'
$env:CORS_ORIGINS = "http://127.0.0.1:$WebPort,http://localhost:$WebPort"
if ($Service -eq 'web') {
    Set-Location (Join-Path $projectRoot 'frontend')
    $env:CPATHEVAL_API_PROXY = "http://127.0.0.1:$ApiPort"
    npm run dev -- --port $WebPort --strictPort
} else {
    Set-Location (Join-Path $projectRoot 'backend')
    if ($Service -eq 'api') { conda run --no-capture-output -n cpatheval python -m uvicorn app.main:app --host 127.0.0.1 --port $ApiPort }
    else { conda run --no-capture-output -n cpatheval python -m app.worker }
}
