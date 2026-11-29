# test_mock preflight regression; does not start a service or read Judge0 settings.
$ErrorActionPreference = 'Stop'
$runner = Join-Path $PSScriptRoot 'test-product.ps1'
$temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
$temporary = Join-Path $temporaryRoot ('cpatheval-test_mock-runner-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temporary | Out-Null
try {
    $earlier = Join-Path $temporary 'earlier'
    New-Item -ItemType Directory -Path $earlier | Out-Null
    '{"run_id":"earlier","status":"passed"}' | Set-Content -LiteralPath (Join-Path $earlier 'run-results.json') -Encoding utf8
    for ($index = 0; $index -lt 2; $index++) {
        $rejected = $false
        try { & $runner -ApiPort 0 -EvidenceRoot $temporary } catch {
            if ($_.Exception.Message -notmatch 'different valid TCP ports') { throw }
            $rejected = $true
        }
        if (-not $rejected) { throw 'Invalid ports must fail before any service starts.' }
    }
    $runs = @(Get-ChildItem -LiteralPath $temporary -Directory | Where-Object Name -ne 'earlier')
    if ($runs.Count -ne 2) { throw 'Each invocation must create a separate evidence directory.' }
    foreach ($run in $runs) {
        $result = Get-Content -LiteralPath (Join-Path $run.FullName 'run-results.json') -Raw | ConvertFrom-Json
        if ($result.status -ne 'failed' -or $result.stage -ne 'preflight') { throw 'Startup failure was not recorded.' }
        if (Test-Path -LiteralPath (Join-Path $run.FullName 'api.stdout.log')) { throw 'Preflight must not start API.' }
    }
    $prior = Get-Content -LiteralPath (Join-Path $earlier 'run-results.json') -Raw | ConvertFrom-Json
    if ($prior.status -ne 'passed') { throw 'An earlier run was overwritten.' }
    Write-Output 'test_mock runner preflight: 2 failed runs recorded separately; earlier evidence preserved.'
} finally {
    $resolved = [IO.Path]::GetFullPath($temporary)
    if ((Split-Path -Parent $resolved) -ne $temporaryRoot -or (Split-Path -Leaf $resolved) -notlike 'cpatheval-test_mock-runner-*') {
        throw 'Refusing cleanup outside the owned temporary test directory.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
