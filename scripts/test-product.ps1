param(
    [int]$ApiPort = 8020,
    [int]$WebPort = 5182,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome',
    [string]$EvidenceRoot
)
# Real browser/API/Judge0 acceptance in a new test_mock course database.
# Never opens/migrates the business database, enables a mock judge, or seeds grades.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$frontend = Join-Path $root 'frontend'
$backend = Join-Path $root 'backend'
$runId = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
if (-not $EvidenceRoot) { $EvidenceRoot = Join-Path $root 'output/playwright/product-refactor' }
$evidence = Join-Path $EvidenceRoot $runId
New-Item -ItemType Directory -Path $evidence | Out-Null
$database = Join-Path $root ('output/playwright/product-refactor-acceptance-' + [Guid]::NewGuid().ToString('N') + '.db')
$credentialFile = [IO.Path]::ChangeExtension($database, '.credentials.json')
$processes = @()
$names = @('CPATHEVAL_API_PROXY', 'CPATHEVAL_E2E_URL', 'CPATHEVAL_E2E_CREDENTIALS', 'CPATHEVAL_E2E_BROWSER',
           'CPATHEVAL_E2E_FULL', 'CPATHEVAL_E2E_SPIRAL', 'CPATHEVAL_E2E_TEACHER', 'CPATHEVAL_E2E_RESUME',
           'CPATHEVAL_E2E_EVIDENCE', 'CPATHEVAL_E2E_RUN_ID', 'CPATHEVAL_E2E_OUTAGE', 'JUDGE0_URL', 'PYTHONIOENCODING')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
function Write-RunResult([string]$Status, [string]$Stage, [string]$Failure = '') {
    $script:acceptanceStage = $Stage
    $result = @{ run_id = $runId; status = $Status; stage = $Stage; database = $database;
                 updated_at = [DateTime]::UtcNow.ToString('o') }
    if ($Failure) { $result.failure = $Failure }
    $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'run-results.json') -Encoding utf8
}
Write-RunResult 'running' 'preflight'
Write-Output "Acceptance evidence for this run: $evidence"
function Wait-Http([string]$Url) {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        try {
            $response = Invoke-WebRequest -Uri $Url -TimeoutSec 3
            if ($response.StatusCode -eq 200) { return }
        } catch { }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Service failed to become ready: $Url; inspect local acceptance logs."
}
function Stop-OwnedProcess($Process) {
    if (-not $Process.HasExited) {
        Stop-Process -Id $Process.Id -ErrorAction SilentlyContinue
        try { $Process.WaitForExit(5000) | Out-Null } catch { }
        if (-not $Process.HasExited) { throw 'An owned acceptance process did not stop.' }
    }
}
function Invoke-BrowserAcceptance {
    Push-Location $frontend
    try {
        & $node 'e2e/product-acceptance.cjs'
        if ($LASTEXITCODE -ne 0) { throw "Browser acceptance failed with exit $LASTEXITCODE" }
    } finally { Pop-Location }
}
try {
    if ($ApiPort -eq $WebPort -or $ApiPort -lt 1 -or $ApiPort -gt 65535 -or $WebPort -lt 1 -or $WebPort -gt 65535) {
        throw 'API and web ports must be different valid TCP ports.'
    }
    foreach ($port in @($ApiPort, $WebPort)) {
        if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
            throw "Port $port is already in use; choose another test port."
        }
    }
    if (Get-NetTCPConnection -State Listen -LocalPort 1 -ErrorAction SilentlyContinue) {
        throw 'Local port 1 must be unused for the real Judge0 dependency-outage check.'
    }
    $pythonEnvs = (& conda env list --json | ConvertFrom-Json).envs
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read Miniconda environments.' }
    $environment = $pythonEnvs | Where-Object { (Split-Path -Leaf $_) -eq 'cpatheval' } | Select-Object -First 1
    if (-not $environment) { throw 'Miniconda cpatheval environment is required.' }
    $python = Join-Path $environment 'python.exe'
    $node = (Get-Command node -ErrorAction Stop).Source
    Write-RunResult 'running' 'api_startup'
    $env:PYTHONIOENCODING = 'utf-8'
    $api = Start-Process -FilePath $python -ArgumentList @('tools/adaptive_preview.py', '--database', $database,
        '--port', $ApiPort, '--judge0-live') -WorkingDirectory $backend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'api.stdout.log') -RedirectStandardError (Join-Path $evidence 'api.stderr.log')
    $processes += $api
    Wait-Http "http://127.0.0.1:$ApiPort/api/v1/health"
    Write-RunResult 'running' 'worker_and_web_startup'
    $worker = Start-Process -FilePath $python -ArgumentList @('tools/adaptive_preview.py', '--database', $database,
        '--reuse', '--worker', '--judge0-live') -WorkingDirectory $backend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'worker.stdout.log') -RedirectStandardError (Join-Path $evidence 'worker.stderr.log')
    $processes += $worker
    $env:CPATHEVAL_API_PROXY = "http://127.0.0.1:$ApiPort"
    $web = Start-Process -FilePath $node -ArgumentList @('node_modules/vite/bin/vite.js', '--host', '127.0.0.1',
        '--port', $WebPort, '--strictPort') -WorkingDirectory $frontend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'web.stdout.log') -RedirectStandardError (Join-Path $evidence 'web.stderr.log')
    $processes += $web
    Wait-Http "http://127.0.0.1:$WebPort"
    $env:CPATHEVAL_E2E_URL = "http://127.0.0.1:$WebPort"
    $env:CPATHEVAL_E2E_CREDENTIALS = $credentialFile
    $env:CPATHEVAL_E2E_BROWSER = $Browser
    $env:CPATHEVAL_E2E_EVIDENCE = $evidence
    $env:CPATHEVAL_E2E_RUN_ID = $runId
    $env:CPATHEVAL_E2E_FULL = '1'
    $env:CPATHEVAL_E2E_SPIRAL = '1'
    $env:CPATHEVAL_E2E_TEACHER = '1'
    $env:CPATHEVAL_E2E_RESUME = $null
    $env:CPATHEVAL_E2E_OUTAGE = $null
    Write-RunResult 'running' 'browser'
    Invoke-BrowserAcceptance
    # Exercise an actual unavailable dependency against this same disposable DB.
    # No intercept, response mock, application fallback or business setting is used.
    Write-RunResult 'running' 'dependency_outage'
    Stop-OwnedProcess $worker
    Stop-OwnedProcess $api
    $env:JUDGE0_URL = 'http://127.0.0.1:1'
    $outageEvidence = Join-Path $evidence 'judge0-outage'
    New-Item -ItemType Directory -Path $outageEvidence | Out-Null
    $api = Start-Process -FilePath $python -ArgumentList @('tools/adaptive_preview.py', '--database', $database,
        '--port', $ApiPort, '--reuse', '--judge0-live') -WorkingDirectory $backend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $outageEvidence 'api.stdout.log') -RedirectStandardError (Join-Path $outageEvidence 'api.stderr.log')
    $processes += $api
    Wait-Http "http://127.0.0.1:$ApiPort/api/v1/health"
    $env:CPATHEVAL_E2E_OUTAGE = '1'
    $env:CPATHEVAL_E2E_EVIDENCE = $outageEvidence
    $env:CPATHEVAL_E2E_RUN_ID = $runId + '-outage'
    Invoke-BrowserAcceptance
} catch {
    Write-RunResult 'failed' $acceptanceStage $_.Exception.Message
    throw
} finally {
    # These are this invocation's own processes, bound to the new isolated DB.
    $cleanupFailed = $false
    foreach ($process in $processes) {
        try { Stop-OwnedProcess $process } catch { $cleanupFailed = $true }
    }
    # This exact path belongs to the freshly generated DB; never enumerate other credentials.
    if (Test-Path -LiteralPath $credentialFile) {
        try { Remove-Item -LiteralPath $credentialFile -Force -ErrorAction Stop } catch { $cleanupFailed = $true }
    }
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    if ($cleanupFailed) {
        Write-RunResult 'failed' 'cleanup' 'An owned acceptance process did not stop.'
        throw 'An owned acceptance process did not stop; inspect this run before retrying.'
    }
}
Write-RunResult 'passed' 'completed'
Write-Output "Real browser/API/Judge0 acceptance passed. Evidence: $evidence"
