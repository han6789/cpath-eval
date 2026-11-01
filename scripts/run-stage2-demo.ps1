param(
    [ValidateSet('api', 'web')][string]$Service = 'api',
    [int]$ApiPort = 18092,
    [int]$WebPort = 5175,
    [string]$Directory = 'outputs/stage2-c-demo-20261030'
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$demoRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot $Directory))
$allowedRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot 'outputs')) + [IO.Path]::DirectorySeparatorChar
if (-not $demoRoot.StartsWith($allowedRoot, [StringComparison]::OrdinalIgnoreCase)) { throw '演示目录必须位于 outputs 的独立子目录。' }
if (-not (Test-Path -LiteralPath (Join-Path $demoRoot 'stage2-demo.private.json'))) { throw '请先运行 Stage 2 初始化脚本。' }
$env:PYTHONDONTWRITEBYTECODE = '1'
if ($Service -eq 'api') {
    Set-Location (Join-Path $projectRoot 'backend')
    conda run --no-capture-output -n cpatheval python -B tools/serve_stage2_demo.py --directory $demoRoot --port $ApiPort --web-port $WebPort
} else {
    Set-Location (Join-Path $projectRoot 'frontend')
    $env:CPATHEVAL_API_PROXY = "http://127.0.0.1:$ApiPort"
    npm run dev -- --port $WebPort --strictPort
}
