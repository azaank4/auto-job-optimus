# Registers a Windows Task Scheduler task that runs one auto-apply-agent pass every N minutes, as you, only while you are logged on
# (the browser needs your desktop session when it runs headed). Remove it with: Unregister-ScheduledTask -TaskName auto-apply-agent
param([int]$Minutes = 30)
$ErrorActionPreference = 'Stop'
$node = (Get-Command node).Source
$cli = Join-Path (Split-Path -Parent $PSScriptRoot) 'bin/autoapply.js'
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$cli`" run" -WorkingDirectory (Split-Path -Parent $PSScriptRoot)
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes $Minutes)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 40)
Register-ScheduledTask -TaskName 'auto-apply-agent' -Action $action -Trigger $trigger -Settings $settings -Description 'auto-apply-agent: one job application pass' -Force | Out-Null
Write-Host "Registered: auto-apply-agent every $Minutes minutes."
