param(
    [int]$ApiPort = 8023,
    [int]$WebPort = 5185,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome'
)
& (Join-Path $PSScriptRoot 'test-learning-followup.ps1') -Scenario 'teacher-profile' -ApiPort $ApiPort -WebPort $WebPort -Browser $Browser
