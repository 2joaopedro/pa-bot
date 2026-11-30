# Roda o PA Bot sem parar neste PC (modo SIMULAÇÃO, dinheiro fictício).
# Se o processo cair (falta de internet, erro), espera 30 s e reinicia.
# Log: logs\bot.log   ·   Parar: parar-bot.ps1   ·   Emergência: node src\cli.js kill
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Set-Location -Path $PSScriptRoot
New-Item -ItemType Directory -Force -Path logs | Out-Null
$log = Join-Path $PSScriptRoot 'logs\bot.log'
while ($true) {
    Add-Content -Path $log -Encoding UTF8 -Value "`n=== Iniciando $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
    & node src\cli.js paper 2>&1 | ForEach-Object { Add-Content -Path $log -Encoding UTF8 -Value "$_" }
    Add-Content -Path $log -Encoding UTF8 -Value "=== Processo encerrado $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); reiniciando em 30 s ==="
    Start-Sleep -Seconds 30
}
