@echo off
setlocal
REM Khôi phục bản sao lưu từ backup.bat lên server này.
REM Cách dùng: restore.bat backups\20261205_1430
REM CẢNH BÁO: ghi đè dữ liệu hiện có trong database %DB_NAME% và server\uploads.
cd /d "%~dp0"

if "%~1"=="" (echo Cach dung: restore.bat backups\^<ngay_gio^> & exit /b 1)
set "SRC=%~1"
if not exist "%SRC%\database.sql" (echo LOI: khong thay %SRC%\database.sql & exit /b 1)
if not exist "server\.env" (echo LOI: chua co server\.env - tao file nay truoc ^(xem README^) & exit /b 1)

for /f "usebackq eol=# tokens=1,* delims==" %%a in ("server\.env") do set "%%a=%%b"
call :find_mysql || exit /b 1

echo Se GHI DE database "%DB_NAME%" tren %DB_HOST% bang du lieu trong %SRC%.
set /p OK=Go YES de tiep tuc:
if /i not "%OK%"=="YES" (echo Da huy. & exit /b 1)

set "MYSQL_PWD=%DB_PASS%"
"%MYSQL_BIN%\mysql.exe" -h %DB_HOST% -u %DB_USER% -e "CREATE DATABASE IF NOT EXISTS `%DB_NAME%` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
if errorlevel 1 (echo LOI: khong tao duoc database & exit /b 1)
"%MYSQL_BIN%\mysql.exe" -h %DB_HOST% -u %DB_USER% --default-character-set=utf8mb4 %DB_NAME% < "%SRC%\database.sql"
if errorlevel 1 (echo LOI: khoi phuc database that bai & exit /b 1)

if exist "%SRC%\uploads" (
    robocopy "%SRC%\uploads" "server\uploads" /E /NFL /NDL /NJH /NJS >nul
    if errorlevel 8 (echo LOI: sao chep uploads that bai & exit /b 1)
)

echo.
echo XONG. Khoi dong lai backend (Start_backend.bat).
exit /b 0

:find_mysql
for /f "delims=" %%p in ('where mysql.exe 2^>nul') do (set "MYSQL_BIN=%%~dpp" & exit /b 0)
for /d %%d in ("%ProgramFiles%\MySQL\MySQL Server *") do if exist "%%d\bin\mysql.exe" (set "MYSQL_BIN=%%d\bin" & exit /b 0)
echo LOI: khong tim thay mysql.exe. Cai MySQL Server hoac them thu muc bin vao PATH.
exit /b 1
