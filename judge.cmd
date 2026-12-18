@if /i not "%~nx0"=="dss-judge-crlf.cmd" (setlocal & set "dss_ran=" & set "dss_bad=" & (for %%d in ("%TEMP%\dss-judge-%RANDOM%%RANDOM%" "%TEMP%\dss-judge-%RANDOM%%RANDOM%" "%TEMP%\dss-judge-%RANDOM%%RANDOM%" "%TEMP%\dss-judge-%RANDOM%%RANDOM%") do @(if not defined dss_ran mkdir %%d 2>nul && (set "dss_ran=1" & ("%SystemRoot%\System32\find.exe" /v "" <"%~f0" >"%%~d\dss-judge-crlf.cmd" || set "dss_bad=1") & (if defined dss_bad (echo judge.cmd: FAIL - cannot copy itself to %%d) else (call "%%~d\dss-judge-crlf.cmd" %* & if errorlevel 1 set "dss_bad=1")) & rd /s /q %%d))) & if not defined dss_ran (echo judge.cmd: FAIL - cannot create a work folder under "%TEMP%"& exit /b 1) else if defined dss_bad (exit /b 1) else exit /b 0)
@echo off
setlocal
rem Line 1 above: the repo .gitattributes forces LF, and cmd resumes LF-only batch files at wrong offsets after any
rem   "call" or "for /f" (seen here: lines split mid-word). So line 1 makes a private work folder
rem   %TEMP%\dss-judge-RANDOM, copies this file into it as dss-judge-crlf.cmd with CRLF endings (Windows find.exe
rem   /v "" rewrites every line ending as CRLF), calls the copy with the same arguments, removes the folder and exits
rem   1 or 0 by the copy's errorlevel (a bare "exit /b" lost it under cmd /c), all on one physical line so no resume
rem   is needed. The copy recognises itself by that file name and runs the body below.
rem   mkdir is the lock: RANDOM repeats across cmd processes started in the same second, so line 1 tries four
rem   candidate names and takes the first one mkdir can create. If no folder can be created, or the copy cannot be
rem   written (seen with cmd /v:on when the path of this file contains an exclamation mark), line 1 prints a FAIL
rem   line and exits 1; it never runs a copy it did not just write.
rem   The two flags dss_ran (a folder was made) and dss_bad (copy failed or the copy returned 1) carry the result
rem   out of the "for": an "exit /b 1" inside the "for" with more commands after it on the line came out of
rem   cmd /c as exit code 0 (seen here), so every "exit /b" sits after the loop.
rem judge.cmd - "zero deletion" relay judge self-check (cmd batch, no PowerShell). POSIX twin: judge.sh, same rules.
rem Purpose: run before merging your relay branch; runs the three judge commands of the AGENTS.md appendix in order.
rem Usage: judge.cmd [base-ref]   base-ref defaults to origin/master; without a remote pass master (judge.cmd master).
rem Flow: git fetch first (failure only prints a warning); then each command prints its raw output and PASS/FAIL.
rem Rules (interfaces.md 12.1):
rem   1. git diff --shortstat BASE...HEAD                                 output contains "deletion"  -> FAIL
rem   2. git diff --no-renames --diff-filter=D --name-only BASE...HEAD    output not empty            -> FAIL
rem   3. git diff --numstat --diff-filter=M BASE...HEAD                   a line starts with "-"      -> FAIL
rem Exit code: 0 when all three pass, otherwise 1 (a git diff error such as a missing base also counts as FAIL;
rem   so does a run in which no check ran at all, e.g. findstr is not on PATH and the ::CHK table cannot be read).
rem Tiers: P0 done; this block has no P1/P2.
rem Encoding: every line parsed by cmd is pure ASCII, because cmd misparses UTF-8 "rem" lines (seen here even with
rem   CRLF). Chinese messages and the Chinese header live after "exit /b" as "::MSG key text" and "::CHK|..." data
rem   lines, read with findstr; cmd never parses them. No goto / call :label.
for /f "tokens=*" %%a in ('chcp') do for %%b in (%%a) do set "dss_cp=%%b"
chcp 65001 >nul
for /f "tokens=2*" %%a in ('findstr /b /c:"::MSG " "%~f0"') do set "m_%%a=%%b"
set "base=%~1"
if "%base%"=="" set "base=origin/master"
set "fail=0"
set "out=%~dp0out.txt"
set "ran="

git fetch
if errorlevel 1 echo %m_fetch% %base%

rem One loop runs all three checks. Each "::CHK|n|foul-regex|git-diff-options|message" data line (after exit /b)
rem   is one check: run git diff OPTIONS BASE...HEAD, print the title and the raw output; a git diff error, or an
rem   output line matching foul-regex (findstr /r), is a FAIL with that message. To add a check add a ::CHK line
rem   (and bump the /3 in the title). %%r carries the quoted BASE...HEAD range.
for %%r in ("%base%...HEAD") do for /f "tokens=2-5 delims=|" %%a in ('findstr /b /c:"::CHK|" "%~f0"') do (
  set "ran=1"
  echo == [%%a/3] git diff %%c %%~r
  git diff %%c %%r >"%out%"
  if errorlevel 1 (
    set "fail=1" & echo %m_err%
  ) else (
    type "%out%"
    findstr /r /c:"%%b" "%out%" >nul && (set "fail=1" & echo %%d) || echo %m_pass%
  )
)

rem No ::CHK row was read: nothing was judged, so this is a FAIL, never "all pass"; the summary line says why in
rem   ASCII, because the ::MSG rows are read the same way and are probably missing too. The raw output file "out"
rem   lives in the private work folder next to this copy; line 1 removes the folder.
if not defined ran set "fail=1" & set "m_allfail=judge.cmd: FAIL - no check ran, findstr not found or this script is unreadable"
if "%fail%"=="0" (echo %m_allpass%) else (echo %m_allfail%)
chcp %dss_cp% >nul
endlocal & exit /b %fail%

:: ---- data below is never parsed by cmd (after exit /b) ----
:: 中文说明：judge.cmd 是“0删除”接力赛判罚自检（cmd 批处理版，不依赖 PowerShell；POSIX 用 judge.sh，判定口径一致）。
:: 用法：judge.cmd [基准引用]，缺省 origin/master，无远程时传 master。先 git fetch（失败只警告），再依次跑 AGENTS.md 附录三条命令；
:: 判定：第 1 条输出含 deletion、第 2 条输出非空、第 3 条有以 - 开头的行，任一出现即不通过；三条全通过退出码 0，否则 1。
::MSG pass 通过
::MSG err 不通过：git diff 执行出错（如基准引用不存在）
::MSG fetch 警告：git fetch 失败，继续用本地已有的基准判定：
::MSG allpass 判罚自检：全部通过
::MSG allfail 判罚自检：不通过
::CHK|1|deletion|--shortstat|不通过：出现删除行
::CHK|2|.|--no-renames --diff-filter=D --name-only|不通过：删除或重命名了文件
::CHK|3|^-|--numstat --diff-filter=M|不通过：改动了已有的二进制文件
