param(
    [int]$ApiPort = 8024,
    [int]$WebPort = 5186,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome',
    [string]$EvidenceRoot,
    [string]$ResumeEvidence
)
# Real browser/API across two independent teacher contexts and one student context.
# No model, embedding, worker, Judge0, response interception or code execution.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$frontend = Join-Path $root 'frontend'
$backend = Join-Path $root 'backend'
$runId = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
if (-not $EvidenceRoot) { $EvidenceRoot = Join-Path $root 'output/playwright/lesson-working-drafts' }
$evidence = Join-Path $EvidenceRoot $runId
New-Item -ItemType Directory -Path $evidence | Out-Null
$database = Join-Path $root ('output/playwright/lesson-working-drafts-acceptance-' + [Guid]::NewGuid().ToString('N') + '.db')
$processes = @()
$names = @('CPATHEVAL_API_PROXY', 'CPATHEVAL_E2E_URL', 'CPATHEVAL_E2E_CREDENTIALS',
           'CPATHEVAL_E2E_BROWSER', 'CPATHEVAL_E2E_EVIDENCE', 'CPATHEVAL_E2E_RUN_ID',
           'CPATHEVAL_E2E_PREVIOUS_EVIDENCE', 'PYTHONIOENCODING')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
function Write-RunResult([string]$Status, [string]$Stage, [string]$Failure = '') {
    $script:acceptanceStage = $Stage
    $result = @{ run_id = $runId; status = $Status; stage = $Stage; database = $database;
                 kind = 'real_browser_api'; fixture = 'test_mock'; suite = 'lesson_working_drafts'; code_execution = 'disabled';
                 updated_at = [DateTime]::UtcNow.ToString('o');
                 owned_process_ids = @($processes | ForEach-Object { $_.Id }) }
    if ($Failure) { $result.failure = $Failure }
    if ($ResumeEvidence) { $result.previous_evidence = $ResumeEvidence }
    $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'run-results.json') -Encoding utf8
}
Write-RunResult 'running' 'preflight'
Write-Output "Lesson working-draft acceptance evidence for this run: $evidence"
function Wait-Http([string]$Url) {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        try {
            $response = Invoke-WebRequest -Uri $Url -TimeoutSec 3
            if ($response.StatusCode -eq 200) { return }
        } catch { }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Service failed to become ready: $Url; inspect this run's acceptance logs."
}
try {
    if ($ResumeEvidence) {
        $ResumeEvidence = (Resolve-Path -LiteralPath $ResumeEvidence).Path
        $prior = Get-Content -LiteralPath (Join-Path $ResumeEvidence 'run-results.json') -Raw | ConvertFrom-Json
        if ($prior.status -ne 'failed' -or $prior.fixture -ne 'test_mock' -or $prior.suite -ne 'lesson_working_drafts' -or
            $prior.kind -ne 'real_browser_api' -or $prior.code_execution -ne 'disabled') {
            throw 'Continuation requires a retained failed real-browser test_mock run with execution disabled.'
        }
        $database = [IO.Path]::GetFullPath($prior.database)
        $fixtureRoot = [IO.Path]::GetFullPath((Join-Path $root 'output/playwright')) + [IO.Path]::DirectorySeparatorChar
        if (-not $database.StartsWith($fixtureRoot, [StringComparison]::OrdinalIgnoreCase) -or
            [IO.Path]::GetExtension($database) -ne '.db' -or -not (Test-Path -LiteralPath $database)) {
            throw 'Continuation database must be an existing isolated .db under output/playwright.'
        }
        if (-not (Test-Path -LiteralPath ([IO.Path]::ChangeExtension($database, '.credentials.json')))) {
            throw 'Continuation fixture credentials are missing.'
        }
    }
    if ($ApiPort -eq $WebPort -or $ApiPort -lt 1 -or $ApiPort -gt 65535 -or $WebPort -lt 1 -or $WebPort -gt 65535) {
        throw 'API and web ports must be different valid TCP ports.'
    }
    foreach ($port in @($ApiPort, $WebPort)) {
        if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
            throw "Port $port is already in use; choose another test port."
        }
    }
    $pythonEnvs = (& conda env list --json | ConvertFrom-Json).envs
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read Miniconda environments.' }
    $environment = $pythonEnvs | Where-Object { (Split-Path -Leaf $_) -eq 'cpatheval' } | Select-Object -First 1
    if (-not $environment) { throw 'Miniconda cpatheval environment is required.' }
    $python = Join-Path $environment 'python.exe'
    $node = (Get-Command node -ErrorAction Stop).Source
    if (-not (Test-Path -LiteralPath (Join-Path $frontend 'node_modules/vite/bin/vite.js'))) {
        throw 'Install the frontend locked dependencies before running acceptance.'
    }
    Write-RunResult 'running' 'api_startup'
    $env:PYTHONIOENCODING = 'utf-8'
    $apiArguments = @('tools/adaptive_preview.py', '--database', $database, '--port', $ApiPort, '--lesson-resources')
    if ($ResumeEvidence) { $apiArguments += '--reuse' }
    $api = Start-Process -FilePath $python -ArgumentList $apiArguments -WorkingDirectory $backend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'api.stdout.log') -RedirectStandardError (Join-Path $evidence 'api.stderr.log')
    $processes += $api
    Wait-Http "http://127.0.0.1:$ApiPort/api/v1/health"
    Write-RunResult 'running' 'web_startup'
    $env:CPATHEVAL_API_PROXY = "http://127.0.0.1:$ApiPort"
    $web = Start-Process -FilePath $node -ArgumentList @('node_modules/vite/bin/vite.js', '--host', '127.0.0.1',
        '--port', $WebPort, '--strictPort') -WorkingDirectory $frontend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'web.stdout.log') -RedirectStandardError (Join-Path $evidence 'web.stderr.log')
    $processes += $web
    Wait-Http "http://127.0.0.1:$WebPort"
    $env:CPATHEVAL_E2E_URL = "http://127.0.0.1:$WebPort"
    $env:CPATHEVAL_E2E_CREDENTIALS = [IO.Path]::ChangeExtension($database, '.credentials.json')
    $env:CPATHEVAL_E2E_BROWSER = $Browser
    $env:CPATHEVAL_E2E_EVIDENCE = $evidence
    $env:CPATHEVAL_E2E_RUN_ID = $runId
    $env:CPATHEVAL_E2E_PREVIOUS_EVIDENCE = $ResumeEvidence
    Write-RunResult 'running' 'browser'
    Push-Location $frontend
    try {
        & $node 'e2e/lesson-working-drafts-acceptance.cjs'
        if ($LASTEXITCODE -ne 0) { throw "Lesson working-draft browser acceptance failed with exit $LASTEXITCODE" }
    } finally { Pop-Location }
} catch {
    Write-RunResult 'failed' $acceptanceStage $_.Exception.Message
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
        Write-RunResult 'failed' 'cleanup' 'An owned acceptance process did not stop.'
        throw 'An owned acceptance process did not stop; inspect this run before retrying.'
    }
}
Write-RunResult 'passed' 'completed'
Write-Output "Real lesson working-draft browser/API acceptance passed; model and code execution disabled. Evidence: $evidence"
