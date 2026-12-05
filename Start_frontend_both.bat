@echo off
start "PM Frontend HTTP" cmd /k "cd /d ""%~dp0client"" && npm run dev:http"
start "PM Frontend HTTPS" cmd /k "cd /d ""%~dp0client"" && npm run dev:https"
