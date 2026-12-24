!macro customInit
  nsExec::Exec 'taskkill /F /IM "Andy.exe"'
  Sleep 400
!macroend

!macro customUnInit
  nsExec::Exec 'taskkill /F /IM "Andy.exe"'
  Sleep 400
!macroend
