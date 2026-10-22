$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
if (-not (Get-Command conda -ErrorAction SilentlyContinue)) { throw '请先安装 Miniconda 并在 PowerShell 初始化 conda。' }
$envList = conda env list --json | ConvertFrom-Json
if (-not ($envList.envs | Where-Object { (Split-Path $_ -Leaf) -eq 'cpatheval' })) {
    conda create -n cpatheval python=3.11 pip -y
    if ($LASTEXITCODE) { throw 'Miniconda 环境创建失败' }
}
conda run -n cpatheval python -m pip install -e './backend[dev]'
if ($LASTEXITCODE) { throw '后端依赖安装失败' }
if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }
Push-Location frontend
try { npm ci; if ($LASTEXITCODE) { throw '前端依赖安装失败' } } finally { Pop-Location }
Write-Host '请编辑 .env 设置 DEMO_PASSWORD（至少12位），然后执行：cd backend; conda run -n cpatheval python -m app.bootstrap'
