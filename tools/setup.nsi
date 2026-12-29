Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!define NAME "RiftScope 观峡"
!define APPDIR "RiftScope"
!include "Sections.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!ifdef QA
!define LOCK "Local\RiftScopeSetupQA111"
!define KEY "Software\RiftScopeSetupQA111"
!define DESK "$INSTDIR\QA-Desktop.lnk"
!define START "$INSTDIR\QA-Start.lnk"
OutFile "..\.build\qa111.exe"
!else
!define LOCK "Local\RiftScopeSetup"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPDIR}"
!define DESK "$DESKTOP\${NAME}.lnk"
!define START "$SMPROGRAMS\${NAME}.lnk"
OutFile "..\.build\engine.exe"
!endif
Name "${NAME}"
InstallDir "$LOCALAPPDATA\Programs\${APPDIR}"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
Var previous
Var legacy
RequestExecutionLevel user
SetCompressor /SOLID zlib
SetDatablockOptimize on
ManifestDPIAware true
BrandingText "RIFTSCOPE    /    ${VERSION}     •     Windows x64"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "FileDescription" "观峡安装程序"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "RiftScope"
!define MUI_ICON "RiftScope.ico"
!define MUI_UNICON "RiftScope.ico"
SilentInstall silent
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

SetFont /LANG=2052 "Microsoft YaHei UI" 9
Function CheckTarget
  StrLen $0 "$INSTDIR"
  ${If} $0 <= 3
  ${OrIf} $0 > 130
    MessageBox MB_ICONSTOP|MB_OK "请选择有效的子文件夹，路径最长 130 个字符。" /SD IDOK
    Abort
  ${EndIf}
  ${If} $previous != ""
  ${AndIf} ${FileExists} "$previous\client\RiftScope.exe"
    StrCmp $INSTDIR $previous done
    MessageBox MB_ICONSTOP|MB_OK "已安装在 $previous。请使用原目录升级。如需迁移，请先卸载原安装版，个人数据会保留。" /SD IDOK
    Abort
  ${EndIf}
  IfFileExists "$INSTDIR\*.*" 0 done
  FindFirst $0 $1 "$INSTDIR\*"
  loop:
    StrCmp $1 "" empty
    StrCmp $1 "." next
    StrCmp $1 ".." next
    FindClose $0
    MessageBox MB_ICONSTOP|MB_OK "该文件夹已有其他内容，请选择空文件夹或新建观峡专用目录。" /SD IDOK
    Abort
  next:
    FindNext $0 $1
    Goto loop
  empty:
    FindClose $0
  done:
FunctionEnd

!macro CheckClosed
  retry:
  IfFileExists "$INSTDIR\client\RiftScope.exe" 0 done
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\client\RiftScope.exe",i 0x40000000,i 0,p0,i 3,i 0,p0)p.r0'
  StrCmp $0 -1 busy
  System::Call 'kernel32::CloseHandle(p r0)'
  Goto done
  busy:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "请先从托盘退出观峡，再重试。" /SD IDCANCEL IDRETRY retry
    Abort
  done:
!macroend
Section "-RiftScope"
  Call CheckTarget
  !insertmacro CheckClosed
  SetOverwrite on
  SetOutPath "$INSTDIR\client"
  File /r /x resources /x electron.exe "..\runtime\*.*"
  File "RiftScope.ico"
  File "/oname=RiftScope.exe" "..\runtime\electron.exe"
  SetOutPath "$INSTDIR\client\resources\app"
  File "..\main.js"
  File "..\preload.js"
  File "..\package.json"
  SetOutPath "$INSTDIR\client\resources\app\src"
  File /r "..\src\*"
  SetOutPath "$INSTDIR\client\resources\app\ui"
  File /r /x worlds-2022.png /x worlds22-*.jpg /x worlds22-*.webp /x worlds-flags.png "..\ui\*"
  SetOutPath "$INSTDIR\client\resources\app\seed"
  File "seed-manifest.json"
  File "..\data\ddragon\meta.json"
  File "..\data\ddragon\versions.json"
  SetOutPath "$INSTDIR\client\resources\app\seed\data"
  File /r "..\data\ddragon\data\*.json"
  SetOutPath "$INSTDIR\client\resources\app\seed\cdn"
  File /r "..\data\ddragon\cdn\*.png"
  SetOutPath "$INSTDIR\client"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "RiftScope"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\client\RiftScope.ico"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "桌面快捷方式" DesktopSection
  CreateShortcut "${DESK}" "$INSTDIR\client\RiftScope.exe" "" "$INSTDIR\client\RiftScope.ico" 0
SectionEnd
Section "开始菜单快捷方式" StartSection
  CreateShortcut "${START}" "$INSTDIR\client\RiftScope.exe" "" "$INSTDIR\client\RiftScope.ico" 0
SectionEnd

!macro Remember id index link
  ${If} ${SectionIsSelected} ${index}
    WriteRegDWORD HKCU "${KEY}" "${id}" 1
  ${Else}
    ReadRegDWORD $0 HKCU "${KEY}" "${id}"
    ${If} $0 == 1
    ${OrIf} $legacy == "1.1.0"
      Delete "${link}"
    ${EndIf}
    WriteRegDWORD HKCU "${KEY}" "${id}" 0
  ${EndIf}
!macroend
Section "-Preferences"
  !insertmacro Remember DesktopSection ${DesktopSection} "${DESK}"
  !insertmacro Remember StartSection ${StartSection} "${START}"
SectionEnd

!macro LinkChoice section option
  ClearErrors
  ${GetOptions} $2 "/${option}=" $3
  ${IfNot} ${Errors}
    ${If} $3 == 1
      !insertmacro SelectSection ${${section}}
    ${Else}
      !insertmacro UnselectSection ${${section}}
    ${EndIf}
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "需要 64 位 Windows。" /SD IDOK
    Abort
  ${EndIf}
  System::Call 'kernel32::CreateMutexW(p0,i0,w "${LOCK}")p.r0 ?e'
  Pop $1
  StrCmp $1 183 0 +2
  Abort
  ReadRegStr $legacy HKCU "${KEY}" "DisplayVersion"
  ReadRegStr $previous HKCU "${KEY}" "InstallLocation"
  ${If} $previous != ""
    ReadRegDWORD $0 HKCU "${KEY}" "DesktopSection"
    ${If} $legacy == "1.1.0"
      StrCpy $0 1
    ${EndIf}
    ${If} $0 == 0
    ${OrIfNot} ${FileExists} "${DESK}"
      !insertmacro UnselectSection ${DesktopSection}
    ${EndIf}
    ReadRegDWORD $0 HKCU "${KEY}" "StartSection"
    ${If} $legacy == "1.1.0"
      StrCpy $0 1
    ${EndIf}
    ${If} $0 == 0
    ${OrIfNot} ${FileExists} "${START}"
      !insertmacro UnselectSection ${StartSection}
    ${EndIf}
  ${EndIf}
  ${GetParameters} $2
  !insertmacro LinkChoice DesktopSection DESKTOP
  !insertmacro LinkChoice StartSection START
FunctionEnd

Section "Uninstall"
  !insertmacro CheckClosed
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  StrCmp $INSTDIR $0 +2
  Abort
  IfFileExists "$INSTDIR\client\resources\app\package.json" +2
  Abort
  ReadRegDWORD $0 HKCU "${KEY}" "DesktopSection"
  StrCmp $0 1 0 +2
  Delete "${DESK}"
  ReadRegDWORD $0 HKCU "${KEY}" "StartSection"
  StrCmp $0 1 0 +2
  Delete "${START}"
  DeleteRegKey HKCU "${KEY}"
  !include "..\.build\uninstall-files.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
