# Daily download of SNIRH on a Windows computer in Portugal. It can be run again at any time.
# Needs Python 3.11 or newer, Git, and permission to push to the repository.
# To remove it: Unregister-ScheduledTask "PT Meteo Watch SNIRH", and delete the folder below.
param([string]$Time = "10:30")
$ErrorActionPreference = "Stop"
$url = "https://github.com/PedroMMGoncalves/pt-meteo-watch.git"
$folder = Join-Path $env:LOCALAPPDATA "pt-meteo-watch-snirh"
$clone = Join-Path $folder "repo"
$name = "PT Meteo Watch SNIRH"

$python = (& python -c "import sys; assert sys.version_info >= (3, 11); print(sys.executable)")
if ($LASTEXITCODE) { throw "Python 3.11 or newer is needed" }
$pythonw = Join-Path (Split-Path $python) "pythonw.exe"
if (-not (Test-Path $pythonw)) { throw "pythonw.exe is missing beside $python" }

if (-not (Test-Path (Join-Path $clone ".git"))) {
    New-Item -ItemType Directory -Force $folder | Out-Null
    git clone -q --depth 1 --filter=blob:none --sparse --branch main $url $clone
    if ($LASTEXITCODE) { throw "The clone failed" }
    git -C $clone sparse-checkout set scripts data/snirh
    if ($LASTEXITCODE) { throw "The clone failed" }
}
git -C $clone push -q --dry-run origin HEAD:main
if ($LASTEXITCODE) { throw "Git cannot push to the repository: sign in first" }

if (-not (git -C $clone config user.name) -or -not (git -C $clone config user.email)) {
    throw "Git does not know who makes the commits. Set them for this folder and run again: git -C `"$clone`" config user.name NAME, and user.email with the noreply address of GitHub (Settings > Emails)"
}

$script = Join-Path $clone "scripts\snirh.py"
$action = New-ScheduledTaskAction -Execute $pythonw -Argument "-X utf8 `"$script`" update" -WorkingDirectory $clone
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
# A day missed with the computer off starts when it is on again
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force `
    -Description "Sends the new values of SNIRH to github.com/PedroMMGoncalves/pt-meteo-watch" | Out-Null
Write-Output "Ready: every day at $Time. Log: $(Join-Path $folder 'snirh.log')"
