#Requires -Version 5.1
<#
.SYNOPSIS
    IMS command entry point for hosts without make. Same targets as the Makefile.

.DESCRIPTION
    Works in Windows PowerShell 5.1 and PowerShell 7+ (Windows, Linux, macOS).
    Deploying only needs Docker; the development targets also need uv, Node.js 22 and pnpm.
    This file is ASCII on purpose: Windows PowerShell 5.1 reads BOM-less scripts in the
    system code page.

.EXAMPLE
    ./scripts/ims.ps1 up
.EXAMPLE
    ./scripts/ims.ps1 up-tunnel
.EXAMPLE
    ./scripts/ims.ps1 test-api tests/test_jobs_service.py
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$Target = 'help',

    [Parameter(Position = 1, ValueFromRemainingArguments = $true)]
    [string[]]$Rest
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$ApiDir = Join-Path $Root 'apps/api'
if ($null -eq $Rest) { $Rest = @() }

# Python on Windows writes stdout in the system code page (for example cp950) by default.
# Force UTF-8 so gen-types produces the same bytes on every platform.
$env:PYTHONUTF8 = '1'

$Targets = [ordered]@{
    'help'          = 'Show this list'
    'install'       = 'Install API test dependencies and workspace packages from the lockfiles (development only)'
    'dev'           = 'Start the web dev server (start the API in another terminal)'
    'up'            = 'Build and start the Compose stack (uses the committed api-types; no local Python/Node needed)'
    'up-tunnel'     = 'Same as up, plus Cloudflare Tunnel (set TUNNEL_TOKEN in .env first)'
    'down'          = 'Stop the Compose stack including the tunnel (volumes are kept)'
    'ps'            = 'Show Compose service status'
    'logs'          = 'Follow Compose logs (optionally: logs <service>)'
    'migrate'       = 'Migrate the local API database to head (the Compose API migrates itself on start)'
    'gen-types'     = 'Export OpenAPI and regenerate TypeScript types (run after changing the API schema, then commit)'
    'test'          = 'Run API and web unit tests'
    'test-api'      = 'Run API pytest (extra arguments are passed to pytest)'
    'test-web'      = 'Run web Vitest tests'
    'typecheck'     = 'Type-check the workspace'
    'lint'          = 'Run API ruff and workspace lint'
    'e2e'           = 'Run Playwright (the full stack must be running)'
    'backup'        = 'Take one online backup now into BACKUP_DIR (default ./backups)'
    'backup-verify' = 'Verify the newest backup (checksums and readability)'
    'fix-eol'       = 'Re-checkout tracked files with the line endings from .gitattributes (needs a clean tree)'
}

function Resolve-Tool {
    param([Parameter(Mandatory = $true)][string]$Name)
    $found = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { return $found.Source }
    if ($Name -eq 'docker' -and $env:ProgramFiles) {
        # Docker Desktop adds itself to PATH only for shells opened after installation.
        $fallback = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe'
        if (Test-Path $fallback) {
            $env:PATH = "$(Split-Path -Parent $fallback)$([IO.Path]::PathSeparator)$env:PATH"
            return $fallback
        }
    }
    throw "'$Name' was not found on PATH. Install it (see docs/DEVELOPMENT.md) and open a new terminal."
}

function Invoke-Tool {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [string[]]$Arguments = @(),
        [string]$WorkDir = $Root
    )
    $exe = Resolve-Tool $Name
    # Local to this function: tools such as docker write progress to stderr, which Windows
    # PowerShell 5.1 turns into terminating errors under 'Stop' when stderr is redirected.
    $ErrorActionPreference = 'Continue'
    Push-Location $WorkDir
    try {
        & $exe @Arguments
        if ($LASTEXITCODE -ne 0) {
            throw "$Name $($Arguments -join ' ') failed with exit code $LASTEXITCODE"
        }
    }
    finally {
        Pop-Location
    }
}

function Assert-EnvFile {
    if (-not (Test-Path (Join-Path $Root '.env'))) {
        throw "No .env file. Copy .env.example to .env, then replace the example password and JWT secret."
    }
}

function Invoke-Compose {
    param([string[]]$Arguments, [switch]$AllProfiles)
    Assert-EnvFile
    $prefix = @('compose')
    # Include the tunnel profile so down/ps/logs also cover cloudflared.
    if ($AllProfiles) { $prefix += @('--profile', 'tunnel') }
    Invoke-Tool 'docker' ($prefix + $Arguments)
}

function Invoke-Uv {
    param([string[]]$Arguments)
    # uv run instead of a hard-coded venv path (.venv/bin vs .venv/Scripts); --frozen keeps uv.lock untouched.
    Invoke-Tool 'uv' (@('run', '--frozen', '--extra', 'test') + $Arguments) -WorkDir $ApiDir
}

function Invoke-GenTypes {
    $out = Join-Path $Root 'packages/api-types/openapi.json'
    $tmp = "$out.tmp"
    $uv = Resolve-Tool 'uv'
    # Start-Process redirects raw bytes. The PowerShell '>' operator would re-encode the
    # output (UTF-16 in 5.1, console code page in 7) and corrupt the Chinese text.
    $process = Start-Process -FilePath $uv -WorkingDirectory $ApiDir -NoNewWindow -PassThru `
        -ArgumentList @('run', '--frozen', '--extra', 'test', 'python', 'scripts/export_openapi.py') `
        -RedirectStandardOutput $tmp
    $null = $process.Handle
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        Remove-Item -Force $tmp -ErrorAction SilentlyContinue
        throw "export_openapi.py failed with exit code $($process.ExitCode)"
    }
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $text = [IO.File]::ReadAllText($tmp, $utf8).Replace("`r`n", "`n")
    [IO.File]::WriteAllText($out, $text, $utf8)
    Remove-Item -Force $tmp
    Invoke-Tool 'pnpm' @('--filter', '@ims/api-types', 'gen:types')
}

function Show-Help {
    Write-Host 'Usage: ./scripts/ims.ps1 <target> [arguments]'
    Write-Host ''
    foreach ($name in $Targets.Keys) {
        Write-Host ('  {0,-14} {1}' -f $name, $Targets[$name])
    }
}

switch ($Target) {
    'help' { Show-Help }
    'install' {
        Invoke-Tool 'uv' @('sync', '--frozen', '--extra', 'test') -WorkDir $ApiDir
        Invoke-Tool 'pnpm' @('install', '--frozen-lockfile')
    }
    'dev' { Invoke-Tool 'pnpm' @('--filter', '@ims/web', 'dev') }
    'up' { Invoke-Compose @('up', '-d', '--build') }
    'up-tunnel' { Invoke-Compose @('--profile', 'tunnel', 'up', '-d', '--build') }
    'down' { Invoke-Compose @('down') -AllProfiles }
    'ps' { Invoke-Compose @('ps') -AllProfiles }
    'logs' { Invoke-Compose (@('logs', '-f') + $Rest) -AllProfiles }
    'migrate' { Invoke-Uv @('alembic', 'upgrade', 'head') }
    'gen-types' { Invoke-GenTypes }
    'test' {
        Invoke-Uv @('python', '-m', 'pytest', '-q')
        Invoke-Tool 'pnpm' @('--filter', '@ims/web', 'test')
    }
    'test-api' { Invoke-Uv (@('python', '-m', 'pytest', '-q') + $Rest) }
    'test-web' { Invoke-Tool 'pnpm' (@('--filter', '@ims/web', 'test') + $Rest) }
    'typecheck' { Invoke-Tool 'pnpm' @('typecheck') }
    'lint' {
        Invoke-Uv @('ruff', 'check', '.')
        Invoke-Tool 'pnpm' @('lint')
    }
    'e2e' { Invoke-Tool 'pnpm' @('--filter', '@ims/web', 'test:e2e') }
    'backup' { Invoke-Compose @('run', '--rm', 'backup', 'once') }
    'backup-verify' { Invoke-Compose (@('run', '--rm', 'backup', 'verify') + $Rest) }
    'fix-eol' {
        $git = Resolve-Tool 'git'
        $dirty = & $git -C $Root status --porcelain --untracked-files=no
        if ($dirty) {
            throw 'Tracked files have uncommitted changes. Commit or stash them first; fix-eol rewrites the working tree.'
        }
        Invoke-Tool 'git' @('-C', $Root, 'rm', '--cached', '-r', '-q', '.')
        Invoke-Tool 'git' @('-C', $Root, 'reset', '--hard', '-q')
        Write-Host 'Working tree re-checked out with the line endings from .gitattributes.'
    }
    default {
        Show-Help
        throw "Unknown target '$Target'."
    }
}
