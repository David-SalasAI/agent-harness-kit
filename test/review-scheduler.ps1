param($Setup, $NodeExe, $Scratch)
$ErrorActionPreference = 'Stop'
# All task commands below operate on an in-memory fixture. Never load ScheduledTasks.
Import-Module Microsoft.PowerShell.Management, Microsoft.PowerShell.Utility
$PSModuleAutoLoadingPreference = 'None'
$script:current = $null
$script:other = $null
$script:xmlUser = $null
$script:writes = 0
$script:dropUpdate = $false
$expectedName = 'Agent Harness Kit - Isolated Review Inbox'
function Get-ScheduledTask($TaskPath, $ErrorAction) {
    if ($ErrorAction -ne 'Stop') { throw 'Unsafe task inventory' }
    if ($script:current) { $script:current }
    if ($script:other -and (!$TaskPath -or $TaskPath -eq $script:other.TaskPath)) { $script:other }
}
function Export-ScheduledTask($TaskPath, $TaskName, $ErrorAction) {
    if ($ErrorAction -ne 'Stop' -or $TaskPath -ne '\' -or $TaskName -ne $expectedName) { throw 'Wrong task export' }
    $user = $script:current.Principal.UserId
    if ($null -ne $script:xmlUser) { $user = $script:xmlUser }
    $user = [Security.SecurityElement]::Escape($user)
    "<Task xmlns='http://schemas.microsoft.com/windows/2004/02/mit/task'><Principals><Principal><UserId>$user</UserId></Principal></Principals></Task>"
}
function New-ScheduledTaskAction($Execute, $WorkingDirectory, $ErrorAction) {
    @{ Execute = $Execute; WorkingDirectory = $WorkingDirectory; Arguments = $null
       CimClass = @{ CimClassName = 'MSFT_TaskExecAction' } }
}
function New-ScheduledTaskPrincipal($UserId, $LogonType, $RunLevel, $ErrorAction) {
    @{ UserId = $UserId; LogonType = $LogonType; RunLevel = $RunLevel }
}
function New-ScheduledTaskTrigger([switch]$Once, $At, $RepetitionInterval, $ErrorAction) {
    if (!$Once -or !$At -or $RepetitionInterval.TotalSeconds -ne 60) { throw 'Unexpected schedule' }
    @{ Enabled = $true; Repetition = @{ Interval = 'PT1M' }; CimClass = @{ CimClassName = 'MSFT_TaskTimeTrigger' } }
}
function New-ScheduledTaskSettingsSet($MultipleInstances, [switch]$Hidden, $ExecutionTimeLimit,
    [switch]$StartWhenAvailable, [switch]$AllowStartIfOnBatteries, [switch]$DontStopIfGoingOnBatteries, $ErrorAction) {
    if ($ExecutionTimeLimit.TotalMinutes -ne 25 -or !$StartWhenAvailable -or !$AllowStartIfOnBatteries -or
        !$DontStopIfGoingOnBatteries) { throw 'Unexpected task settings' }
    @{ Enabled = $true; MultipleInstances = $MultipleInstances; Hidden = $Hidden; ExecutionTimeLimit = 'PT25M'
       StartWhenAvailable = $true; DisallowStartIfOnBatteries = $false; StopIfGoingOnBatteries = $false
       AllowHardTerminate = $true }
}
function Register-ScheduledTask($TaskName, $TaskPath, $Action, $Principal, $Trigger, $Settings, $ErrorAction) {
    if ($ErrorAction -ne 'Stop' -or $args -or $script:current -or $TaskPath -ne '\' -or $TaskName -ne $expectedName) {
        throw 'Unsafe create'
    }
    $script:writes++
    $script:current = @{ TaskName = $TaskName; TaskPath = $TaskPath; State = 'Ready'; Principal = $Principal; Actions = @($Action)
        Settings = $Settings; Triggers = @($Trigger) }
}
function Set-ScheduledTask($TaskName, $TaskPath, $Action, $ErrorAction) {
    if ($ErrorAction -ne 'Stop' -or $args -or $TaskPath -ne '\' -or $TaskName -ne $expectedName) {
        throw 'Expected action-only update'
    }
    $script:writes++
    $script:current.State = 'Running'
    if (!$script:dropUpdate) { $script:current.Actions = @($Action) }
}

$refused = $false
try { & $Setup -BuildOnly:$false -ReviewDirectory $Scratch -NodePath $NodeExe } catch { $refused = $true }
if (!$refused) { throw 'Missing explicit mode' }
$refused = $false
try { & $Setup -BuildOnly -ReviewDirectory '.\review' -NodePath $NodeExe } catch {
    $refused = $_.Exception.Message -match 'absolute local review directory'
}
if (!$refused) { throw 'Expected rejection of a relative build directory' }
. $Setup -BuildOnly -ReviewDirectory $Scratch -NodePath $NodeExe
if ($script:writes) { throw 'Build registered a task' }
function Assert-Refusal($Pattern, $Writes) {
    $message = ''
    try { Register-ReviewTask } catch { $message = $_.Exception.Message }
    if ($message -notmatch $Pattern -or $message -match 'private-argument' -or $script:writes -ne $Writes) {
        throw "Expected refusal matching $Pattern with $Writes writes"
    }
}
$legacy = New-ScheduledTaskAction $NodeExe $Scratch
$legacy.Arguments = '"' + (Join-Path $Scratch 'bin\review-operator.mjs') + '" --once'
$unrelated = New-ScheduledTaskAction 'other.exe' $Scratch
$wrapper = New-ScheduledTaskAction 'wrapper.exe' $Scratch
$wrapper.Arguments = 'private-argument "' + $launcher.ToUpperInvariant() + '"'
$relative = New-ScheduledTaskAction $NodeExe $Scratch
$relative.Arguments = 'private-argument .\bin\REVIEW-operator.mjs --once'
$homeWrapper = New-ScheduledTaskAction 'powershell.exe' $Scratch
$homeWrapper.Arguments = '-Command & "$HOME\.local\share\agent-harness-kit\review\bin\review-windowless.exe"'
$env:REVIEW_TEST_SCRIPT = 'review-operator.mjs'
$expanded = New-ScheduledTaskAction $NodeExe $Scratch
$expanded.Arguments = 'bin\%REVIEW_TEST_SCRIPT% --once'
foreach ($duplicate in @($legacy, $wrapper, (New-ScheduledTaskAction $launcher $Scratch),
    $relative, $homeWrapper, $expanded, (New-ScheduledTaskAction 'C:\FIXTUR~1\REVIEW~1\bin\REVIEW-WINDOWLESS.EXE' $Scratch))) {
    $script:other = @{ TaskPath = '\Archive\'; TaskName = 'Old schedule'; Actions = @($unrelated, $duplicate) }
    Assert-Refusal 'another scheduled task' 0
}
$script:other = @{ TaskPath = '\'; TaskName = 'Unrelated'; Actions = @($unrelated) }
Register-ReviewTask
Register-ReviewTask
$task = $script:current
if ($script:writes -ne 1 -or $task.Actions[0].Execute -ne (Join-Path $Scratch 'bin\review-windowless.exe') -or
    $task.Actions[0].Arguments -or $task.Actions[0].WorkingDirectory -ne $Scratch -or
    $task.Principal.UserId -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or
    $task.Principal.LogonType -ne 'Interactive' -or $task.Principal.RunLevel -ne 'Limited' -or
    $task.Settings.MultipleInstances -ne 'IgnoreNew' -or !$task.Settings.Hidden) { throw 'Wrong fresh task' }

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$task.Principal.UserId = $identity.Name.Split('\')[-1]
$script:xmlUser = $identity.User.Value
Register-ReviewTask
$script:xmlUser = $identity.Name
Register-ReviewTask
foreach ($user in @('S-1-5-18', $task.Principal.UserId, '', '.\nonexistent-review-user')) {
    $script:xmlUser = $user
    Assert-Refusal 'principal' 1
}
$script:xmlUser = $null
$task.Principal.UserId = $identity.User.Value
$task.Actions = @($legacy)
$script:other = @{ TaskPath = '\'; TaskName = 'Legacy'; Actions = @($legacy) }
Assert-Refusal 'another scheduled task' 1
$script:other = $null
foreach ($case in @(
    @($legacy, 'Arguments', '--wrong'), @($legacy, 'Execute', 'other.exe'), @($legacy, 'WorkingDirectory', 'other'),
    @($task.Principal, 'UserId', 'S-1-5-18'), @($task.Principal, 'RunLevel', 'Highest'),
    @($task.Principal, 'LogonType', 'Password'), @($task.Settings, 'Enabled', $false),
    @($task, 'State', 'Running'), @($task, 'State', 'Queued'),
    @($task.Settings, 'StartWhenAvailable', $false), @($task.Settings, 'DisallowStartIfOnBatteries', $true),
    @($task.Settings, 'StopIfGoingOnBatteries', $true), @($task.Settings, 'AllowHardTerminate', $false),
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
Assert-Refusal 'may be active' 2
$task.State = 'Ready'
$script:dropUpdate = $false
Register-ReviewTask
Assert-Refusal 'idle' 3
$task.State = 'Ready'
Register-ReviewTask
if ($script:writes -ne 3 -or $task.Actions[0].Execute -ne $launcher) { throw 'Expected one upgrade' }
Write-Output 'scheduler checks passed'
