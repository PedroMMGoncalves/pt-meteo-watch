# Daily download of SNIRH on a Windows computer in Portugal. It can be run again at any time.
# Needs Python 3.11 or newer, Git, and permission to push to the repository.
# The task runs the copy of the scripts made here, in the folder "program". What changes on GitHub
# later does not run on this computer: to update the program, read the changes and run this again.
# To remove it: Unregister-ScheduledTask "PT Meteo Watch SNIRH", and delete the folder below.
param([string]$Time = "10:30", [string]$Email = "")  # Email: the author of the commits, public
$ErrorActionPreference = "Stop"
$url = "https://github.com/PedroMMGoncalves/pt-meteo-watch.git"
$folder = Join-Path $env:LOCALAPPDATA "pt-meteo-watch-snirh"
$clone = Join-Path $folder "repo"
$program = Join-Path $folder "program"
$name = "PT Meteo Watch SNIRH"

$python = (& python -c "import sys; assert sys.version_info >= (3, 11); print(sys.executable)")
if ($LASTEXITCODE) { throw "Python 3.11 or newer is needed" }
$pythonw = Join-Path (Split-Path $python) "pythonw.exe"
if (-not (Test-Path $pythonw)) { throw "pythonw.exe is missing beside $python" }

if (-not (Test-Path (Join-Path $clone ".git"))) {
    New-Item -ItemType Directory -Force $folder | Out-Null
    git clone -q --depth 1 --filter=blob:none --sparse --branch main $url $clone
    if ($LASTEXITCODE) { throw "The clone failed" }
}
git -C $clone sparse-checkout set data/snirh   # only data, no scripts
if ($LASTEXITCODE) { throw "The clone failed" }
if ($Email) { git -C $clone config user.email $Email }
# A clone of an earlier installation is behind GitHub, and nothing in it is only here
git -C $clone fetch -q --depth 1 origin main
if ($LASTEXITCODE) { throw "GitHub did not answer" }
git -C $clone reset -q --hard origin/main
if ($LASTEXITCODE) { throw "The clone is damaged: delete $clone and run again" }
git -C $clone push -q --dry-run origin HEAD:main
if ($LASTEXITCODE) { throw "Git cannot push to the repository: sign in first" }

if (-not (git -C $clone config user.name) -or -not (git -C $clone config user.email)) {
    throw "Git does not know who makes the commits. Set them for this folder and run again: git -C `"$clone`" config user.name NAME, and user.email with the noreply address of GitHub (Settings > Emails)"
}

New-Item -ItemType Directory -Force $program | Out-Null
foreach ($name_ in "snirh", "reservoirs", "build_history", "archive", "episodes", "series", "quality") {
    Copy-Item -Force (Join-Path $PSScriptRoot "$name_.py") $program
}
$script = Join-Path $program "snirh.py"
$action = New-ScheduledTaskAction -Execute $pythonw -Argument "-X utf8 `"$script`" update `"$clone`"" -WorkingDirectory $program
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
# A day missed with the computer off starts when it is on again
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force `
    -Description "Sends the new values of SNIRH to github.com/PedroMMGoncalves/pt-meteo-watch" | Out-Null
Write-Output "Ready: every day at $Time. Log: $(Join-Path $folder 'snirh.log')"
