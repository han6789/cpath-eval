param(
    [int]$ApiPort = 8025,
    [int]$WebPort = 5187,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome'
)
& (Join-Path $PSScriptRoot 'test-learning-followup.ps1') -Scenario 'interventions' -ApiPort $ApiPort -WebPort $WebPort -Browser $Browser
