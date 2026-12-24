; Note: Andy stores user chats, global skills vault, memories, and settings in
; %APPDATA%\Andy\andy\. Neither upgrades nor silent installs delete this folder,
; so all chats and installed skills persist across every version update.

!macro customInit
  nsExec::Exec 'taskkill /F /IM "Andy.exe"'
  Sleep 400
!macroend

!macro customUnInit
  nsExec::Exec 'taskkill /F /IM "Andy.exe"'
  Sleep 400
!macroend
