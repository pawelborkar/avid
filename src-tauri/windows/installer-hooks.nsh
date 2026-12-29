; Registers "Open in Avid" in Windows File Explorer's right-click
; context menu for supported video file extensions via SystemFileAssociations.
; Uses SHCTX so it honors both per-user and per-machine NSIS install modes.

!macro _AvidRegisterVideoExt EXT
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\${EXT}\shell\OpenInAvid" "" "Open in Avid"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\${EXT}\shell\OpenInAvid" "Icon" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\${EXT}\shell\OpenInAvid\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

!macro _AvidUnregisterVideoExt EXT
  DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\${EXT}\shell\OpenInAvid"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro _AvidRegisterVideoExt ".mp4"
  !insertmacro _AvidRegisterVideoExt ".m4v"
  !insertmacro _AvidRegisterVideoExt ".webm"
  !insertmacro _AvidRegisterVideoExt ".mov"
  !insertmacro _AvidRegisterVideoExt ".ogg"
  !insertmacro _AvidRegisterVideoExt ".ogv"
  !insertmacro _AvidRegisterVideoExt ".mkv"
  !insertmacro _AvidRegisterVideoExt ".avi"
  !insertmacro _AvidRegisterVideoExt ".wmv"
  !insertmacro _AvidRegisterVideoExt ".flv"
  !insertmacro _AvidRegisterVideoExt ".ts"
  !insertmacro _AvidRegisterVideoExt ".m2ts"
  !insertmacro _AvidRegisterVideoExt ".mpg"
  !insertmacro _AvidRegisterVideoExt ".mpeg"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro _AvidUnregisterVideoExt ".mp4"
  !insertmacro _AvidUnregisterVideoExt ".m4v"
  !insertmacro _AvidUnregisterVideoExt ".webm"
  !insertmacro _AvidUnregisterVideoExt ".mov"
  !insertmacro _AvidUnregisterVideoExt ".ogg"
  !insertmacro _AvidUnregisterVideoExt ".ogv"
  !insertmacro _AvidUnregisterVideoExt ".mkv"
  !insertmacro _AvidUnregisterVideoExt ".avi"
  !insertmacro _AvidUnregisterVideoExt ".wmv"
  !insertmacro _AvidUnregisterVideoExt ".flv"
  !insertmacro _AvidUnregisterVideoExt ".ts"
  !insertmacro _AvidUnregisterVideoExt ".m2ts"
  !insertmacro _AvidUnregisterVideoExt ".mpg"
  !insertmacro _AvidUnregisterVideoExt ".mpeg"
!macroend
