# Windows PowerShell 5.1+; no administrator privileges needed.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if (!(Test-Path -LiteralPath (Join-Path $root 'compose.yaml') -PathType Leaf)) {
    throw 'Extract the complete DOT OS archive first.'
}
$homeDir = Join-Path $env:LOCALAPPDATA 'DotOS'
$bin = Join-Path $homeDir 'bin'
[IO.Directory]::CreateDirectory($bin) | Out-Null
$engine = Join-Path $bin 'lib'
[IO.Directory]::CreateDirectory($engine) | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'cli\dotos.ps1') -Destination (Join-Path $engine 'dotos.ps1') -Force
Copy-Item -LiteralPath (Join-Path $root 'cli\dotos.cmd') -Destination (Join-Path $bin 'dotos.cmd') -Force
[IO.File]::WriteAllText((Join-Path $homeDir 'project-dir.txt'), $root)
$old = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($old -split ';') -notcontains $bin) {
    $updated = if ([string]::IsNullOrWhiteSpace($old)) { $bin } else { $old.TrimEnd(';') + ';' + $bin }
    [Environment]::SetEnvironmentVariable('Path', $updated, 'User')
}
Write-Output "Installed: $bin\dotos.cmd"
Write-Output 'Open a new terminal, then use: dotos start'
