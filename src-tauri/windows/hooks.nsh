; Update in place. The wizard's "uninstall first" page is skipped when the
; app is already installed: a setup started by hand restarts itself with
; /P /UPDATE /DFMSTART (progress bar only, then the app starts again).
;
; /DFMSTART starts the app directly from this installer. The app always
; runs as administrator and so does the installer, so there is no second
; UAC prompt (Tauri's /R drops the rights first and would cause one).

; This file is included before the installer's own defines (UNINSTKEY,
; MAINBINARYNAME...): they work in the NSIS_HOOK_* macros, which are
; expanded later, but NOT in the functions here.
Var DfmExe

!define MUI_CUSTOMFUNCTION_GUIINIT DFM_GuiInit

Function DFM_GuiInit
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/P" $R1
  IfErrors 0 dfm_done
  IfFileExists "$INSTDIR\uninstall.exe" 0 dfm_done
  Exec '"$EXEPATH" /P /UPDATE /DFMSTART'
  Quit
  dfm_done:
FunctionEnd

!macro DFM_START
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/DFMSTART" $R1
  IfErrors +3
  IfFileExists "$DfmExe" 0 +2
  Exec '"$DfmExe"'
!macroend

!macro NSIS_HOOK_PREINSTALL
  StrCpy $DfmExe "$INSTDIR\${MAINBINARYNAME}.exe"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro DFM_START
!macroend

; The update failed (e.g. a locked file): start the installed app again.
Function .onInstFailed
  !insertmacro DFM_START
FunctionEnd
