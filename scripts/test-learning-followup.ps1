param(
    [int]$ApiPort = 8022,
    [int]$WebPort = 5184,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome',
    [ValidateSet('followup', 'teacher-profile', 'teaching-tasks', 'interventions', 'remediation')][string]$Scenario = 'followup'
)
# Real browser/API acceptance in a new test_mock database; no worker or judge.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$frontend = Join-Path $root 'frontend'
$backend = Join-Path $root 'backend'
$runId = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$stageFolder = switch ($Scenario) {
    'teacher-profile' { 'optimization-stage3a' }
    'teaching-tasks' { 'optimization-stage3b' }
    'interventions' { 'optimization-stage4' }
    'remediation' { 'optimization-stage5a' }
    default { 'optimization-stage2' }
}
$browserScript = switch ($Scenario) {
    'teacher-profile' { 'e2e/teacher-profile-acceptance.cjs' }
    'teaching-tasks' { 'e2e/teaching-tasks-acceptance.cjs' }
    'interventions' { 'e2e/intervention-acceptance.cjs' }
    'remediation' { 'e2e/remediation-acceptance.cjs' }
    default { 'e2e/learning-followup-acceptance.cjs' }
}
$evidence = Join-Path $root ('output/playwright/' + $stageFolder + '/' + $runId)
New-Item -ItemType Directory -Path $evidence | Out-Null
$database = Join-Path $evidence 'test_mock_learning_followup.db'
$credentialFile = [IO.Path]::ChangeExtension($database, '.credentials.json')
$ownedProcesses = @()
$environmentNames = @('CPATHEVAL_API_PROXY', 'CPATHEVAL_E2E_URL', 'CPATHEVAL_E2E_CREDENTIALS',
    'CPATHEVAL_E2E_BROWSER', 'CPATHEVAL_E2E_EVIDENCE', 'CPATHEVAL_E2E_RUN_ID', 'PYTHONIOENCODING')
$previousEnvironment = @{}
foreach ($name in $environmentNames) {
    $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
function Write-RunResult([string]$Status, [string]$Stage, [string]$Failure = '') {
    $script:acceptanceStage = $Stage
    $result = @{run_id = $runId; status = $Status; stage = $Stage; database = $database;
        fixture = 'test_mock'; browser = $Browser; scenario = $Scenario; judge0 = 'disabled'; worker = 'not_started';
        updated_at = [DateTime]::UtcNow.ToString('o')}
    if ($Failure) { $result.failure = $Failure }
    $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'run-results.json') -Encoding utf8
}
function Wait-Http([string]$Url, $Process) {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    $lastStatus = 'no response'
    do {
        if ($Process.HasExited) { throw 'An owned service exited during startup; inspect this run logs.' }
        try {
            $response = Invoke-WebRequest -Uri $Url -TimeoutSec 3 -UseBasicParsing
            $lastStatus = "HTTP $($response.StatusCode)"
            if ($response.StatusCode -eq 200) { return }
        } catch {
            $statusCode = $_.Exception.Response.StatusCode.value__
            $lastStatus = if ($statusCode) { "HTTP $statusCode" } else { $_.Exception.GetType().Name }
        }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Service failed to become ready: $Url ($lastStatus); inspect this run logs."
}
function Stop-OwnedProcess($Process) {
    if (-not $Process.HasExited) {
        Stop-Process -InputObject $Process -ErrorAction Stop
        $Process.WaitForExit(5000) | Out-Null
        if (-not $Process.HasExited) { throw 'An owned acceptance process did not stop.' }
    }
}
Write-RunResult 'running' 'preflight'
Write-Output "Learning follow-up evidence for this run: $evidence"
try {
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
    Push-Location $frontend
    try {
        & $node --check $browserScript
        if ($LASTEXITCODE -ne 0) { throw 'Learning follow-up browser script failed syntax checking.' }
    } finally { Pop-Location }
    Write-RunResult 'running' 'api_startup'
    $env:PYTHONIOENCODING = 'utf-8'
    $previewArguments = @('tools/adaptive_preview.py', '--database', ('"' + $database + '"'), '--port', $ApiPort)
    if ($Scenario -in @('teacher-profile', 'teaching-tasks', 'interventions', 'remediation')) { $previewArguments += '--teacher-profiles' }
    if ($Scenario -eq 'remediation') { $previewArguments += '--remediation' }
    $api = Start-Process -FilePath $python -ArgumentList $previewArguments -WorkingDirectory $backend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'api.stdout.log') -RedirectStandardError (Join-Path $evidence 'api.stderr.log')
    $ownedProcesses += @{role = 'api'; process = $api}
    Wait-Http "http://127.0.0.1:$ApiPort/api/v1/health" $api
    if (-not (Test-Path -LiteralPath $credentialFile)) { throw 'The new fixture did not create this run credentials.' }
    Write-RunResult 'running' 'web_startup'
    $env:CPATHEVAL_API_PROXY = "http://127.0.0.1:$ApiPort"
    $web = Start-Process -FilePath $node -ArgumentList @('node_modules/vite/bin/vite.js', '--host', '127.0.0.1',
        '--port', $WebPort, '--strictPort') -WorkingDirectory $frontend -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $evidence 'web.stdout.log') -RedirectStandardError (Join-Path $evidence 'web.stderr.log')
    $ownedProcesses += @{role = 'web'; process = $web}
    Wait-Http "http://127.0.0.1:$WebPort" $web
    $env:CPATHEVAL_E2E_URL = "http://127.0.0.1:$WebPort"
    $env:CPATHEVAL_E2E_CREDENTIALS = $credentialFile
    $env:CPATHEVAL_E2E_BROWSER = $Browser
    $env:CPATHEVAL_E2E_EVIDENCE = $evidence
    $env:CPATHEVAL_E2E_RUN_ID = $runId
    Write-RunResult 'running' 'browser'
    Push-Location $frontend
    try {
        & $node $browserScript
        if ($LASTEXITCODE -ne 0) { throw "Browser acceptance failed with exit $LASTEXITCODE" }
    } finally { Pop-Location }
} catch {
    Write-RunResult 'failed' $acceptanceStage $_.Exception.Message
    throw
} finally {
    $cleanupIssues = @()
    $processCleanup = @()
    foreach ($owned in $ownedProcesses) {
        try { Stop-OwnedProcess $owned.process } catch { $cleanupIssues += 'An owned service did not stop.' }
        $processCleanup += @{role = $owned.role; pid = $owned.process.Id; stopped = $owned.process.HasExited}
    }
    # Delete this run's exact generated credentials only. Keep DB/logs/screenshots.
    if (Test-Path -LiteralPath $credentialFile) {
        try { Remove-Item -LiteralPath $credentialFile -Force -ErrorAction Stop }
        catch { $cleanupIssues += 'This run temporary credentials could not be removed.' }
    }
    foreach ($name in $environmentNames) {
        [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
    }
    $credentialsAbsent = -not (Test-Path -LiteralPath $credentialFile)
    @{run_id = $runId; processes = $processCleanup; credentials_absent = $credentialsAbsent;
        environment_restored = $true; database_retained = (Test-Path -LiteralPath $database);
        issues = $cleanupIssues; updated_at = [DateTime]::UtcNow.ToString('o')} |
        ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $evidence 'cleanup.json') -Encoding utf8
    if ($cleanupIssues.Count) {
        Write-RunResult 'failed' 'cleanup' ($cleanupIssues -join ' ')
        throw 'Acceptance cleanup incomplete; inspect this run cleanup.json before retrying.'
    }
}
Write-RunResult 'passed' 'completed'
Write-Output "Real browser/API learning follow-up acceptance passed. Evidence: $evidence"
