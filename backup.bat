@echo off
setlocal
REM Sao lưu toàn bộ dữ liệu PM System: database (cấu trúc + dữ liệu) và ảnh upload.
REM Kết quả: backups\<ngày_giờ>\database.sql và backups\<ngày_giờ>\uploads\
cd /d "%~dp0"

for /f "usebackq eol=# tokens=1,* delims==" %%a in ("server\.env") do set "%%a=%%b"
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

echo.
echo XONG. Ban sao luu: %CD%\%OUT%
exit /b 0

:find_mysql
for /f "delims=" %%p in ('where mysqldump.exe 2^>nul') do (set "MYSQL_BIN=%%~dpp" & exit /b 0)
for /d %%d in ("%ProgramFiles%\MySQL\MySQL Server *") do if exist "%%d\bin\mysqldump.exe" (set "MYSQL_BIN=%%d\bin" & exit /b 0)
echo LOI: khong tim thay mysqldump. Cai MySQL Server hoac them thu muc bin vao PATH.
exit /b 1
