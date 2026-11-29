param(
    [int]$ApiPort = 8025,
    [int]$WebPort = 5187,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome',
    [string]$EvidenceRoot,
    [string]$ResumeEvidence
)
# Isolated real API/browser checks. No model, worker, Judge0 or code execution.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runId = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
if (-not $EvidenceRoot) { $EvidenceRoot = Join-Path $root 'output/playwright/adaptive-reliability' }
$evidence = Join-Path $EvidenceRoot $runId
New-Item -ItemType Directory -Path $evidence | Out-Null
$database = Join-Path $root ('output/playwright/adaptive-reliability-' + [Guid]::NewGuid().ToString('N') + '.db')
$processes = @()
$names = @('CPATHEVAL_API_PROXY', 'CPATHEVAL_E2E_URL', 'CPATHEVAL_E2E_CREDENTIALS',
           'CPATHEVAL_E2E_BROWSER', 'CPATHEVAL_E2E_EVIDENCE', 'CPATHEVAL_E2E_RUN_ID',
           'CPATHEVAL_E2E_PREVIOUS_EVIDENCE', 'PYTHONIOENCODING')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$stage = 'preflight'
function Write-RunResult([string]$Status, [string]$Failure = '') {
    $result = @{ run_id = $runId; status = $Status; stage = $script:stage; database = $database;
                 kind = 'real_browser_api'; fixture = 'test_mock'; suite = 'adaptive_reliability'; code_execution = 'disabled';
                 updated_at = [DateTime]::UtcNow.ToString('o');
                 owned_process_ids = @($processes | ForEach-Object { $_.Id }) }
    if ($Failure) { $result.failure = $Failure }
    if ($ResumeEvidence) { $result.previous_evidence = $ResumeEvidence }
    $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'run-results.json') -Encoding utf8
}
function Wait-Http([string]$Url) {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        try { if ((Invoke-WebRequest -Uri $Url -TimeoutSec 3).StatusCode -eq 200) { return } } catch { }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Service failed to become ready: $Url; inspect this run's logs."
}
Write-RunResult 'running'
Write-Output "Adaptive reliability evidence: $evidence"
try {
    if ($ResumeEvidence) {
        $ResumeEvidence = (Resolve-Path -LiteralPath $ResumeEvidence).Path
        $prior = Get-Content -LiteralPath (Join-Path $ResumeEvidence 'run-results.json') -Raw | ConvertFrom-Json
        $browserResult = Get-Content -LiteralPath (Join-Path $ResumeEvidence 'browser-results.json') -Raw | ConvertFrom-Json
        if ($prior.status -ne 'failed' -or $prior.fixture -ne 'test_mock' -or $prior.suite -ne 'adaptive_reliability' -or
            $prior.kind -ne 'real_browser_api' -or $prior.code_execution -ne 'disabled' -or
            $browserResult.status -ne 'failed' -or $browserResult.suite -ne 'adaptive_reliability' -or
            $browserResult.fixture -ne 'test_mock' -or $browserResult.kind -ne 'real_browser_api' -or
            $browserResult.code_execution -ne 'disabled' -or $browserResult.phase -ne 'logout' -or
            $browserResult.write_total_verified -ne $true -or $browserResult.write_attempts_this_run -ne 9 -or
            $browserResult.completed_groups.Count -ne 5 -or $browserResult.errors.Count -ne 0 -or
            $browserResult.execution_requests.Count -ne 0) {
            throw 'Continuation requires a recorded logout-stage failure with five completed groups and the nine-PUT total verified.'
        }
        $database = [IO.Path]::GetFullPath($prior.database)
        $fixtureRoot = [IO.Path]::GetFullPath((Join-Path $root 'output/playwright')) + [IO.Path]::DirectorySeparatorChar
        if (-not $database.StartsWith($fixtureRoot, [StringComparison]::OrdinalIgnoreCase) -or
            [IO.Path]::GetExtension($database) -ne '.db' -or -not (Test-Path -LiteralPath $database) -or
            -not (Test-Path -LiteralPath ([IO.Path]::ChangeExtension($database, '.credentials.json')))) {
            throw 'Continuation requires the original isolated fixture and credentials under output/playwright.'
        }
    }
    if ($ApiPort -eq $WebPort -or $ApiPort -lt 1 -or $ApiPort -gt 65535 -or $WebPort -lt 1 -or $WebPort -gt 65535) {
        throw 'API and web ports must be different valid TCP ports.'
    }
    foreach ($port in @($ApiPort, $WebPort)) {
        if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw "Port $port is already in use." }
    }
    $pythonEnvs = (& conda env list --json | ConvertFrom-Json).envs
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read Miniconda environments.' }
    $environment = $pythonEnvs | Where-Object { (Split-Path -Leaf $_) -eq 'cpatheval' } | Select-Object -First 1
    if (-not $environment) { throw 'Miniconda cpatheval environment is required.' }
    $python = Join-Path $environment 'python.exe'
    $node = (Get-Command node -ErrorAction Stop).Source
    $frontend = Join-Path $root 'frontend'
    if (-not (Test-Path -LiteralPath (Join-Path $frontend 'node_modules/vite/bin/vite.js'))) {
        throw 'Install the locked frontend dependencies first.'
    }
    $env:PYTHONIOENCODING = 'utf-8'
    $stage = 'api_startup'
    Write-RunResult 'running'
    $apiArguments = @('tools/adaptive_preview.py', '--database', $database, '--port', $ApiPort)
    if ($ResumeEvidence) { $apiArguments += '--reuse' }
    $api = Start-Process -FilePath $python -ArgumentList $apiArguments `
        -WorkingDirectory (Join-Path $root 'backend') -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'api.stdout.log') -RedirectStandardError (Join-Path $evidence 'api.stderr.log')
    $processes += $api
    Wait-Http "http://127.0.0.1:$ApiPort/api/v1/health"
    $stage = 'web_startup'
    Write-RunResult 'running'
    $env:CPATHEVAL_API_PROXY = "http://127.0.0.1:$ApiPort"
    $web = Start-Process -FilePath $node -ArgumentList @('node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', $WebPort, '--strictPort') `
        -WorkingDirectory $frontend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'web.stdout.log') -RedirectStandardError (Join-Path $evidence 'web.stderr.log')
    $processes += $web
    Wait-Http "http://127.0.0.1:$WebPort"
    $env:CPATHEVAL_E2E_URL = "http://127.0.0.1:$WebPort"
    $env:CPATHEVAL_E2E_CREDENTIALS = [IO.Path]::ChangeExtension($database, '.credentials.json')
    $env:CPATHEVAL_E2E_BROWSER = $Browser
    $env:CPATHEVAL_E2E_EVIDENCE = $evidence
    $env:CPATHEVAL_E2E_RUN_ID = $runId
    $env:CPATHEVAL_E2E_PREVIOUS_EVIDENCE = $ResumeEvidence
    $stage = 'browser'
    Write-RunResult 'running'
    Push-Location $frontend
    try {
        & $node 'e2e/adaptive-reliability-acceptance.cjs' 2>&1 | Tee-Object -LiteralPath (Join-Path $evidence 'browser.log')
        if ($LASTEXITCODE -ne 0) { throw "Adaptive browser acceptance failed with exit $LASTEXITCODE" }
    } finally { Pop-Location }
} catch {
    Write-RunResult 'failed' $_.Exception.Message
    throw
} finally {
    $cleanupFailed = $false
    foreach ($process in $processes) {
        if (-not $process.HasExited) {
            Stop-Process -Id $process.Id -ErrorAction SilentlyContinue
            try { $process.WaitForExit(5000) | Out-Null } catch { }
            if (-not $process.HasExited) { $cleanupFailed = $true }
        }
    }
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    if ($cleanupFailed) {
        $stage = 'cleanup'
        Write-RunResult 'failed' 'An owned acceptance process did not stop.'
        throw 'An owned acceptance process did not stop; inspect the run before retrying.'
    }
}
$stage = 'completed'
Write-RunResult 'passed'
Write-Output "Adaptive reliability real-browser/API acceptance passed. Evidence: $evidence"
