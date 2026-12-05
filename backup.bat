@echo off
setlocal
REM Sao luu toan bo du lieu PM System: database (cau truc + du lieu) va anh upload.
REM Ket qua: backups\<ngay_gio>\database.sql va backups\<ngay_gio>\uploads\
REM Neu server\.env co BACKUP_COPY_DIR (vd: D:\PM_System_Backups) thi chep them mot ban sang do.
REM Giu toi da BACKUP_KEEP ban moi nhat o moi noi (mac dinh 30).
cd /d "%~dp0"

for /f "usebackq eol=# tokens=1,* delims==" %%a in ("server\.env") do set "%%a=%%b"
if not defined BACKUP_KEEP set "BACKUP_KEEP=30"
call :find_mysql || exit /b 1

for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd_HHmm"') do set "STAMP=%%i"
set "OUT=backups\%STAMP%"
mkdir "%OUT%" 2>nul

echo Dang sao luu database %DB_NAME% ...
set "MYSQL_PWD=%DB_PASS%"
"%MYSQL_BIN%\mysqldump.exe" -h %DB_HOST% -u %DB_USER% --single-transaction --routines --triggers --default-character-set=utf8mb4 %DB_NAME% > "%OUT%\database.sql"
if errorlevel 1 (echo LOI: sao luu database that bai & exit /b 1)

echo Dang sao chep anh upload ...
robocopy "server\uploads" "%OUT%\uploads" /E /NFL /NDL /NJH /NJS >nul
if %errorlevel% GEQ 8 (echo LOI: sao chep uploads that bai & exit /b 1)

if defined BACKUP_COPY_DIR (
    echo Dang chep sang %BACKUP_COPY_DIR% ...
    robocopy "%OUT%" "%BACKUP_COPY_DIR%\%STAMP%" /E /NFL /NDL /NJH /NJS >nul
    if errorlevel 8 (echo LOI: chep sang %BACKUP_COPY_DIR% that bai & exit /b 1)
    call :prune "%BACKUP_COPY_DIR%"
)
call :prune "%CD%\backups"

echo.
echo XONG. Ban sao luu: %CD%\%OUT%
exit /b 0

:prune
powershell -NoProfile -Command "Get-ChildItem -LiteralPath '%~1' -Directory | Where-Object Name -match '^\d{8}_\d{4}$' | Sort-Object Name -Descending | Select-Object -Skip %BACKUP_KEEP% | Remove-Item -Recurse -Force"
exit /b 0

:find_mysql
for /f "delims=" %%p in ('where mysqldump.exe 2^>nul') do (set "MYSQL_BIN=%%~dpp" & exit /b 0)
for /d %%d in ("%ProgramFiles%\MySQL\MySQL Server *") do if exist "%%d\bin\mysqldump.exe" (set "MYSQL_BIN=%%d\bin" & exit /b 0)
echo LOI: khong tim thay mysqldump. Cai MySQL Server hoac them thu muc bin vao PATH.
exit /b 1
