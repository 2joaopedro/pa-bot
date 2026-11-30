# Roda o PA Bot sem parar neste PC (modo SIMULAÇÃO, dinheiro fictício).
# Se o processo cair (falta de internet, erro), espera 30 s e reinicia.
# Log: logs\bot.log   ·   Parar: parar-bot.ps1   ·   Emergência: node src\cli.js kill
Set-Location -Path $PSScriptRoot
New-Item -ItemType Directory -Force -Path logs | Out-Null
while ($true) {
    Add-Content -Path logs\bot.log -Value "`n=== Iniciando $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
    & node src\cli.js paper *>> logs\bot.log
    Add-Content -Path logs\bot.log -Value "=== Processo encerrado $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); reiniciando em 30 s ==="
    Start-Sleep -Seconds 30
}
