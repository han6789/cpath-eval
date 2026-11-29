param(
    [string]$EvidenceRoot,
    [ValidateSet('all', 'worker', 'validation', 'markdown-import')][string]$Suite = 'all'
)
# Only creates a new, labelled test_mock container. Never reads .env or reuses a database.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runId = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
if (-not $EvidenceRoot) { $EvidenceRoot = Join-Path $root 'output/verification/postgres-isolation' }
$evidence = Join-Path $EvidenceRoot $runId
New-Item -ItemType Directory -Path $evidence | Out-Null
$nonce = [Guid]::NewGuid().ToString('N')
$name = 'cpatheval-test-mock-pg-' + $nonce
$database = 'test_mock_' + $nonce
$image = 'postgres:16-alpine'
$configPath = Join-Path $evidence 'postgres.credentials.json'
$envPath = Join-Path $evidence 'postgres.credentials.env'
$previousConfig = $env:CPATHEVAL_POSTGRES_ACCEPTANCE_CONFIG
$previousEncoding = $env:PYTHONIOENCODING
$containerId = $null
$attemptedContainer = $false
$testExit = $null
$testCount = 0
$failure = ''
$failureStage = $null
$cleanup = 'not_needed'
$credentialCleanup = 'pending'
$stage = 'preflight'
$imageIdentity = $null
$serverVersion = $null
$testTarget = switch ($Suite) {
    'worker' { 'postgres_acceptance/test_worker_claims.py' }
    'validation' { 'postgres_acceptance/test_problem_validation.py' }
    'markdown-import' { 'postgres_acceptance/test_markdown_import.py' }
    default { 'postgres_acceptance' }
}

function Invoke-FixtureDocker([string[]]$Arguments) {
    $oldPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $lines = @(& $script:docker @Arguments 2>&1 | ForEach-Object { "$_" })
        $exitCode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $oldPreference }
    return [pscustomobject]@{ exit_code = $exitCode; output = $lines }
}
function Write-Result([string]$Status) {
    [pscustomobject]@{
        run_id = $runId; status = $Status; stage = $script:stage; fixture = 'test_mock';
        kind = 'real_postgresql'; suite = $Suite; test_target = $testTarget;
        image = $image; image_identity = $script:imageIdentity;
        container_name = $name; container_id = $script:containerId; database = $database;
        postgres_version = $script:serverVersion; pytest_exit = $script:testExit; tests = $script:testCount;
        cleanup = $script:cleanup; credential_cleanup = $script:credentialCleanup;
        failure = $script:failure; failure_stage = $script:failureStage;
        external_models = 'not_called'; code_execution = 'disabled';
        updated_at = [DateTime]::UtcNow.ToString('o')
    } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $evidence 'results.json') -Encoding utf8
}
Write-Result 'running'
Write-Output "PostgreSQL test_mock evidence: $evidence"
try {
    $docker = (Get-Command docker -ErrorAction Stop).Source
    $server = Invoke-FixtureDocker @('version', '--format', '{{.Server.Version}}')
    if ($server.exit_code -ne 0) { throw 'Docker daemon is unavailable; no database was started.' }
    $pythonEnvs = (& conda env list --json | ConvertFrom-Json).envs
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read Miniconda environments.' }
    $environment = $pythonEnvs | Where-Object { (Split-Path -Leaf $_) -eq 'cpatheval' } | Select-Object -First 1
    if (-not $environment) { throw 'Miniconda cpatheval environment is required.' }
    $python = Join-Path $environment 'python.exe'
    $password = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
    @("POSTGRES_DB=$database", 'POSTGRES_USER=test_mock', "POSTGRES_PASSWORD=$password") |
        Set-Content -LiteralPath $envPath -Encoding ascii
    $stage = 'container_startup'
    Write-Result 'running'
    $attemptedContainer = $true
    $started = Invoke-FixtureDocker @('run', '--detach', '--name', $name,
        '--label', 'com.cpatheval.fixture=test_mock', '--label', "com.cpatheval.run-id=$runId",
        '--publish', '127.0.0.1::5432', '--env-file', $envPath,
        '--tmpfs', '/var/lib/postgresql/data:rw,size=268435456', '--memory', '512m', '--cpus', '2',
        '--pids-limit', '128', $image)
    $started.output | Set-Content -LiteralPath (Join-Path $evidence 'container-startup.log') -Encoding utf8
    if ($started.exit_code -ne 0) { throw 'Isolated PostgreSQL container failed to start; inspect container-startup.log.' }
    $containerId = $started.output | Where-Object { $_ -match '^[0-9a-f]{64}$' } | Select-Object -Last 1
    if (-not $containerId) { throw 'Docker did not return the new container identity.' }
    $identity = Invoke-FixtureDocker @('image', 'inspect', $image, '--format', '{{json .RepoDigests}} {{.Id}}')
    if ($identity.exit_code -ne 0) { throw 'Cannot record PostgreSQL image identity.' }
    $imageIdentity = $identity.output -join ' '
    $binding = Invoke-FixtureDocker @('port', $containerId, '5432/tcp')
    if ($binding.exit_code -ne 0 -or $binding.output.Count -ne 1 -or $binding.output[0] -notmatch '^127\.0\.0\.1:(\d+)$') {
        throw 'Fixture must expose one random loopback-only PostgreSQL port.'
    }
    $port = [int]$Matches[1]
    $stage = 'readiness'
    Write-Result 'running'
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        $ready = Invoke-FixtureDocker @('exec', $containerId, 'pg_isready', '-U', 'test_mock', '-d', $database)
        if ($ready.exit_code -eq 0) { break }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($ready.exit_code -ne 0) { throw 'Isolated PostgreSQL did not become ready within 60 seconds.' }
    $version = Invoke-FixtureDocker @('exec', $containerId, 'psql', '-At', '-U', 'test_mock', '-d', $database,
        '-c', 'SHOW server_version')
    if ($version.exit_code -ne 0) { throw 'Cannot verify the running PostgreSQL version.' }
    $serverVersion = $version.output -join ' '
    [pscustomobject]@{ fixture = 'test_mock'; host = '127.0.0.1'; port = $port; user = 'test_mock';
        password = $password; database = $database; run_id = $runId; container_id = $containerId } |
        ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding utf8
    $env:CPATHEVAL_POSTGRES_ACCEPTANCE_CONFIG = $configPath
    $env:PYTHONIOENCODING = 'utf-8'
    $stage = switch ($Suite) {
        'worker' { 'worker_claims' }
        'validation' { 'problem_validation' }
        'markdown-import' { 'markdown_import' }
        default { 'migrations_and_concurrency' }
    }
    Write-Result 'running'
    $xmlPath = Join-Path $evidence 'pytest.xml'
    $pytest = Start-Process -FilePath $python -ArgumentList @('-m', 'pytest', $testTarget, '-q', '-ra',
        '--tb=short', ('--junitxml="' + $xmlPath + '"')) -WorkingDirectory (Join-Path $root 'backend') `
        -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence 'pytest.stdout.log') `
        -RedirectStandardError (Join-Path $evidence 'pytest.stderr.log')
    if (-not $pytest.WaitForExit(180000)) {
        Stop-Process -Id $pytest.Id -ErrorAction SilentlyContinue
        throw 'Isolated PostgreSQL acceptance exceeded its 180-second limit.'
    }
    $pytest.Refresh()
    $testExit = $pytest.ExitCode
    [xml]$report = Get-Content -LiteralPath $xmlPath -Raw
    $cases = @($report.SelectNodes('//testcase'))
    $testCount = $cases.Count
    if ($testExit -ne 0) { throw 'PostgreSQL acceptance failed; inspect pytest logs and JUnit.' }
    if ($testCount -eq 0 -or @($report.SelectNodes('//testcase[failure or error or skipped]')).Count -ne 0) {
        throw 'PostgreSQL acceptance requires executed tests with zero failures, errors or skips.'
    }
} catch {
    $failure = $_.Exception.Message
    $failureStage = $stage
} finally {
    $stage = 'cleanup'
    try {
      if ($attemptedContainer) {
        $candidate = if ($containerId) { $containerId } else { $name }
        $labels = Invoke-FixtureDocker @('inspect', $candidate, '--format', '{{json .Config.Labels}}')
        if ($labels.exit_code -eq 0) {
            $owned = ($labels.output -join '') | ConvertFrom-Json
            if ($owned.'com.cpatheval.fixture' -eq 'test_mock' -and $owned.'com.cpatheval.run-id' -eq $runId) {
                $logs = Invoke-FixtureDocker @('logs', $candidate)
                $logs.output | Set-Content -LiteralPath (Join-Path $evidence 'postgres.log') -Encoding utf8
                $stopped = Invoke-FixtureDocker @('stop', '--time', '10', $candidate)
                $removed = Invoke-FixtureDocker @('rm', $candidate)
                $absent = Invoke-FixtureDocker @('inspect', $candidate, '--format', '{{.Id}}')
                if ($stopped.exit_code -eq 0 -and $removed.exit_code -eq 0 -and $absent.exit_code -ne 0 -and
                    (($absent.output -join ' ') -match 'No such (object|container)')) {
                    $cleanup = 'removed'
                } else { $cleanup = 'failed' }
            } else { $cleanup = 'ownership_mismatch' }
        } elseif (($labels.output -join ' ') -match 'No such (object|container)') {
            $cleanup = 'not_created'
        } else { $cleanup = 'unverified' }
      }
    } catch {
        $cleanup = 'failed'
        if (-not $failure) { $failure = 'Fixture container cleanup raised an error.'; $failureStage = 'cleanup' }
    } finally {
        $credentialCleanup = 'absent'
        foreach ($secretPath in @($envPath, $configPath)) {
            try {
                if (Test-Path -LiteralPath $secretPath) { Remove-Item -LiteralPath $secretPath }
                if (Test-Path -LiteralPath $secretPath) { throw 'Temporary credential file remains.' }
            } catch {
                $credentialCleanup = 'failed'
                if (-not $failure) { $failure = 'Temporary fixture credentials could not be removed.'; $failureStage = 'cleanup' }
            }
        }
        $env:CPATHEVAL_POSTGRES_ACCEPTANCE_CONFIG = $previousConfig
        $env:PYTHONIOENCODING = $previousEncoding
        $password = $null
    }
    if ($cleanup -in @('failed', 'ownership_mismatch', 'unverified')) {
        if (-not $failure) { $failure = 'Fixture cleanup could not be verified.'; $failureStage = 'cleanup' }
    }
    if ($failure -or $testExit -ne 0) {
        Write-Result 'failed'
    } else {
        $stage = 'completed'
        Write-Result 'passed'
    }
}
Get-Content -LiteralPath (Join-Path $evidence 'results.json')
if ($failure) { throw $failure }
