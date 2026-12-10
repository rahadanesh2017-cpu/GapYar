# GapYar - Start Script (portable)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  GapYar - Local RAG Chat" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "Starting server at http://127.0.0.1:18080" -ForegroundColor Green
Write-Host "Press Ctrl+C to stop." -ForegroundColor Green
$node = Join-Path $root 'bin\node.exe'
$server = Join-Path $root 'server\index.js'
if (-not (Test-Path $node)) {
  Write-Host "[ERROR] bin\node.exe not found. The package is incomplete." -ForegroundColor Red
  exit 1
}
Set-Location -Path $root
& $node $server
