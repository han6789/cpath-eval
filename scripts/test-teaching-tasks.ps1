param(
    [int]$ApiPort = 8024,
    [int]$WebPort = 5186,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome'
)
& (Join-Path $PSScriptRoot 'test-learning-followup.ps1') -Scenario 'teaching-tasks' -ApiPort $ApiPort -WebPort $WebPort -Browser $Browser
