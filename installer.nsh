; PrintSilo installer extras. electron-builder itself picks the folder, creates the
; shortcuts and removes both on uninstall; Printventory's folders are never touched.
; The library in %LOCALAPPDATA%\PrintSilo stays after an uninstall.

!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh

  ; "0" when usage counts were turned off here. printsilo-analytics.js reads the file.
  Var UsageCounts
  Var UsageBox
  !define NO_USAGE_FILE "resources\no-usage-counts"

  !macro customInit
    ; An update keeps the earlier choice.
    ${if} ${FileExists} "$INSTDIR\${NO_USAGE_FILE}"
      StrCpy $UsageCounts "0"
    ${endif}
  !macroend

  !macro customPageAfterChangeDir
    Page custom PrivacyPage PrivacyPageLeave

    Function PrivacyPage
      ${if} ${isUpdated}
        Abort
      ${endif}
      !insertmacro MUI_HEADER_TEXT "Privacy" "What PrintSilo sends, and how to turn it off."
      nsDialogs::Create 1018
      Pop $0
      ${if} $0 == error
        Abort
      ${endif}
      ${NSD_CreateLabel} 0 0 100% 24u "Your library, settings and model files stay on this computer. At startup PrintSilo asks GitHub whether there is a newer version."
      Pop $0
      ${NSD_CreateLabel} 0 30u 100% 40u "It can also send anonymous usage counts to stats.phosphene.cc: that the app was installed or opened, the app and system version, the language and the screen size, with a random ID. Never file names, paths or anything from your library."
      Pop $0
      ${NSD_CreateCheckbox} 0 76u 100% 12u "&Share anonymous usage counts"
      Pop $UsageBox
      ${if} $UsageCounts != "0"
        ${NSD_Check} $UsageBox
      ${endif}
      ${NSD_CreateLabel} 0 92u 100% 12u "You can change this later in Settings."
      Pop $0
      ${NSD_CreateLink} 0 112u 100% 12u "Read the full privacy policy"
      Pop $0
      ${NSD_OnClick} $0 OpenPrivacyPolicy
      nsDialogs::Show
    FunctionEnd

    Function PrivacyPageLeave
      ${NSD_GetState} $UsageBox $0
      ${if} $0 == ${BST_CHECKED}
        StrCpy $UsageCounts "1"
      ${else}
        StrCpy $UsageCounts "0"
      ${endif}
    FunctionEnd

    Function OpenPrivacyPolicy
      Pop $0
      ExecShell "open" "https://github.com/TargiX/PrintSilo#privacy-policy"
    FunctionEnd
  !macroend

  !macro customInstall
    ${if} $UsageCounts == "0"
      FileOpen $0 "$INSTDIR\${NO_USAGE_FILE}" w
      FileWrite $0 "Usage counts were turned off during installation."
      FileClose $0
    ${else}
      Delete "$INSTDIR\${NO_USAGE_FILE}"
    ${endif}
  !macroend
!endif

!macro customUnInstall
  ; An update runs the old uninstaller first: keep the backup task then.
  ${ifNot} ${isUpdated}
    nsExec::Exec 'schtasks /Delete /TN "PrintSilo\Database Backup" /F'
    Pop $0
  ${endif}
!macroend
