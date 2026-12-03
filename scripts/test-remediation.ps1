param(
    [int]$ApiPort = 8523,
    [int]$WebPort = 8524,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome'
)
& (Join-Path $PSScriptRoot 'test-learning-followup.ps1') -ApiPort $ApiPort -WebPort $WebPort -Browser $Browser -Scenario remediation
