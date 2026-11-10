$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
if (-not (Get-Command conda -ErrorAction SilentlyContinue)) { throw '请先安装 Miniconda 并在 PowerShell 初始化 conda。' }
$envList = conda env list --json | ConvertFrom-Json
if (-not ($envList.envs | Where-Object { (Split-Path $_ -Leaf) -eq 'cpatheval' })) {
    conda create -n cpatheval python=3.11 pip -y
    if ($LASTEXITCODE) { throw 'Miniconda 环境创建失败' }
}
conda run -n cpatheval python -m pip install -r backend/requirements.lock.txt
if ($LASTEXITCODE) { throw '后端基础依赖安装失败' }
conda run -n cpatheval python -m pip install --no-deps -r backend/requirements-engine.lock.txt
if ($LASTEXITCODE) { throw '知识引擎依赖安装失败' }
conda run -n cpatheval python -m pip install --no-deps -e './backend[dev]'
if ($LASTEXITCODE) { throw '后端依赖安装失败' }
if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }
Push-Location frontend
try { npm ci; if ($LASTEXITCODE) { throw '前端依赖安装失败' } } finally { Pop-Location }
Write-Host '依赖安装结束。请按 docs/DEPLOYMENT_36.md 配置服务、迁移数据库并创建真实账户；已有环境不要 bootstrap 或导入种子。'
