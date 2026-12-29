; PrintSilo installer extras. electron-builder itself picks the folder, creates the
; shortcuts and removes both on uninstall; Printventory's folders are never touched.
; The library in %LOCALAPPDATA%\PrintSilo stays after an uninstall.

!macro customUnInstall
  ; An update runs the old uninstaller first: keep the backup task then.
  ${ifNot} ${isUpdated}
    nsExec::Exec 'schtasks /Delete /TN "PrintSilo\Database Backup" /F'
    Pop $0
  ${endif}
!macroend
