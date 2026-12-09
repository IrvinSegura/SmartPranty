# Prepares everything the backend needs: .env, Postgres, migrations and seed data.
# Safe to run every time (all steps are idempotent). Used as a "before launch" step in the IDE.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$python = Join-Path $backend '.venv\Scripts\python.exe'

function Invoke-Step([string]$label, [scriptblock]$command) {
    Write-Host "==> $label" -ForegroundColor Cyan
    & $command
    if ($LASTEXITCODE -ne 0) { throw "Failed: $label (exit $LASTEXITCODE)" }
}

if (-not (Test-Path (Join-Path $backend '.env'))) {
    Copy-Item (Join-Path $backend '.env.example') (Join-Path $backend '.env')
    Write-Host 'Created backend\.env from .env.example: set ANTHROPIC_API_KEY to use AI capture.' -ForegroundColor Yellow
}

if (-not (Test-Path $python)) {
    Invoke-Step 'Creating backend virtualenv' { py -m venv (Join-Path $backend '.venv') }
    Invoke-Step 'Installing backend dependencies' { & $python -m pip install -q -e "$backend[dev]" }
}

Push-Location $root
try {
    Invoke-Step 'Starting Postgres (docker compose)' { docker compose up -d --wait }
} finally { Pop-Location }

Push-Location $backend
try {
    Invoke-Step 'Applying migrations' { & $python -m alembic upgrade head }
    Invoke-Step 'Loading seed data' { & $python -m app.seed.load }
} finally { Pop-Location }

Write-Host 'Database ready.' -ForegroundColor Green
