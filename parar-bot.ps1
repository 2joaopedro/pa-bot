# Para o PA Bot que roda em segundo plano neste PC (a tarefa volta a iniciar no próximo login).
Stop-ScheduledTask -TaskName 'PA Bot (simulacao)' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*src\cli.js paper*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Output 'PA Bot parado.'
