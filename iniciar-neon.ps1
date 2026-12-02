# Roda o monitor NEON SNAKE sem parar neste PC (só alertas: NÃO compra nem vende nada).
# Se o processo cair (falta de internet, erro), espera 30 s e reinicia.
# Log: logs\neon.log   ·   Alertas: state\neon\alertas.jsonl   ·   Parar: parar-neon.ps1
# Telegram (opcional): defina TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID como variáveis de ambiente do usuário.
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Set-Location -Path $PSScriptRoot
New-Item -ItemType Directory -Force -Path logs | Out-Null
$log = Join-Path $PSScriptRoot 'logs\neon.log'
while ($true) {
    Add-Content -Path $log -Encoding UTF8 -Value "`n=== NEON iniciando $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
    & node src\neon\cli.js monitor 2>&1 | ForEach-Object { Add-Content -Path $log -Encoding UTF8 -Value "$_" }
    Add-Content -Path $log -Encoding UTF8 -Value "=== NEON encerrado $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); reiniciando em 30 s ==="
    Start-Sleep -Seconds 30
}
