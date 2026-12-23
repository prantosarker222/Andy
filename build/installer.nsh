!macro customInit
  nsExec::Exec 'taskkill /F /IM "Andy.exe" /T'
  Sleep 400
!macroend

!macro customUnInit
  nsExec::Exec 'taskkill /F /IM "Andy.exe" /T'
  Sleep 400
!macroend
