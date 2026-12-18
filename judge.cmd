@if /i not "%~nx0"=="dss-judge-crlf.cmd" ("%SystemRoot%\System32\find.exe" /v "" <"%~f0" >"%TEMP%\dss-judge-crlf.cmd" & call "%TEMP%\dss-judge-crlf.cmd" %* & if errorlevel 1 (exit /b 1) else exit /b 0)
@echo off
setlocal
rem Line 1 above: the repo .gitattributes forces LF, and cmd resumes LF-only batch files at wrong offsets after any
rem   "call" or "for /f" (seen here: lines split mid-word). So line 1 copies this file to %TEMP%\dss-judge-crlf.cmd
rem   with CRLF endings (Windows find.exe /v "" rewrites every line ending as CRLF), calls the copy with the same
rem   arguments and exits 1 or 0 by its errorlevel (a bare "exit /b" lost it under cmd /c), all on one physical line so no resume is needed. The copy is left in
rem   %TEMP% and overwritten by the next run; the copy recognises itself by that file name and runs the body below.
rem judge.cmd - "zero deletion" relay judge self-check (cmd batch, no PowerShell). POSIX twin: judge.sh, same rules.
rem Purpose: run before merging your relay branch; runs the three judge commands of the AGENTS.md appendix in order.
rem Usage: judge.cmd [base-ref]   base-ref defaults to origin/master; without a remote pass master (judge.cmd master).
rem Flow: git fetch first (failure only prints a warning); then each command prints its raw output and PASS/FAIL.
rem Rules (interfaces.md 12.1):
rem   1. git diff --shortstat BASE...HEAD                                 output contains "deletion"  -> FAIL
rem   2. git diff --no-renames --diff-filter=D --name-only BASE...HEAD    output not empty            -> FAIL
rem   3. git diff --numstat --diff-filter=M BASE...HEAD                   a line starts with "-"      -> FAIL
rem Exit code: 0 when all three pass, otherwise 1 (a git diff error such as a missing base also counts as FAIL).
rem Tiers: P0 done; this block has no P1/P2.
rem Encoding: every line parsed by cmd is pure ASCII, because cmd misparses UTF-8 "rem" lines (seen here even with
rem   CRLF). Chinese messages and the Chinese header live after "exit /b" as "::MSG key text" data lines, read with
rem   findstr; cmd never parses them. No goto / call :label.
for /f "tokens=*" %%a in ('chcp') do for %%b in (%%a) do set "dss_cp=%%b"
chcp 65001 >nul
for /f "tokens=2*" %%a in ('findstr /b /c:"::MSG " "%~f0"') do set "m_%%a=%%b"
set "base=%~1"
if "%base%"=="" set "base=origin/master"
set "fail=0"
set "out=%TEMP%\dss-judge-%RANDOM%%RANDOM%.txt"

git fetch
if errorlevel 1 echo %m_fetch% %base%

rem check 1: no deleted lines
echo == [1/3] git diff --shortstat %base%...HEAD
git diff --shortstat "%base%...HEAD" >"%out%"
if errorlevel 1 (
  set "fail=1" & echo %m_err%
) else (
  type "%out%"
  findstr /c:"deletion" "%out%" >nul && (set "fail=1" & echo %m_del%) || echo %m_pass%
)

rem check 2: no deleted or renamed files
echo == [2/3] git diff --no-renames --diff-filter=D --name-only %base%...HEAD
git diff --no-renames --diff-filter=D --name-only "%base%...HEAD" >"%out%"
if errorlevel 1 (
  set "fail=1" & echo %m_err%
) else (
  type "%out%"
  for %%F in ("%out%") do if %%~zF GTR 0 (set "fail=1" & echo %m_file%) else echo %m_pass%
)

rem check 3: no changed existing binary files (numstat line starting with -)
echo == [3/3] git diff --numstat --diff-filter=M %base%...HEAD
git diff --numstat --diff-filter=M "%base%...HEAD" >"%out%"
if errorlevel 1 (
  set "fail=1" & echo %m_err%
) else (
  type "%out%"
  findstr /b /c:"-" "%out%" >nul && (set "fail=1" & echo %m_bin%) || echo %m_pass%
)

del "%out%" >nul 2>&1
if "%fail%"=="0" (echo %m_allpass%) else (echo %m_allfail%)
chcp %dss_cp% >nul
endlocal & exit /b %fail%

:: ---- data below is never parsed by cmd (after exit /b) ----
:: 中文说明：judge.cmd 是“0删除”接力赛判罚自检（cmd 批处理版，不依赖 PowerShell；POSIX 用 judge.sh，判定口径一致）。
:: 用法：judge.cmd [基准引用]，缺省 origin/master，无远程时传 master。先 git fetch（失败只警告），再依次跑 AGENTS.md 附录三条命令；
:: 判定：第 1 条输出含 deletion、第 2 条输出非空、第 3 条有以 - 开头的行，任一出现即不通过；三条全通过退出码 0，否则 1。
::MSG pass 通过
::MSG del 不通过：出现删除行
::MSG file 不通过：删除或重命名了文件
::MSG bin 不通过：改动了已有的二进制文件
::MSG err 不通过：git diff 执行出错（如基准引用不存在）
::MSG fetch 警告：git fetch 失败，继续用本地已有的基准判定：
::MSG allpass 判罚自检：全部通过
::MSG allfail 判罚自检：不通过
