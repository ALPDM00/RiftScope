Unicode true
!ifndef VERSION
!define VERSION "1.0.0"
!endif
Name "RIFTSCOPE 观峡"
!ifndef OUTPUT_NAME
!define OUTPUT_NAME "RIFTSCOPE 观峡.exe"
!endif
OutFile "..\dist\${OUTPUT_NAME}"
Icon "RiftScope.ico"
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
SetCompressor /SOLID zlib
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "RIFTSCOPE 观峡"
VIAddVersionKey "FileDescription" "RIFTSCOPE 观峡"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "RiftScope"
Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\RiftScope"
  File /r /x resources /x electron.exe "..\runtime\*.*"
  File "/oname=RIFTSCOPE 观峡.exe" "..\runtime\electron.exe"
  SetOutPath "$PLUGINSDIR\RiftScope\resources\app"
  File "..\main.js"
  File "..\preload.js"
  File "..\package.json"
  SetOutPath "$PLUGINSDIR\RiftScope\resources\app\src"
  File /r "..\src\*"
  SetOutPath "$PLUGINSDIR\RiftScope\resources\app\ui"
  File /r /x worlds-2022.png /x worlds22-*.jpg /x worlds22-*.webp /x worlds-flags.png "..\ui\*"
  SetOutPath "$PLUGINSDIR\RiftScope\resources\app\test"
  File "..\test\mock.js"
  SetOutPath "$PLUGINSDIR\RiftScope\resources\app\seed"
  File "..\data\ddragon\meta.json"
  File "..\data\ddragon\versions.json"
  SetOutPath "$PLUGINSDIR\RiftScope\resources\app\seed\data"
  File /r "..\data\ddragon\data\*.json"
  SetOutPath "$PLUGINSDIR\RiftScope\resources\app\seed\cdn"
  File /r "..\data\ddragon\cdn\*.png"
  SetOutPath "$PLUGINSDIR\RiftScope"
  ClearErrors
  ExecWait '"$PLUGINSDIR\RiftScope\RIFTSCOPE 观峡.exe"' $0
  IfErrors 0 +2
  StrCpy $0 1
  SetErrorLevel $0
  SetOutPath "$TEMP"
SectionEnd
