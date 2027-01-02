param($Setup, $NodeExe, $Scratch)
$ErrorActionPreference = 'Stop'
# All task commands below operate on an in-memory fixture. Never load ScheduledTasks.
Import-Module Microsoft.PowerShell.Management, Microsoft.PowerShell.Utility
$PSModuleAutoLoadingPreference = 'None'
$script:current = $null
$script:writes = 0
$script:dropUpdate = $false
$expectedName = 'Agent Harness Kit - Isolated Review Inbox'
function Get-ScheduledTask($TaskPath) {
    if ($TaskPath -ne '\') { throw 'Unexpected scope' }
    $script:current
}
function New-ScheduledTaskAction($Execute, $WorkingDirectory) {
    @{ Execute = $Execute; WorkingDirectory = $WorkingDirectory; Arguments = $null
       CimClass = @{ CimClassName = 'MSFT_TaskExecAction' } }
}
function New-ScheduledTaskPrincipal($UserId, $LogonType, $RunLevel) {
    @{ UserId = $UserId; LogonType = $LogonType; RunLevel = $RunLevel }
}
function New-ScheduledTaskTrigger([switch]$Once, $At, $RepetitionInterval) {
    if (!$Once -or !$At -or $RepetitionInterval.TotalSeconds -ne 60) { throw 'Unexpected schedule' }
    @{ Enabled = $true; Repetition = @{ Interval = 'PT1M' }; CimClass = @{ CimClassName = 'MSFT_TaskTimeTrigger' } }
}
function New-ScheduledTaskSettingsSet($MultipleInstances, [switch]$Hidden, $ExecutionTimeLimit) {
    if ($ExecutionTimeLimit.TotalMinutes -ne 25) { throw 'Unexpected timeout' }
    @{ Enabled = $true; MultipleInstances = $MultipleInstances; Hidden = $Hidden; ExecutionTimeLimit = 'PT25M' }
}
function Register-ScheduledTask($TaskName, $TaskPath, $Action, $Principal, $Trigger, $Settings) {
    if ($args -or $script:current -or $TaskPath -ne '\' -or $TaskName -ne $expectedName) { throw 'Unsafe create' }
    $script:writes++
    $script:current = @{ TaskName = $TaskName; Principal = $Principal; Actions = @($Action)
        Settings = $Settings; Triggers = @($Trigger) }
}
function Set-ScheduledTask($TaskName, $TaskPath, $Action) {
    if ($args -or $TaskPath -ne '\' -or $TaskName -ne $expectedName) { throw 'Expected action-only update' }
    $script:writes++
    if (!$script:dropUpdate) { $script:current.Actions = @($Action) }
}

$refused = $false
try { & $Setup -BuildOnly:$false -ReviewDirectory $Scratch -NodePath $NodeExe } catch { $refused = $true }
if (!$refused) { throw 'Missing explicit mode' }
. $Setup -BuildOnly -ReviewDirectory $Scratch -NodePath $NodeExe
if ($script:writes) { throw 'Build registered a task' }
Register-ReviewTask
Register-ReviewTask
$task = $script:current
if ($script:writes -ne 1 -or $task.Actions[0].Execute -ne (Join-Path $Scratch 'bin\review-windowless.exe') -or
    $task.Actions[0].Arguments -or $task.Actions[0].WorkingDirectory -ne $Scratch -or
    $task.Principal.UserId -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or
    $task.Principal.LogonType -ne 'Interactive' -or $task.Principal.RunLevel -ne 'Limited' -or
    $task.Settings.MultipleInstances -ne 'IgnoreNew' -or !$task.Settings.Hidden) { throw 'Wrong fresh task' }

$legacy = New-ScheduledTaskAction $NodeExe $Scratch
$legacy.Arguments = '"' + (Join-Path $Scratch 'bin\review-operator.mjs') + '" --once'
$task.Actions = @($legacy)
foreach ($case in @(
    @($legacy, 'Arguments', '--wrong'), @($legacy, 'Execute', 'other.exe'), @($legacy, 'WorkingDirectory', 'other'),
    @($task.Principal, 'UserId', 'S-1-5-18'), @($task.Principal, 'RunLevel', 'Highest'),
    @($task.Principal, 'LogonType', 'Password'), @($task.Settings, 'Enabled', $false),
    @($task.Settings, 'MultipleInstances', 'Parallel'), @($task.Triggers[0], 'Enabled', $false),
    @($task.Triggers[0].Repetition, 'Interval', 'PT2M'), @($task, 'Actions', @($legacy, $legacy))
)) {
    $object, $key, $value = $case
    $original = $object[$key]
    $object[$key] = $value
    $refused = $false
    try { Register-ReviewTask } catch { $refused = $true }
    if (!$refused -or $script:writes -ne 1) { throw "Wrongly accepted $key" }
    $object[$key] = $original
}
$script:dropUpdate = $true
$detected = $false
try { Register-ReviewTask } catch { $detected = $true }
if (!$detected -or $script:writes -ne 2) { throw 'Missing read-back check' }
$script:dropUpdate = $false
Register-ReviewTask
Register-ReviewTask
if ($script:writes -ne 3 -or $task.Actions[0].Execute -ne $launcher) { throw 'Expected one upgrade' }
Write-Output 'scheduler checks passed'
