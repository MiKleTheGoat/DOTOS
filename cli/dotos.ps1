# Requires Windows PowerShell 5.1+. Called from dotos.cmd.
param([string]$Command = 'help')
$ErrorActionPreference = 'Stop'
$usage = 'Usage: dotos start | stop | status | scan --output dotos-inventory.json [--kind skill|plugin|mcp] [--mcp-configs] [--mcp-dir DIR]'
if ($Command -ne 'scan' -and $args.Count -gt 0) { [Console]::Error.WriteLine($usage); exit 2 }
if ($Command -in @('help','--help','-h')) { Write-Output $usage; exit 0 }
if ($Command -notin @('start','stop','status','scan')) { [Console]::Error.WriteLine($usage); exit 2 }

function Test-LocalHealth {
    $response = $null
    try {
        $request = [Net.WebRequest]::Create('http://127.0.0.1:4317/api/health')
        $request.Timeout = 2000
        $request.ReadWriteTimeout = 2000
        $request.AllowAutoRedirect = $false
        $request.Proxy = $null
        $response = $request.GetResponse()
        if ([int]$response.StatusCode -ne 200) { return $false }
        $reader = [IO.StreamReader]::new($response.GetResponseStream())
        try { $body = ConvertFrom-Json ($reader.ReadToEnd()) } finally { $reader.Dispose() }
        return (($body.ok -is [bool]) -and $body.ok -and ($body.mode -ceq 'local'))
    } catch { return $false } finally { if ($null -ne $response) { $response.Dispose() } }
}
try {
    $config = Join-Path (Join-Path $env:LOCALAPPDATA 'DotOS') 'project-dir.txt'
    if (!(Test-Path -LiteralPath $config -PathType Leaf)) { throw 'Run install.ps1 from the extracted project first.' }
    $root = [IO.File]::ReadAllText($config)
    $compose = Join-Path $root 'compose.yaml'
    if (!(Test-Path -LiteralPath $compose -PathType Leaf)) { throw 'Project moved or incomplete. Run its install.ps1 again.' }
    if ($Command -eq 'scan') {
        $helper = Join-Path $root 'cli/inventory.py'
        $runner = Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($runner) { & $runner.Source -3 -I -B -S $helper @args; exit $LASTEXITCODE }
        $runner = Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$runner) { throw 'Only dotos scan needs Python 3.8+ installed on this host.' }
        & $runner.Source -I -B -S $helper @args
        exit $LASTEXITCODE
    }
    Set-Location -LiteralPath $root
    if (!(Get-Command docker -CommandType Application -ErrorAction SilentlyContinue)) { throw 'Install Docker Desktop with Compose v2.' }
    & docker compose version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose v2 is required.' }
    & docker info | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Start Docker Desktop and wait for its engine.' }
    $prefix = @('compose','--project-name','dotos-local','--project-directory',$root,'--file',$compose)
    function Get-RunningApp {
        $ids = & docker @prefix ps --status running --quiet app
        if ($LASTEXITCODE -ne 0) { throw 'Cannot read service state.' }
        return ($ids -join '')
    }
    if ($Command -eq 'stop') {
        & docker @prefix stop app
        if ($LASTEXITCODE -ne 0) { throw 'Docker Compose could not stop the service.' }
        Write-Output 'DOT OS stopped. Its named volume was kept.'
        exit 0
    }
    if ($Command -eq 'start') {
        & docker @prefix up --build --detach app
        if ($LASTEXITCODE -ne 0) { throw 'Start failed. Check the Docker error above (engine, build, port 4317).' }
        for ($i = 0; $i -lt 60; $i++) {
            if ((Get-RunningApp) -and (Test-LocalHealth)) { Write-Output 'DOT OS ready: http://127.0.0.1:4317'; exit 0 }
            Start-Sleep -Seconds 1
        }
        throw 'Startup did not pass the local health check. Run dotos status and inspect Docker Desktop logs.'
    }
    if (!(Get-RunningApp)) { Write-Output 'DOT OS stopped.'; exit 3 }
    if (!(Test-LocalHealth)) { throw 'Container is running but local health is not confirmed.' }
    Write-Output 'DOT OS healthy: http://127.0.0.1:4317'
    exit 0
} catch {
    [Console]::Error.WriteLine("DOT OS: " + $_.Exception.Message)
    exit 1
}
