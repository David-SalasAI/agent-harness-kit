# Run only after the owner has prepared the private operator. No installer calls this script.
[CmdletBinding(DefaultParameterSetName = 'Register')]
param(
    [Parameter(Mandatory)][string]$NodePath,
    [Parameter(Mandatory, ParameterSetName = 'Register')][switch]$Register,
    [Parameter(Mandatory, ParameterSetName = 'Build')][switch]$BuildOnly,
    [Parameter(Mandatory, ParameterSetName = 'Build')][string]$ReviewDirectory
)
$ErrorActionPreference = 'Stop'

function Assert-ReviewPath([string]$Path, [bool]$Directory) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -ne $Directory -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Expected an ordinary local installation path.'
    }
}

function Assert-ReviewLauncher([string]$Path) {
    # Any argument must return 64 before starting Node or inspecting the inbox.
    $probe = [Diagnostics.Process]::Start($Path, '--self-check')
    try {
        if (!$probe.WaitForExit(10000)) {
            $probe.Kill()
            $probe.WaitForExit()
            throw 'Launcher self-check timed out.'
        }
        if ($probe.ExitCode -ne 64) { throw 'Launcher self-check failed.' }
    } finally {
        $probe.Dispose()
    }
}

function Install-ReviewLauncher {
    $source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'review-windowless.cs'))
    # Keep the same build stamp across package and checkout line endings.
    $source = $source.Replace("`r`n", "`n").TrimEnd() + [Environment]::NewLine
    $source = $source.Replace('__NODE_PATH__', $NodePath)
    $hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($source))
    $id = [BitConverter]::ToString($hash).Replace('-', '')
    if (Test-Path -LiteralPath $launcher) {
        Assert-ReviewPath $launcher $false
        $stamp = [Diagnostics.FileVersionInfo]::GetVersionInfo($launcher).Comments
        if ($stamp -cne "agent-harness-kit review launcher $id") {
            throw 'Unexpected existing launcher or changed build inputs. Inspect the private installation.'
        }
        Assert-ReviewLauncher $launcher
        return
    }

    $compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
    $temp = Join-Path $bin ([IO.Path]::GetRandomFileName())
    $cs = "$temp.cs"
    $exe = "$temp.exe"
    try {
        [IO.File]::WriteAllText($cs, $source.Replace('__BUILD_ID__', $id), [Text.Encoding]::UTF8)
        & $compiler /nologo /target:winexe "/out:$exe" $cs
        if ($LASTEXITCODE -ne 0) { throw 'Failed to compile the review launcher.' }
        Assert-ReviewLauncher $exe
        [IO.File]::Move($exe, $launcher)
    } finally {
        [IO.File]::Delete($cs)
        [IO.File]::Delete($exe)
    }
}

function Assert-ReviewPrincipal([string]$Sid) {
    # The cmdlet can abbreviate a domain or cloud account to a bare name.
    try {
        [xml]$xml = Export-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction Stop
        $principals = @($xml.Task.Principals.Principal)
        if ($principals.Count -ne 1) { throw 'Ambiguous principal.' }
        $user = [string]$principals[0].UserId
        if ($user -match '^[^\\]+\\[^\\]+$') {
            $user = ([Security.Principal.NTAccount]$user).Translate([Security.Principal.SecurityIdentifier]).Value
        }
        if ($user -ne $Sid) { throw 'Unexpected principal.' }
    } catch {
        throw 'Cannot verify the exported review task principal against the signed-in user.'
    }
}

function Get-ReviewTaskChange($Task, [string]$Sid, [switch]$AfterWrite) {
    if ($null -eq $Task) { return 'Create' }
    if ($Task.State -ne 'Ready' -and !($AfterWrite -and $Task.State -eq 'Running')) {
        throw 'Wait for the enabled review task to be idle before setup.'
    }
    if ($Task.Actions.Count -ne 1 -or $Task.Triggers.Count -ne 1) {
        throw 'Expected a single review task action and trigger.'
    }
    Assert-ReviewPrincipal $Sid
    $trigger = $Task.Triggers[0]
    $action = $Task.Actions[0]
    if ($Task.Principal.LogonType -ne 'Interactive' -or
        $Task.Principal.RunLevel -ne 'Limited' -or !$Task.Settings.Enabled -or !$trigger.Enabled -or
        $action.CimClass.CimClassName -ne 'MSFT_TaskExecAction' -or
        $action.WorkingDirectory -ne $ReviewDirectory -or
        $trigger.CimClass.CimClassName -ne 'MSFT_TaskTimeTrigger' -or
        $trigger.Repetition.Interval -ne 'PT1M' -or $trigger.Repetition.Duration -or $trigger.EndBoundary -or
        $Task.Settings.MultipleInstances -ne 'IgnoreNew' -or
        !$Task.Settings.StartWhenAvailable -or $Task.Settings.DisallowStartIfOnBatteries -or
        $Task.Settings.StopIfGoingOnBatteries -or !$Task.Settings.AllowHardTerminate -or
        $Task.Settings.ExecutionTimeLimit -ne 'PT25M' -or !$Task.Settings.Hidden) {
        throw 'Unexpected or disabled review task configuration. Check the account, schedule and settings.'
    }
    if ($action.Execute -eq $launcher -and !$action.Arguments) { return 'Keep' }
    if ($action.Execute -eq $NodePath -and $action.Arguments -ceq ('"' + $operator + '" --once')) {
        return 'Upgrade'
    }
    throw 'Unexpected review task action. Check the executable, arguments and working directory.'
}

function Get-ReviewTask {
    $current = $null
    foreach ($task in Get-ScheduledTask -ErrorAction Stop) {
        if ($task.TaskPath -eq '\' -and $task.TaskName -eq $name) {
            $current = $task
            continue
        }
        foreach ($action in $task.Actions) {
            # Match names even when a wrapper or working directory supplies the path.
            $command = "$($action.Execute) $($action.Arguments)"
            $pattern = 'review-operator\.mjs|review-windowless\.exe'
            if ($command -imatch $pattern -or [Environment]::ExpandEnvironmentVariables($command) -imatch $pattern) {
                throw 'Another scheduled task mentions a review executable or script. Reconcile schedules before setup.'
            }
        }
    }
    return $current
}

function Register-ReviewTask {
    $name = 'Agent Harness Kit - Isolated Review Inbox'
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $change = Get-ReviewTaskChange (Get-ReviewTask) $sid
    Install-ReviewLauncher
    if ($change -eq 'Keep') { return }
    $action = New-ScheduledTaskAction -Execute $launcher -WorkingDirectory $ReviewDirectory -ErrorAction Stop
    if ($change -eq 'Create') {
        $principal = New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited -ErrorAction Stop
        $minute = New-TimeSpan -Minutes 1
        $trigger = New-ScheduledTaskTrigger -Once -At ((Get-Date) + $minute) -RepetitionInterval $minute -ErrorAction Stop
        $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -Hidden -StartWhenAvailable `
            -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 25) -ErrorAction Stop
    }
    if ((Get-ReviewTaskChange (Get-ReviewTask) $sid) -ne $change) {
        throw 'Review task changed during setup. Inspect it before continuing.'
    }
    try {
        if ($change -eq 'Upgrade') {
            Set-ScheduledTask -TaskPath '\' -TaskName $name -Action $action -ErrorAction Stop | Out-Null
        } else {
            Register-ScheduledTask -TaskPath '\' -TaskName $name -Action $action -Principal $principal `
                -Trigger $trigger -Settings $settings -ErrorAction Stop | Out-Null
        }
        if ((Get-ReviewTaskChange (Get-ReviewTask) $sid -AfterWrite) -ne 'Keep') { throw 'Unexpected task after setup.' }
    } catch {
        throw 'Review task change could not be verified. The task may be active. Inspect Task Scheduler before retrying.'
    }
}

if ($PSVersionTable.PSEdition -ne 'Desktop' -or (!$Register -and !$BuildOnly)) {
    throw 'Use Windows PowerShell with -Register or -BuildOnly.'
}
if ($NodePath -notmatch '^[a-z]:\\' -or [IO.Path]::GetFullPath($NodePath) -ne $NodePath -or
    [IO.Path]::GetFileName($NodePath) -ne 'node.exe') {
    throw 'Supply an approved absolute path to node.exe.'
}
Assert-ReviewPath $NodePath $false
if ($Register) {
    $ReviewDirectory = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.local\share\agent-harness-kit\review'
} elseif ($ReviewDirectory -notmatch '^[a-z]:\\') {
    throw 'Supply an absolute local review directory.'
}
$bin = Join-Path $ReviewDirectory 'bin'
$operator = Join-Path $bin 'review-operator.mjs'
$launcher = Join-Path $bin 'review-windowless.exe'
Assert-ReviewPath $ReviewDirectory $true
Assert-ReviewPath $bin $true
Assert-ReviewPath $operator $false
Assert-ReviewPath (Join-Path $ReviewDirectory 'policy.json') $false
Assert-ReviewPath (Join-Path $ReviewDirectory 'inbox') $true
if ($BuildOnly) {
    Install-ReviewLauncher
    return
}

Register-ReviewTask
Write-Output 'Review task action verified.'
