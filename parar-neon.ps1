# Para o monitor NEON SNAKE (a tarefa volta a iniciar no próximo login).
Stop-ScheduledTask -TaskName 'NEON SNAKE (alertas)' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*src\neon\cli.js monitor*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*iniciar-neon.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Output 'NEON SNAKE parado.'
